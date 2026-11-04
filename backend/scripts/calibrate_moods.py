"""Fit calibrated probabilities for SONORA's mood scores (Platt scaling).

Mood scores are uncalibrated evidence strengths. With labelled validation audio you can
map them to calibrated probabilities: for each mood with enough positive *and* negative
examples, a logistic regression ``p = sigmoid(a * score + b)`` is fitted on the evidence
strength, and its cross-validated ROC-AUC and Brier score are recorded. The result is
written to ``model_store/mood_calibration.json``; the analysis pipeline then reports a
``calibrated_probability`` next to each calibrated mood (and labels it as such in the UI).

Labels file (CSV): ``file,mood,label`` — one row per (recording, mood) judgement, where
``file`` is relative to ``--audio-dir``, ``mood`` is a SONORA mood id (e.g. ``melancholic``)
and ``label`` is 1 (present) or 0 (absent). Use a labelled set disjoint from anything you
evaluate on, and prefer several annotators.

Usage:  python scripts/calibrate_moods.py labels.csv --audio-dir path/to/audio [--mode deep]
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
import tempfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from analyse_file import analyse, build_engines  # noqa: E402
from sonora.analysis.taxonomy import MOOD_BY_ID  # noqa: E402
from sonora.config import settings  # noqa: E402

MIN_PER_CLASS = 5


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("labels", type=Path)
    ap.add_argument("--audio-dir", type=Path, required=True)
    ap.add_argument("--mode", default="deep", choices=["quick", "deep"])
    args = ap.parse_args()

    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import brier_score_loss, roc_auc_score
    from sklearn.model_selection import StratifiedKFold, cross_val_predict

    rows = list(csv.DictReader(args.labels.open(encoding="utf-8")))
    unknown = {r["mood"] for r in rows} - set(MOOD_BY_ID)
    if unknown:
        sys.exit(f"Unknown mood ids: {', '.join(sorted(unknown))}")
    engines = build_engines()
    scores: dict[str, dict[str, float]] = {}
    for f in sorted({r["file"] for r in rows}):
        print(f"analysing {f}", flush=True)
        res = analyse(args.audio_dir / f, args.mode, Path(tempfile.mkdtemp(prefix="sonora_cal_")), engines, verbose=False)
        scores[f] = {m["id"]: m["score"] for m in res["moods"]}

    by_mood: dict[str, list[tuple[float, int]]] = defaultdict(list)
    for r in rows:
        by_mood[r["mood"]].append((scores[r["file"]][r["mood"]], int(r["label"])))

    out = {"meta": {"created_at": datetime.now(timezone.utc).isoformat(), "mode": args.mode,
                    "labels_file": args.labels.name, "recordings": len(scores), "method": "Platt scaling on evidence strength"},
           "moods": {}, "skipped": {}}
    for mood, pairs in sorted(by_mood.items()):
        x = np.array([[s] for s, _ in pairs])
        y = np.array([l for _, l in pairs])
        pos, neg = int(y.sum()), int((1 - y).sum())
        if pos < MIN_PER_CLASS or neg < MIN_PER_CLASS:
            out["skipped"][mood] = f"needs >= {MIN_PER_CLASS} positive and negative examples (has {pos}/{neg})"
            continue
        folds = min(5, pos, neg)
        cv = StratifiedKFold(n_splits=folds, shuffle=True, random_state=0)
        p_cv = cross_val_predict(LogisticRegression(), x, y, cv=cv, method="predict_proba")[:, 1]
        model = LogisticRegression().fit(x, y)
        out["moods"][mood] = {
            "a": float(model.coef_[0][0]), "b": float(model.intercept_[0]), "n": len(y), "positives": pos,
            "cv_roc_auc": round(float(roc_auc_score(y, p_cv)), 4), "cv_brier": round(float(brier_score_loss(y, p_cv)), 4),
        }
        print(f"{mood:<14} n={len(y):<4} AUC={out['moods'][mood]['cv_roc_auc']:.3f} Brier={out['moods'][mood]['cv_brier']:.3f}")
    path = settings.model_dir / "mood_calibration.json"
    path.write_text(json.dumps(out, indent=1), encoding="utf-8")
    print(f"wrote {path} ({len(out['moods'])} calibrated, {len(out['skipped'])} skipped)")


if __name__ == "__main__":
    main()
