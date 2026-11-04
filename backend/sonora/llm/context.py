"""Compact, grounded context about one analysis for language models.

Only derived numbers and labels go in — never audio, never file paths. The same context
is used for the written explanation and for Ask SONORA, so the model can only talk about
what SONORA actually measured or estimated.
"""

from __future__ import annotations

import json

from ..analysis.explain import mmss

METHOD_NOTES = (
    "Semantics: the six dimensions are 0-100 model-estimated perceptual scores built by weighted evidence fusion; "
    "'confidence' reflects agreement between evidence sources, reliability priors and coverage — it is not a probability. "
    "Mood 'score' values are uncalibrated evidence strengths (0-100), not probabilities. CLAP values are audio-text "
    "similarities. BPM, key correlation, LUFS, LRA, spectral centroid etc. are signal measurements. Arousal/valence "
    "regressors output a 1-9 scale (DEAM/emoMusic). Section labels other than neutral 'Section X' names are rule-based "
    "and carry their own evidence. Major/minor mode is only a weak emotional cue."
)


def _dims(result: dict) -> dict:
    out = {}
    for key, s in result["scores"].items():
        out[key] = {
            "value": s["value"], "category": s["category"], "confidence": s["confidence_label"],
            "uncertainty_pm": s["uncertainty"],
            "evidence": [{"label": c["label"], "value_0_100": c["value"], "raw": c["raw"], "source": c["source"]}
                         for c in s["components"][:6]],
        }
    return out


def _timeline(result: dict, max_rows: int = 70) -> list[dict]:
    tl = result.get("timeline") or {}
    rows = tl.get("windows") or []
    step = max(1, len(rows) // max_rows + (1 if len(rows) % max_rows else 0))
    out = []
    for r in rows[::step]:
        out.append({
            "t": mmss(r["time"]),
            **{k[:3]: round(v) for k, v in r["dims"].items()},
            "lufs": r["features"]["loudness_lufs"],
            "voice": r["features"]["vocal_presence"],
            "moods": [m["name"] for m in r["moods"][:2]],
        })
    return out


def build_context(result: dict, max_rows: int = 70) -> str:
    fp = result["fingerprint"]
    ctx = {
        "track": {k: result["track"].get(k) for k in ("title", "artist", "duration", "codec", "sample_rate", "channels")},
        "analysis_mode": (result.get("analysis") or {}).get("mode"),
        "dimensions": _dims(result),
        "moods": [
            {"name": m["name"], "group": m["group"], "score": m["score"], "strength": m["strength"],
             "calibrated_probability": m.get("calibrated_probability"),
             "top_evidence": [{"label": e["label"], "value": e["value"], "kind": e["kind"]}
                              for e in m["evidence"] if e["value"] is not None][:4],
             "strongest_at": [f"{mmss(t['start'])}-{mmss(t['end'])}" for t in m.get("timestamps", [])[:3]]}
            for m in result["moods"][:14]
        ],
        "open_vocabulary_descriptors_clap": result["mood_summary"].get("open_vocabulary"),
        "mood_blends": result["mood_summary"].get("blends"),
        "measurements": {k: fp.get(k) for k in (
            "bpm", "tempo_confidence", "tempo_alternatives", "pulse_clarity", "beat_regularity", "groove_consistency",
            "syncopation", "rhythmic_complexity", "onset_rate_per_s", "key", "key_confidence", "mode_tendency",
            "mode_tendency_label", "relative_key", "chroma_entropy", "harmonic_change_rate_per_min", "tonal_tension",
            "harmonic_complexity", "dominant_pitch_classes", "integrated_lufs", "loudness_range_lu", "true_peak_dbtp",
            "plr_db", "dynamic_range_db", "spectral_centroid_hz", "spectral_rolloff_hz", "spectral_flatness",
            "harmonicity", "percussive_ratio", "band_energy_share", "musical_density", "repetition", "stereo_width")},
        "instrumentation_model_estimates": result.get("instrumentation", [])[:8],
        "style_estimates_discogs": result.get("styles", [])[:4],
        "vocals": result.get("vocals"),
        "arousal_valence_1_to_9": (result.get("model_outputs") or {}).get("arousal_valence"),
        "sections": [
            {"name": s["name"], "start": mmss(s["start"]), "end": mmss(s["end"]), "energy": s.get("energy"),
             "valence": s.get("valence"), "intensity": s.get("intensity"), "vocal_presence": s.get("vocal_presence"),
             "loudness_lufs": s.get("loudness_lufs"), "label_evidence": s.get("evidence")}
            for s in result.get("sections", [])
        ],
        "events": [{"t": mmss(e["time"]), "label": e["label"], "detail": e["description"]} for e in result.get("events", [])[:30]],
        "timeline_windows": _timeline(result, max_rows),
        "timeline_window": {"length_s": (result.get("timeline") or {}).get("window_s"), "hop_s": (result.get("timeline") or {}).get("hop_s")},
        "narrative": (result.get("narrative") or {}).get("text"),
        "warnings": (result.get("analysis") or {}).get("warnings"),
    }
    return METHOD_NOTES + "\n\nANALYSIS DATA (JSON):\n" + json.dumps(ctx, ensure_ascii=False, separators=(",", ":"), default=str)
