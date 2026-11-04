"""Evaluate SONORA on the Creative Commons corpus.

This is a *sanity* evaluation, not a benchmark: the corpus has no human ratings, only
broad qualitative expectations (e.g. "the a cappella choir is not instrumental") and
paired versions of the same song with and without vocals. It checks that

1. each expectation holds ("high" >= 60, "low" <= 40),
2. the instrumental version of a song scores higher instrumentalness than its vocal
   version (paired test),
3. the six dimensions are not redundant: their pairwise correlations across the
   corpus are reported (|r| near 1 would mean two dimensions measure the same thing),
4. the contrast cases the brief cares about occur (e.g. high energy + low valence).

Usage:  python scripts/evaluate_corpus.py [--mode quick|deep] [--out evaluation.json]
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from analyse_file import analyse, build_engines  # noqa: E402
from sonora.analysis.scores import DIMENSIONS  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", default="quick", choices=["quick", "deep"])
    ap.add_argument("--dir", type=Path, default=ROOT / "test-audio")
    ap.add_argument("--out", type=Path, default=None)
    args = ap.parse_args()
    manifest = json.loads((args.dir / "manifest.json").read_text(encoding="utf-8"))
    engines = build_engines()
    rows = []
    for entry in manifest:
        t = time.time()
        r = analyse(args.dir / entry["file"], args.mode, Path(tempfile.mkdtemp(prefix="sonora_eval_")), engines, verbose=False)
        scores = {d: r["scores"][d]["value"] for d in DIMENSIONS}
        checks = []
        for dim, want in (entry.get("expect") or {}).items():
            v = scores[dim]
            ok = v >= 60 if want == "high" else v <= 40
            checks.append({"dimension": dim, "expected": want, "value": v, "pass": ok})
        rows.append({
            "id": entry["id"], "title": entry["title"], "genre": entry["genre"], "scores": scores,
            "confidence": {d: r["scores"][d]["confidence"] for d in DIMENSIONS},
            "moods": [f"{m['name']} {m['score']:.0f}" for m in r["moods"][:4]],
            "bpm": r["fingerprint"]["bpm"], "key": r["fingerprint"]["key"], "lufs": r["fingerprint"]["integrated_lufs"],
            "checks": checks, "pair": entry.get("pair"), "seconds": round(time.time() - t, 1),
        })
        status = "".join("✓" if c["pass"] else "✗" for c in checks)
        print(f"{entry['id']:<28} " + " ".join(f"{d[:4]} {scores[d]:5.1f}" for d in DIMENSIONS) + f"  {status}", flush=True)

    by_id = {r["id"]: r for r in rows}
    pair_results = []
    for r in rows:
        if r["pair"] and r["pair"] in by_id:
            vocal, inst = r["scores"]["instrumentalness"], by_id[r["pair"]]["scores"]["instrumentalness"]
            pair_results.append({"vocal": r["id"], "instrumental": r["pair"], "vocal_value": vocal, "instrumental_value": inst,
                                 "difference": round(inst - vocal, 1), "pass": inst - vocal >= 15})
    M = np.array([[r["scores"][d] for d in DIMENSIONS] for r in rows])
    corr = np.corrcoef(M.T)
    contrasts = {
        "high_energy_low_valence": [r["id"] for r in rows if r["scores"]["energy"] >= 60 and r["scores"]["valence"] <= 40],
        "low_energy_high_intensity": [r["id"] for r in rows if r["scores"]["energy"] <= 40 and r["scores"]["emotional_intensity"] >= 55],
        "high_danceability_moderate_energy": [r["id"] for r in rows if r["scores"]["danceability"] >= 65 and 40 <= r["scores"]["energy"] <= 65],
        "high_instrumentalness_low_acousticness": [r["id"] for r in rows if r["scores"]["instrumentalness"] >= 65 and r["scores"]["acousticness"] <= 35],
        "low_danceability_high_valence": [r["id"] for r in rows if r["scores"]["danceability"] <= 40 and r["scores"]["valence"] >= 60],
    }
    all_checks = [c for r in rows for c in r["checks"]]
    report = {
        "mode": args.mode,
        "tracks": len(rows),
        "expectation_pass_rate": round(sum(c["pass"] for c in all_checks) / max(1, len(all_checks)), 3),
        "expectations_passed": sum(c["pass"] for c in all_checks),
        "expectations_total": len(all_checks),
        "failures": [{"id": r["id"], **c} for r in rows for c in r["checks"] if not c["pass"]],
        "vocal_instrumental_pairs": pair_results,
        "dimension_correlations": {f"{a}~{b}": round(float(corr[i, j]), 3)
                                   for i, a in enumerate(DIMENSIONS) for j, b in enumerate(DIMENSIONS) if j > i},
        "contrast_cases_found": contrasts,
        "rows": rows,
    }
    out = args.out or (ROOT / "test-audio" / f"evaluation_{args.mode}.json")
    out.write_text(json.dumps(report, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"\nexpectations: {report['expectations_passed']}/{report['expectations_total']} "
          f"({report['expectation_pass_rate'] * 100:.0f}%)")
    for f in report["failures"]:
        print(f"  FAIL {f['id']}: {f['dimension']} expected {f['expected']}, got {f['value']}")
    for p in pair_results:
        print(f"  pair {p['vocal']} {p['vocal_value']} vs {p['instrumental']} {p['instrumental_value']} -> {'ok' if p['pass'] else 'FAIL'}")
    print("  max |r| between dimensions:", max(abs(v) for v in report["dimension_correlations"].values()))
    print("  correlations:", report["dimension_correlations"])
    print("  contrasts:", json.dumps(contrasts))
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
