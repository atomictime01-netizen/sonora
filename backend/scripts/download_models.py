"""Download the pretrained models SONORA uses into ``backend/model_store``.

* Essentia ONNX models (~30 MB total) from https://essentia.upf.edu/models/
  Licence: CC BY-NC-SA 4.0 (non-commercial). See docs/MODELS.md.
* LAION CLAP ``laion/larger_clap_music_and_speech`` (~780 MB) from Hugging Face. Licence: Apache-2.0.

Usage:
    python scripts/download_models.py            # everything
    python scripts/download_models.py --essentia # Essentia only
    python scripts/download_models.py --clap     # CLAP only
"""

from __future__ import annotations

import argparse
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from sonora.models.registry import ESSENTIA_FILES, ESSENTIA_BASE_URL  # noqa: E402

STORE = ROOT / "model_store"


def download_essentia() -> None:
    dest_dir = STORE / "essentia"
    dest_dir.mkdir(parents=True, exist_ok=True)
    for rel in ESSENTIA_FILES:
        for ext in (".onnx", ".json"):
            name = Path(rel).name + ext
            dest = dest_dir / name
            if dest.exists() and dest.stat().st_size > 0:
                continue
            url = f"{ESSENTIA_BASE_URL}/{rel}{ext}"
            print(f"  {name}", flush=True)
            req = urllib.request.Request(url, headers={"User-Agent": "SONORA-model-fetch/1.0"})
            with urllib.request.urlopen(req, timeout=300) as resp, open(dest, "wb") as fh:
                while chunk := resp.read(1 << 16):
                    fh.write(chunk)
    print(f"Essentia models ready in {dest_dir}")


def download_clap(model_id: str) -> None:
    from huggingface_hub import snapshot_download

    path = snapshot_download(
        repo_id=model_id,
        cache_dir=str(STORE / "hf"),
        allow_patterns=["*.json", "*.txt", "*.bin", "*.safetensors", "*.model"],
    )
    print(f"CLAP model ready at {path}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--essentia", action="store_true")
    parser.add_argument("--clap", action="store_true")
    parser.add_argument("--clap-model", default="laion/larger_clap_music_and_speech")
    args = parser.parse_args()
    everything = not (args.essentia or args.clap)
    if everything or args.essentia:
        download_essentia()
    if everything or args.clap:
        download_clap(args.clap_model)


if __name__ == "__main__":
    main()
