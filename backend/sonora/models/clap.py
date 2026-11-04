"""LAION CLAP zero-shot audio-text similarity (Deep analysis only).

CLAP embeds 10 s of 48 kHz audio and free text into one space. A cosine similarity says
how well a phrase describes the audio *relative to other phrases*; it is not a probability.
SONORA therefore reports CLAP evidence as reference-normalised affinity (see moods.py) and
labels it as similarity-derived everywhere it is shown.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
from pathlib import Path

import numpy as np

log = logging.getLogger("sonora.clap")

CLAP_SR = 48000
WINDOW_S = 10.0


class ClapEngine:
    def __init__(self, model_id: str, model_dir: Path, threads: int = 4):
        self.model_id = model_id
        self.cache_dir = Path(model_dir) / "hf"
        self.text_cache_path = Path(model_dir) / "clap_text_cache.npz"
        self.threads = threads
        self._model = None
        self._proc = None
        self._lock = threading.Lock()
        self._text_cache: dict[str, np.ndarray] = {}
        self._load_error: str | None = None
        self._text_cache_loaded = False

    # ---------- availability ----------
    def installed(self) -> bool:
        try:
            import torch  # noqa: F401
            import transformers  # noqa: F401
        except Exception:
            return False
        repo = "models--" + self.model_id.replace("/", "--")
        snap = self.cache_dir / repo / "snapshots"
        return snap.exists() and any(snap.iterdir())

    @property
    def loaded(self) -> bool:
        return self._model is not None

    @property
    def load_error(self) -> str | None:
        return self._load_error

    def load(self) -> None:
        with self._lock:
            if self._model is not None:
                return
            import torch
            from transformers import ClapModel, ClapProcessor

            torch.set_num_threads(self.threads)
            try:
                kw = {"cache_dir": str(self.cache_dir), "local_files_only": True}
                self._model = ClapModel.from_pretrained(self.model_id, use_safetensors=False, **kw).eval()
                self._proc = ClapProcessor.from_pretrained(self.model_id, **kw)
            except Exception as exc:  # surfaced in /api/health and the analysis report
                self._load_error = f"{type(exc).__name__}: {exc}"
                raise
            self._sanity_check()

    def _sanity_check(self) -> None:
        """Refuse a checkpoint whose text tower is degenerate (see registry.EVALUATED_NOT_SHIPPED)."""
        emb = self._encode_text(["happy upbeat dance music", "dark ambient drone", "solo acoustic guitar"])
        sims = emb @ emb.T
        off = sims[~np.eye(3, dtype=bool)]
        if float(off.mean()) > 0.97:
            self._model = None
            self._load_error = "CLAP text encoder is degenerate (all prompts embed identically)"
            raise RuntimeError(self._load_error)

    # ---------- embeddings ----------
    def _encode_text(self, texts: list[str]) -> np.ndarray:
        import torch

        assert self._model is not None and self._proc is not None
        with torch.no_grad():
            tok = self._proc.tokenizer(texts, padding=True, truncation=True, return_tensors="pt")
            out = self._model.get_text_features(**tok)
            feats = out if isinstance(out, torch.Tensor) else out.pooler_output
            feats = torch.nn.functional.normalize(feats, dim=-1)
        return feats.cpu().numpy().astype(np.float32)

    def _cache_key(self, text: str) -> str:
        return hashlib.sha1(f"{self.model_id}|{text}".encode("utf-8")).hexdigest()

    def _load_text_cache(self) -> None:
        if self._text_cache_loaded:
            return
        self._text_cache_loaded = True
        if self.text_cache_path.exists():
            try:
                data = np.load(self.text_cache_path)
                self._text_cache = {k: data[k] for k in data.files}
            except Exception:
                self._text_cache = {}

    def text_embeddings(self, texts: list[str]) -> np.ndarray:
        self.load()
        self._load_text_cache()
        keys = [self._cache_key(t) for t in texts]
        missing = [t for t, k in zip(texts, keys) if k not in self._text_cache]
        if missing:
            for i in range(0, len(missing), 64):
                batch = missing[i:i + 64]
                for t, e in zip(batch, self._encode_text(batch)):
                    self._text_cache[self._cache_key(t)] = e
            try:
                np.savez(self.text_cache_path, **self._text_cache)
            except OSError:
                log.warning("could not persist CLAP text cache")
        return np.stack([self._text_cache[k] for k in keys])

    def prompt_embeddings(self, prompt_sets: dict[str, list[str]]) -> dict[str, np.ndarray]:
        """Average (then re-normalise) several phrasings per concept — standard prompt ensembling."""
        flat = [p for prompts in prompt_sets.values() for p in prompts]
        embs = self.text_embeddings(flat)
        out, i = {}, 0
        for name, prompts in prompt_sets.items():
            e = embs[i:i + len(prompts)].mean(axis=0)
            out[name] = e / (np.linalg.norm(e) + 1e-9)
            i += len(prompts)
        return out

    def audio_embeddings(self, y48: np.ndarray, hop_s: float = 10.0, progress=None) -> tuple[np.ndarray, np.ndarray]:
        """Embed 10 s windows of 48 kHz mono audio. Returns (n, 512) unit vectors and window centres (s)."""
        import torch

        self.load()
        win = int(CLAP_SR * WINDOW_S)
        hop = int(CLAP_SR * hop_s)
        n = len(y48)
        starts = list(range(0, max(1, n - win + 1), hop)) or [0]
        if n > win and (n - win) - starts[-1] > hop * 0.5:
            starts.append(n - win)  # cover the tail
        embs = []
        batch = 4
        for i in range(0, len(starts), batch):
            chunk = [y48[s:s + win] for s in starts[i:i + batch]]
            with torch.no_grad():
                fe = self._proc.feature_extractor(chunk, sampling_rate=CLAP_SR, return_tensors="pt")
                out = self._model.get_audio_features(input_features=fe["input_features"], is_longer=fe.get("is_longer"))
                feats = out if isinstance(out, torch.Tensor) else out.pooler_output
                feats = torch.nn.functional.normalize(feats, dim=-1)
            embs.append(feats.cpu().numpy().astype(np.float32))
            if progress is not None:
                progress(min(1.0, (i + batch) / len(starts)))
        centres = np.array([(s + min(win, n - s) / 2) / CLAP_SR for s in starts])
        return np.concatenate(embs), centres

    def info(self) -> dict:
        return {
            "model_id": self.model_id,
            "installed": self.installed(),
            "loaded": self.loaded,
            "load_error": self._load_error,
            "window_s": WINDOW_S,
            "sample_rate": CLAP_SR,
        }


def save_embeddings(path: Path, global_emb: np.ndarray, window_embs: np.ndarray, centres: np.ndarray) -> None:
    np.savez_compressed(path, global_emb=global_emb, window_embs=window_embs, centres=centres)


def load_embeddings(path: Path) -> dict | None:
    if not path.exists():
        return None
    data = np.load(path)
    return {k: data[k] for k in data.files}


def describe_cache(path: Path) -> str:
    return json.dumps({"exists": path.exists()})
