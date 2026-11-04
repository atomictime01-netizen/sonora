"""Analyse one audio file from the command line (no server needed).

Usage:  python scripts/analyse_file.py path/to/audio.mp3 [--mode quick|deep] [--out DIR] [--no-llm]
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from sonora.analysis.context import AnalysisContext  # noqa: E402
from sonora.analysis.pipeline import run_analysis, stages_for  # noqa: E402
from sonora.audio.io import probe  # noqa: E402
from sonora.config import settings  # noqa: E402
from sonora.models.clap import ClapEngine  # noqa: E402
from sonora.models.essentia_onnx import EssentiaModels  # noqa: E402


def build_engines() -> dict:
    return {
        "settings": settings,
        "essentia": EssentiaModels(settings.model_dir, settings.compute_threads) if settings.enable_essentia else None,
        "clap": ClapEngine(settings.clap_model_id, settings.model_dir, settings.compute_threads) if settings.enable_clap else None,
    }


def analyse(path: Path, mode: str, out_dir: Path, engines: dict, use_llm: bool = False, verbose: bool = True) -> dict:
    info = probe(path)
    last = {"stage": None}

    def on_update(ctx: AnalysisContext) -> None:
        snap = ctx.snapshot()
        if verbose and snap["current_stage"] != last["stage"]:
            last["stage"] = snap["current_stage"]
            print(f"  [{snap['overall'] * 100:5.1f}%] {snap['current_stage']}", flush=True)

    ctx = AnalysisContext(stages=stages_for(mode, use_llm and settings.llm_configured), on_update=on_update)
    out_dir.mkdir(parents=True, exist_ok=True)
    return run_analysis("cli", path, out_dir, info, mode, {"display_name": path.name, "use_llm": use_llm}, engines, ctx)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("path", type=Path)
    ap.add_argument("--mode", default="deep", choices=["quick", "deep"])
    ap.add_argument("--out", type=Path, default=None)
    ap.add_argument("--llm", action="store_true", help="Allow an LLM-written explanation if configured")
    args = ap.parse_args()
    out = args.out or Path(tempfile.mkdtemp(prefix="sonora_cli_"))
    t = time.time()
    result = analyse(args.path, args.mode, out, build_engines(), use_llm=args.llm)
    print(f"\n{result['track']['title']}  ({result['track']['duration']:.0f}s, {args.mode}, {time.time() - t:.1f}s)")
    for k, v in result["scores"].items():
        print(f"  {v['label']:<20} {v['value']:5.1f}  ±{v['uncertainty']:<4} conf {v['confidence']:.2f}  {v['category']}")
    print("  moods:", ", ".join(f"{m['name']} {m['score']:.0f}" for m in result["moods"][:6]))
    fp = result["fingerprint"]
    print(f"  {fp['bpm']} BPM · {fp['key']} · {fp['integrated_lufs']} LUFS · LRA {fp['loudness_range_lu']}")
    if result["sections"]:
        print("  sections:", " | ".join(f"{s['name']}@{s['start']:.0f}" for s in result["sections"]))
    print("  explanation:", result["explanation"]["paragraphs"][1]["text"][:400])
    print(f"  output: {out / 'result.json'}")
    if result["analysis"]["warnings"]:
        print("  warnings:", json.dumps(result["analysis"]["warnings"]))


if __name__ == "__main__":
    main()
