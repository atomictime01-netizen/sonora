"""Multi-label mood intelligence.

Three different kinds of number are kept apart deliberately:

1. **Model similarity** — CLAP cosine similarity between audio and a text prompt.
   Only meaningful relative to other prompts / other tracks.
2. **Evidence strength** — SONORA's fused 0-100 score for a mood: a weighted mean of
   trained-classifier outputs, similarity-derived affinity and derived dimensions.
   This is what the UI calls the mood's "%". It is *uncalibrated*.
3. **Calibrated probability** — only reported when ``model_store/mood_calibration.json``
   exists (created by ``scripts/calibrate_moods.py`` from labelled validation audio), via
   Platt scaling of the evidence strength.
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path

import numpy as np

from .scores import va01
from .taxonomy import MOODS, OPEN_VOCABULARY

SOURCE_KIND = {
    "mtg": "trained tagger",
    "head": "trained classifier",
    "dim": "SONORA dimension",
    "dsp": "signal indicator",
    "clap": "zero-shot similarity",
}

DETECTED = 50.0
POSSIBLE = 38.0
MISSING_PRIOR = 0.30


def _sigmoid(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-x))


def load_calibration(model_dir: Path) -> dict | None:
    path = Path(model_dir) / "mood_calibration.json"
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def _resolve(key: str, ev: dict, dims01: dict, mood_id: str) -> tuple[float | None, str]:
    """Return (value 0-1, human label) for an evidence key."""
    m = re.fullmatch(r"min\((.+),(.+)\)", key)
    if m:
        a, la = _resolve(m.group(1).strip(), ev, dims01, mood_id)
        b, lb = _resolve(m.group(2).strip(), ev, dims01, mood_id)
        if a is None or b is None:
            return None, f"{la} and {lb}"
        return min(a, b), f"{la} and {lb}"
    if key == "clap":
        aff = (ev.get("clap") or {}).get(mood_id)
        return aff, "CLAP audio-text affinity"
    parts = key.split(":")
    kind, name = parts[0], parts[1]
    modifier = parts[2] if len(parts) > 2 else None
    value: float | None
    if kind == "mtg":
        value = (ev.get("mtg") or {}).get(name)
        label = f"'{name}' mood/theme tag"
    elif kind == "head":
        value = (ev.get("heads") or {}).get(name)
        label = {"timbre": "bright-timbre classifier"}.get(name, f"{name.replace('mood_', '').replace('_', ' ')} classifier")
    elif kind == "dim":
        value = dims01.get(name if name != "intensity" else "emotional_intensity")
        label = f"{name.replace('_', ' ')} dimension"
    elif kind == "dsp":
        value = (ev.get("dsp") or {}).get(name)
        label = name.replace("_", " ")
    else:
        return None, key
    if value is not None and modifier == "low":
        value, label = 1 - value, f"low {label}"
    elif value is not None and modifier == "mid":
        value, label = 1 - abs(value - 0.5) * 2, f"mid {label}"
    return value, label


def score_moods(ev: dict, dims01: dict, calibration: dict | None = None, window: bool = False) -> list[dict]:
    results = []
    for mood in MOODS:
        items = []
        declared = 0.0
        for key, weight in mood["evidence"].items():
            declared += weight
            value, label = _resolve(key, ev, dims01, mood["id"])
            source = "clap" if key == "clap" else key.split(":")[0].replace("min(", "dim")
            items.append({"key": key, "label": label, "weight": weight, "value": value,
                          "kind": SOURCE_KIND.get(source, "derived")})
        used = [i for i in items if i["value"] is not None]
        if not used:
            continue
        W = sum(i["weight"] for i in used)
        # Missing evidence is not renormalised away: it shrinks the score towards a low prior,
        # so a mood cannot look strong merely because its most direct evidence is unavailable.
        score = (sum(i["weight"] * i["value"] for i in used) + (declared - W) * MISSING_PRIOR) / declared
        if window:
            results.append({"id": mood["id"], "score": round(score * 100, 1)})
            continue
        vals = np.array([i["value"] for i in used])
        ws = np.array([i["weight"] for i in used])
        spread = float(math.sqrt((ws * (vals - score) ** 2).sum() / W))
        model_items = [i for i in used if i["kind"] in ("trained classifier", "trained tagger")]
        entry = {
            "id": mood["id"],
            "name": mood["name"],
            "group": mood["group"],
            "description": mood["description"],
            "score": round(score * 100, 1),
            "evidence_coverage": round(W / declared, 3),
            "evidence_agreement": round(float(np.clip(1 - spread / 0.35, 0, 1)), 3),
            "evidence": [
                {**i, "value": round(i["value"] * 100, 1) if i["value"] is not None else None}
                for i in sorted(items, key=lambda i: -(i["weight"] * (i["value"] or 0)))
            ],
            "uses_trained_models": bool(model_items),
            "uses_clap": any(i["key"] == "clap" and i["value"] is not None for i in items),
            "calibrated_probability": None,
        }
        if calibration and mood["id"] in calibration.get("moods", {}):
            a, b = calibration["moods"][mood["id"]]["a"], calibration["moods"][mood["id"]]["b"]
            entry["calibrated_probability"] = round(_sigmoid(a * score + b), 4)
        results.append(entry)
    results.sort(key=lambda r: -r["score"])
    return results


def strength_label(score: float) -> str:
    if score >= 70:
        return "strong"
    if score >= DETECTED:
        return "detected"
    if score >= POSSIBLE:
        return "possible"
    return "weak"


def mood_timestamps(mood_id: str, window_moods: list[list[dict]], window_times: list[tuple[float, float]],
                    track_score: float) -> list[dict]:
    """Time ranges where this mood's windowed evidence is well above its own track-level median."""
    if not window_moods:
        return []
    series = np.array([next((m["score"] for m in w if m["id"] == mood_id), np.nan) for w in window_moods], dtype=float)
    if np.all(np.isnan(series)):
        return []
    series = np.nan_to_num(series, nan=np.nanmedian(series))
    thr = max(np.percentile(series, 70), min(track_score, 55.0))
    on = series >= thr
    ranges = []
    i = 0
    while i < len(on):
        if on[i]:
            j = i
            while j + 1 < len(on) and on[j + 1]:
                j += 1
            ranges.append({
                "start": round(window_times[i][0], 2),
                "end": round(window_times[j][1], 2),
                "peak": round(float(series[i:j + 1].max()), 1),
                "peak_time": round(float(np.mean(window_times[i + int(np.argmax(series[i:j + 1]))])), 2),
            })
            i = j + 1
        else:
            i += 1
    ranges.sort(key=lambda r: -r["peak"])
    return ranges[:4]


