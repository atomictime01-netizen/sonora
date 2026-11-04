"""Essentia pretrained music models executed with ONNX Runtime (CPU).

Essentia itself has no Windows wheels, so the mel-spectrogram front-end that the models
were trained on (Essentia ``TensorflowInputMusiCNN``) is re-implemented here:

* 16 kHz mono, 512-sample frames, 256-sample hop, symmetric Hann window (not normalised)
* power spectrum -> 96 Slaney mel bands (0-8 kHz, unit-area triangles)
* ``log10(1 + 10000 * x)``

``tests/test_signal.py`` checks this against the regression values in Essentia's own unit
test: the mean absolute error over all 96 bands is 0.0045 (Essentia's tolerance is 0.01),
bands up to ~6.2 kHz (89 of 96) agree to within 0.004, and the top bands near 8 kHz differ
by up to 0.11 because FFmpeg's and libsamplerate's anti-alias filters roll off differently.

Patching mirrors ``TensorflowPredictEffnetDiscogs`` (128 frames, hop 62 ≈ 1 Hz) and
``TensorflowPredictMusiCNN`` (187 frames, hop 93). Classification heads are applied
per patch and averaged, as in Essentia's reference pipelines.
"""

from __future__ import annotations

import json
import threading
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .registry import EMBEDDING_MODELS, ESSENTIA_HEADS

SR = 16000
FRAME = 512
HOP = 256
N_BANDS = 96
FRAME_RATE = SR / HOP  # 62.5 mel frames per second
RESAMPLE_CUTOFF = 0.91  # matches Essentia's resampler bandwidth (see module docstring)

_mel_fb: np.ndarray | None = None
_window: np.ndarray | None = None


def _filters() -> tuple[np.ndarray, np.ndarray]:
    global _mel_fb, _window
    if _mel_fb is None:
        import librosa
        from scipy.signal import windows

        _mel_fb = librosa.filters.mel(sr=SR, n_fft=FRAME, n_mels=N_BANDS, fmin=0.0, fmax=SR / 2,
                                      htk=False, norm="slaney").astype(np.float32)
        _window = windows.hann(FRAME, sym=True).astype(np.float32)
    return _mel_fb, _window  # type: ignore[return-value]


def essentia_mel(y16: np.ndarray) -> np.ndarray:
    """Return (frames, 96) float32 log-mel bands identical in recipe to Essentia's MusiCNN input."""
    import librosa

    fb, win = _filters()
    spec = librosa.stft(y16.astype(np.float32), n_fft=FRAME, hop_length=HOP, win_length=FRAME,
                        window=win, center=True, pad_mode="constant")
    power = (spec.real ** 2 + spec.imag ** 2).astype(np.float32)
    del spec
    mel = fb @ power
    return np.log10(1.0 + 10000.0 * mel).T.astype(np.float32)


def make_patches(mel: np.ndarray, patch: int, hop: int) -> tuple[np.ndarray, np.ndarray]:
    """Slice mel frames into (n, patch, 96) patches; returns patches and centre times (s)."""
    n_frames = mel.shape[0]
    if n_frames < patch:
        reps = int(np.ceil(patch / max(1, n_frames)))
        mel = np.tile(mel, (reps, 1))[:patch]
        n_frames = patch
    starts = np.arange(0, n_frames - patch + 1, hop)
    idx = starts[:, None] + np.arange(patch)[None, :]
    patches = mel[idx]
    centres = (starts + patch / 2.0) / FRAME_RATE
    return patches.astype(np.float32), centres


@dataclass
class EmbeddingResult:
    embeddings: np.ndarray      # (n, d)
    activations: np.ndarray     # (n, classes) native task outputs of the embedding model
    times: np.ndarray           # (n,) patch centre times in seconds
    labels: list[str]           # class labels of ``activations``


