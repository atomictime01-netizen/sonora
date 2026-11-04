import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ.setdefault("SONORA_WORKER_WARMUP", "0")


def _write_wav(path: Path, y: np.ndarray, sr: int) -> Path:
    import soundfile as sf

    sf.write(path, y, sr, subtype="PCM_16")
    return path


@pytest.fixture(scope="session")
def synth_dir(tmp_path_factory) -> Path:
    return tmp_path_factory.mktemp("synth")


@pytest.fixture(scope="session")
def groove_wav(synth_dir) -> Path:
    """14 s synthetic 'track': kick on every beat at 120 BPM, hats on off-beats, an A-minor pad."""
    sr = 44100
    t = np.arange(int(sr * 14)) / sr
    y = np.zeros_like(t)
    beat = 0.5
    for k in range(int(14 / beat)):
        s = int(k * beat * sr)
        n = int(0.25 * sr)
        env = np.exp(-np.arange(n) / (0.04 * sr))
        y[s:s + n] += 0.8 * env * np.sin(2 * np.pi * (55 + 60 * env) * np.arange(n) / sr)
        h = s + int(beat / 2 * sr)
        hn = int(0.05 * sr)
        if h + hn < y.size:
            y[h:h + hn] += 0.15 * np.random.default_rng(k).standard_normal(hn) * np.exp(-np.arange(hn) / (0.01 * sr))
    for f in (220.0, 261.63, 329.63):
        y += 0.08 * np.sin(2 * np.pi * f * t)
    y = (y / np.abs(y).max() * 0.8).astype(np.float32)
    return _write_wav(synth_dir / "groove.wav", np.stack([y, y], axis=1), sr)


@pytest.fixture(scope="session")
def quiet_wav(synth_dir) -> Path:
    """14 s soft sustained sine chord with a slow swell — low energy, no beat."""
    sr = 44100
    t = np.arange(int(sr * 14)) / sr
    swell = 0.5 + 0.5 * np.sin(2 * np.pi * t / 14 - np.pi / 2)
    y = sum(0.05 * np.sin(2 * np.pi * f * t) for f in (196.0, 233.08, 293.66)) * swell
    return _write_wav(synth_dir / "quiet.wav", y.astype(np.float32), sr)


def ffmpeg_available() -> bool:
    try:
        subprocess.run(["ffmpeg", "-version"], capture_output=True, check=True)
        return True
    except Exception:
        return False