SUPPORT_FEATURES = {
    "melancholic": ["valence", "mode", "tempo", "energy"],
    "somber": ["valence", "energy", "tempo", "mode"],
    "euphoric": ["energy", "valence", "loudness", "tempo"],
    "joyful": ["valence", "mode", "brightness"],
    "driving": ["tempo", "pulse", "groove", "energy"],
    "hypnotic": ["repetition", "pulse", "harmonic_movement"],
    "tense": ["tension", "mode", "energy"],
    "anxious": ["tension", "onset_density", "valence"],
    "cinematic": ["dynamic_contrast", "intensity", "instrumentalness"],
    "aggressive": ["energy", "loudness", "brightness"],
    "explosive": ["surges", "dynamic_contrast", "energy"],
    "peaceful": ["energy", "tension", "loudness"],
    "relaxed": ["energy", "tempo", "loudness"],
    "intimate": ["acousticness", "loudness", "energy"],
    "dark": ["valence", "brightness", "mode"],
}


def supporting_features(mood_id: str, facts: dict) -> list[dict]:
    keys = SUPPORT_FEATURES.get(mood_id, ["energy", "valence", "tempo"])
    return [facts[k] for k in keys if k in facts]


def explain_mood(entry: dict) -> str:
    present = [e for e in entry["evidence"] if e["value"] is not None]
    strong = [e for e in present if e["value"] >= 60][:3]
    weak = [e for e in present if e["value"] <= 35 and e["weight"] >= 0.15][:2]
    s = f"{entry['name']}: {entry['description']} "
    if strong:
        s += "Supported by " + ", ".join(f"{e['label']} ({e['value']:.0f})" for e in strong) + ". "
    if weak:
        s += "Counter-evidence: " + ", ".join(f"{e['label']} ({e['value']:.0f})" for e in weak) + ". "
    if entry["evidence_agreement"] < 0.5:
        s += "Evidence sources disagree, so this reading is uncertain."
    return s.strip()


def open_vocabulary(clap_scores: dict[str, float] | None, top: int = 8) -> list[dict]:
    if not clap_scores:
        return []
    items = [{"term": t, "affinity": round(clap_scores[t] * 100, 1)} for t in OPEN_VOCABULARY if t in clap_scores]
    items.sort(key=lambda r: -r["affinity"])
    return items[:top]


def blends(moods: list[dict]) -> list[dict]:
    """Pairs of co-occurring moods from different families (e.g. melancholic + driving)."""
    strong = [m for m in moods if m["score"] >= 55]
    out = []
    for i, a in enumerate(strong):
        for b in strong[i + 1:]:
            if a["group"] != b["group"]:
                out.append({"moods": [a["name"], b["name"]], "strength": round(min(a["score"], b["score"]), 1),
                            "label": f"{a['name']} × {b['name']}"})
    out.sort(key=lambda r: -r["strength"])
    return out[:4]


def valence_mixed(heads: dict) -> float | None:
    happy, sad = heads.get("mood_happy"), heads.get("mood_sad")
    if happy is None or sad is None:
        return None
    return float(np.clip(2 * min(happy, sad) + 0.3 * (1 - abs(happy - sad)) - 0.3, 0, 1))


def dims01_from_scores(scores: dict) -> dict:
    return {k: (v["value"] / 100.0) for k, v in scores.items()}


__all__ = ["score_moods", "mood_timestamps", "explain_mood", "open_vocabulary", "blends", "strength_label",
           "load_calibration", "valence_mixed", "dims01_from_scores", "supporting_features", "va01"]