class EssentiaModels:
    """Lazily loads ONNX sessions; safe to share between jobs (sessions are thread-safe for run)."""

    def __init__(self, model_dir: Path, threads: int = 4):
        self.dir = Path(model_dir) / "essentia"
        self.threads = threads
        self._sessions: dict[str, object] = {}
        self._meta: dict[str, dict] = {}
        self._lock = threading.Lock()

    # ---------- discovery ----------
    def file_for(self, stem: str) -> Path:
        return self.dir / f"{stem}.onnx"

    def metadata(self, stem: str) -> dict:
        if stem not in self._meta:
            path = self.dir / f"{stem}.json"
            self._meta[stem] = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        return self._meta[stem]

    def status(self) -> dict:
        out = {}
        for name, info in EMBEDDING_MODELS.items():
            out[name] = self.file_for(info["file"]).exists()
        for name, info in ESSENTIA_HEADS.items():
            out[name] = self.file_for(info["file"]).exists()
        return out

    @property
    def embeddings_available(self) -> bool:
        return all(self.file_for(i["file"]).exists() for i in EMBEDDING_MODELS.values())

    def head_available(self, name: str) -> bool:
        return self.file_for(ESSENTIA_HEADS[name]["file"]).exists()

    # ---------- sessions ----------
    def _session(self, stem: str):
        with self._lock:
            if stem not in self._sessions:
                import onnxruntime as ort

                opts = ort.SessionOptions()
                opts.intra_op_num_threads = self.threads
                opts.inter_op_num_threads = 1
                opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                self._sessions[stem] = ort.InferenceSession(
                    str(self.file_for(stem)), sess_options=opts, providers=["CPUExecutionProvider"]
                )
            return self._sessions[stem]

    def _run(self, stem: str, x: np.ndarray, output: str | None = None) -> dict[str, np.ndarray]:
        sess = self._session(stem)
        input_name = sess.get_inputs()[0].name
        names = [o.name for o in sess.get_outputs()]
        results = sess.run(None, {input_name: x})
        return dict(zip(names, results))

    # ---------- embedding models ----------
    def embed(self, model: str, mel: np.ndarray, hop: int, batch: int = 32,
              progress=None) -> EmbeddingResult:
        info = EMBEDDING_MODELS[model]
        patches, times = make_patches(mel, info["patch_frames"], hop)
        embs, acts = [], []
        n = len(patches)
        for i in range(0, n, batch):
            out = self._run(info["file"], patches[i:i + batch])
            embs.append(out["embeddings"].reshape(len(patches[i:i + batch]), -1))
            acts.append(out["activations"].reshape(len(patches[i:i + batch]), -1))
            if progress is not None:
                progress(min(1.0, (i + batch) / n))
        meta = self.metadata(info["file"])
        return EmbeddingResult(
            embeddings=np.concatenate(embs).astype(np.float32),
            activations=np.concatenate(acts).astype(np.float32),
            times=times,
            labels=list(meta.get("classes", [])),
        )

    # ---------- classification / regression heads ----------
    def head(self, name: str, embeddings: np.ndarray) -> tuple[np.ndarray, list[str]]:
        """Run a head on per-patch embeddings. Returns (n, k) outputs and class labels."""
        info = ESSENTIA_HEADS[name]
        out = self._run(info["file"], embeddings.astype(np.float32))
        values = next(iter(out.values()))
        labels = list(self.metadata(info["file"]).get("classes", []))
        return values.reshape(len(embeddings), -1).astype(np.float32), labels

    def positive_probability(self, name: str, embeddings: np.ndarray) -> np.ndarray:
        """Per-patch probability of the head's positive class (e.g. P(happy))."""
        values, labels = self.head(name, embeddings)
        positive = ESSENTIA_HEADS[name]["positive"]
        idx = labels.index(positive) if positive in labels else 0
        return values[:, idx]

    def model_card(self, name: str) -> dict:
        stem = ESSENTIA_HEADS[name]["file"] if name in ESSENTIA_HEADS else EMBEDDING_MODELS[name]["file"]
        meta = self.metadata(stem)
        ds = meta.get("dataset", {}) or {}
        return {
            "name": meta.get("name", name),
            "file": f"{stem}.onnx",
            "version": meta.get("version"),
            "task": (ESSENTIA_HEADS.get(name) or EMBEDDING_MODELS.get(name) or {}).get("task"),
            "dataset": ds.get("name"),
            "dataset_size": ds.get("size"),
            "metrics": ds.get("metrics"),
            "classes": meta.get("classes") if len(meta.get("classes", [])) <= 60 else f"{len(meta['classes'])} classes",
            "citation": (meta.get("citation") or "")[:400] or None,
        }
