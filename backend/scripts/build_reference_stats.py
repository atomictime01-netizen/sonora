"""Build ``model_store/reference_stats.json`` from a folder of reference recordings.

Multi-label taggers (MTG-Jamendo mood/theme and instrument) and CLAP similarities have
class-dependent baselines: a 0.15 activation is strong for "christmas" but weak for
"film". SONORA therefore expresses each tag relative to its distribution over a
reference corpus. By default this is the CC-licensed corpus in ``test-audio/`` — small
(~27 tracks) and therefore a coarse reference; point ``--dir`` at a larger, more
representative collection for better normalisation.

Usage:  python scripts/build_reference_stats.py [--dir test-audio] [--no-clap]
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from sonora.analysis.context import AnalysisContext, Stage  # noqa: E402
from sonora.analysis.learned import _logit, embedding_self_similarity, run_models  # noqa: E402
from sonora.audio.io import ALLOWED_EXTENSIONS, decode  # noqa: E402
from sonora.config import settings  # noqa: E402
from sonora.models.clap import ClapEngine  # noqa: E402
from sonora.models.essentia_onnx import RESAMPLE_CUTOFF, EssentiaModels  # noqa: E402


def robust(values: np.ndarray) -> tuple[float, float]:
    med = float(np.median(values))
    mad = float(np.median(np.abs(values - med)) * 1.4826)
    return med, mad


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", type=Path, default=ROOT / "test-audio")
    ap.add_argument("--no-clap", action="store_true")
    args = ap.parse_args()

    files = sorted(p for p in args.dir.iterdir() if p.suffix.lower() in ALLOWED_EXTENSIONS)
    models = EssentiaModels(settings.model_dir, settings.compute_threads)
    clap = None if args.no_clap else ClapEngine(settings.clap_model_id, settings.model_dir, settings.compute_threads)
    mtg, instr, clap_sims, self_sim, engagement = [], [], [], [], []
    mtg_labels = instr_labels = None
    concepts = None
    for i, path in enumerate(files):
        t = time.time()
        stages = [Stage(k, k, 1) for k in ("embeddings", "emotion_models", "clap")]
        ctx = AnalysisContext(stages=stages)
        y16 = decode(path, 16000, 1, resample_cutoff=RESAMPLE_CUTOFF)
        y48 = decode(path, 48000, 1) if clap else None
        lo = run_models(y16, models, "deep" if clap else "quick", ctx, clap_engine=clap, y48=y48)
        mtg.append(lo.mtg.mean(axis=0))
        instr.append(lo.instr.mean(axis=0))
        mtg_labels, instr_labels = lo.mtg_labels, lo.instr_labels
        if lo.engagement is not None:
            engagement.append(float(lo.engagement.mean()))
        ss = embedding_self_similarity(lo)
        if ss is not None:
            self_sim.append(ss)
        if lo.clap_emb is not None:
            a = lo.clap_emb.mean(axis=0)
            a /= np.linalg.norm(a) + 1e-9
            concepts = list(lo.clap_concepts.keys())
            clap_sims.append(np.array([lo.clap_concepts[c] @ a for c in concepts]))
        print(f"[{i + 1}/{len(files)}] {path.name} ({time.time() - t:.1f}s)", flush=True)

    mtg_l = _logit(np.array(mtg))
    instr_l = _logit(np.array(instr))
    out = {
        "corpus": {
            "name": args.dir.name,
            "tracks": len(files),
            "built_at": datetime.now(timezone.utc).isoformat(),
            "note": "Small Creative Commons corpus; tag strengths are relative to this reference.",
        },
        "mtg": {}, "instr": {}, "clap": {},
        "diagnostics": {
            "embedding_self_similarity": {"min": float(np.min(self_sim)), "median": float(np.median(self_sim)),
                                          "max": float(np.max(self_sim))} if self_sim else None,
            "engagement": {"min": float(np.min(engagement)), "median": float(np.median(engagement)),
                           "max": float(np.max(engagement))} if engagement else None,
        },
    }
    for j, tag in enumerate(mtg_labels or []):
        med, mad = robust(mtg_l[:, j])
        out["mtg"][tag] = {"median_logit": round(med, 4), "spread": round(max(mad, 0.4), 4),
                           "median_activation": round(float(np.median(np.array(mtg)[:, j])), 5)}
    for j, tag in enumerate(instr_labels or []):
        med, mad = robust(instr_l[:, j])
        out["instr"][tag] = {"median_logit": round(med, 4), "spread": round(max(mad, 0.4), 4),
                             "median_activation": round(float(np.median(np.array(instr)[:, j])), 5)}
    if clap_sims:
        S = np.array(clap_sims)
        for j, c in enumerate(concepts or []):
            out["clap"][c] = {"mean": round(float(S[:, j].mean()), 5), "std": round(float(S[:, j].std()), 5)}
    path = settings.model_dir / "reference_stats.json"
    path.write_text(json.dumps(out, indent=1), encoding="utf-8")
    print(f"wrote {path}")
    print(json.dumps(out["diagnostics"], indent=1))


if __name__ == "__main__":
    main()
