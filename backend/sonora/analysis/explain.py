"""Layer 6 — explanations grounded in the analysis.

``compose_explanation`` is SONORA's deterministic explanation composer: every sentence is
generated from a measured value or a model output in the result, and sentences are split
into *observations* (what was measured) and *interpretations* (what it suggests). When an
LLM is configured, ``llm/claude.py`` can additionally write prose from the same facts.
"""

from __future__ import annotations

import numpy as np


def mmss(t: float | None) -> str:
    if t is None:
        return "?"
    t = max(0.0, float(t))
    return f"{int(t // 60)}:{int(t % 60):02d}"


def _dim(result: dict, key: str) -> float:
    return float(result["scores"][key]["value"])


def _band(v: float) -> str:
    return "very low" if v < 20 else "low" if v < 40 else "moderate" if v < 60 else "high" if v < 80 else "very high"


def fact_table(result: dict) -> dict:
    """Named, human-readable facts used as 'supporting features' for moods and in Ask SONORA."""
    fp = result["fingerprint"]
    s = result["scores"]
    facts = {}
    for key in ("energy", "valence", "danceability", "acousticness", "instrumentalness"):
        facts[key] = {"label": s[key]["label"], "value": f"{s[key]['value']:.0f}/100 ({s[key]['category'].lower()})",
                      "kind": "estimate"}
    facts["intensity"] = {"label": "Emotional intensity", "value": f"{s['emotional_intensity']['value']:.0f}/100", "kind": "estimate"}
    if fp.get("bpm"):
        facts["tempo"] = {"label": "Tempo", "value": f"{fp['bpm']:.0f} BPM", "kind": "measurement"}
    if fp.get("key"):
        facts["mode"] = {"label": "Key / mode", "value": f"{fp['key']} ({fp['mode_tendency_label']})", "kind": "measurement"}
    if fp.get("integrated_lufs") is not None:
        facts["loudness"] = {"label": "Integrated loudness", "value": f"{fp['integrated_lufs']:.1f} LUFS", "kind": "measurement"}
    if fp.get("loudness_range_lu") is not None:
        facts["dynamic_contrast"] = {"label": "Loudness range", "value": f"{fp['loudness_range_lu']:.1f} LU", "kind": "measurement"}
    if fp.get("spectral_centroid_hz"):
        facts["brightness"] = {"label": "Spectral centroid", "value": f"{fp['spectral_centroid_hz']:.0f} Hz", "kind": "measurement"}
    if fp.get("pulse_clarity") is not None:
        facts["pulse"] = {"label": "Pulse clarity", "value": f"{fp['pulse_clarity']:.2f}", "kind": "measurement"}
    if fp.get("groove_consistency") is not None:
        facts["groove"] = {"label": "Groove consistency", "value": f"{fp['groove_consistency']:.2f}", "kind": "measurement"}
    if fp.get("tonal_tension") is not None:
        facts["tension"] = {"label": "Tonal tension", "value": f"{fp['tonal_tension']:.2f}", "kind": "measurement"}
    if fp.get("onset_rate_per_s") is not None:
        facts["onset_density"] = {"label": "Onset rate", "value": f"{fp['onset_rate_per_s']:.1f}/s", "kind": "measurement"}
    if fp.get("harmonic_change_rate_per_min") is not None:
        facts["harmonic_movement"] = {"label": "Harmonic changes", "value": f"{fp['harmonic_change_rate_per_min']:.0f}/min", "kind": "measurement"}
    if fp.get("repetition") is not None:
        facts["repetition"] = {"label": "Repetitiveness (embedding similarity)", "value": f"{fp['repetition']:.2f}", "kind": "measurement"}
    surge = max((e["magnitude"] for e in result.get("events", []) if e["type"] == "energy_surge"), default=None)
    if surge is not None:
        facts["surges"] = {"label": "Largest energy surge", "value": f"+{surge:.1f} LU", "kind": "measurement"}
    return facts


def _relationships(result: dict) -> list[str]:
    e, v = _dim(result, "energy"), _dim(result, "valence")
    i, d = _dim(result, "emotional_intensity"), _dim(result, "danceability")
    a, ins = _dim(result, "acousticness"), _dim(result, "instrumentalness")
    fp = result["fingerprint"]
    out = []
    if e >= 60 and v < 40:
        out.append(f"It pairs high energy ({e:.0f}) with a darker emotional character (valence {v:.0f}). That combination tends to read as "
                   "driven, tense or dramatic rather than happy — a reminder that energy and positivity are separate axes.")
    elif e >= 60 and v >= 60:
        out.append(f"Energy ({e:.0f}) and valence ({v:.0f}) are both high, so the momentum is heard as positive and outgoing.")
    elif e < 40 and v < 40:
        out.append(f"Low energy ({e:.0f}) combined with low valence ({v:.0f}) gives a subdued, inward and melancholic character.")
    elif e < 40 and v >= 60:
        out.append(f"It is calm (energy {e:.0f}) yet positive (valence {v:.0f}) — gentle and warm rather than sad.")
    else:
        out.append(f"Valence sits in the middle ({v:.0f}), so its emotional colour is mixed or ambiguous; energy is {_band(e)} ({e:.0f}).")
    if i - e >= 15:
        out.append(f"Emotional intensity ({i:.0f}) clearly exceeds energy ({e:.0f}): the expressiveness comes from dynamics, harmony and "
                   "phrasing rather than from loudness or speed.")
    elif e - i >= 20:
        out.append(f"Energy ({e:.0f}) is well above emotional intensity ({i:.0f}): it is forceful but emotionally steady or repetitive — "
                   "functional momentum more than drama.")
    if d >= 65:
        comps = result["scores"]["danceability"]["components"]
        lead = ", ".join(c["label"].lower() for c in comps[:2])
        out.append(f"Danceability is {_band(d)} ({d:.0f}), led by {lead}.")
    elif d < 35 and fp.get("bpm") and fp["bpm"] >= 120:
        out.append(f"Despite a tempo of {fp['bpm']:.0f} BPM, danceability is low ({d:.0f}) — the pulse is not regular or emphasised enough to dance to.")
    instruments = [x["instrument"] for x in (result.get("instrumentation") or [])[:3]]
    if a >= 60:
        out.append(f"It sounds mostly acoustic ({a:.0f})" + (f", with the instrument tagger hearing {', '.join(instruments)}." if instruments else "."))
    elif a < 40:
        out.append(f"It sounds mostly electronically produced (acousticness {a:.0f})" + (f"; prominent sources: {', '.join(instruments)}." if instruments else "."))
    if ins < 40:
        vf = result.get("vocals", {}).get("vocal_time_share")
        out.append(f"It is vocal-led (instrumentalness {ins:.0f})" + (f", with vocals detected in about {vf * 100:.0f}% of the track." if vf is not None else "."))
    elif ins >= 75:
        out.append(f"It is predominantly instrumental ({ins:.0f}).")
    mode = fp.get("mode_tendency_label")
    if mode == "minor-leaning" and v >= 60:
        out.append(f"Its pitch content leans minor ({fp.get('key')}), yet valence is positive — mode alone does not decide emotion.")
    elif mode == "major-leaning" and v < 40:
        out.append(f"Its pitch content leans major ({fp.get('key')}), yet valence is low — timbre, tempo and dynamics outweigh mode here.")
    return out


def _observations(result: dict) -> list[str]:
    fp = result["fingerprint"]
    obs = []
    if fp.get("bpm"):
        obs.append(f"Tempo ≈ {fp['bpm']:.0f} BPM (tempo confidence {fp.get('tempo_confidence', 0):.2f}, pulse clarity {fp.get('pulse_clarity', 0):.2f}).")
    if fp.get("key"):
        obs.append(f"Pitch-class profile best matches {fp['key']} (key confidence {fp.get('key_confidence', 0):.2f}; {fp.get('mode_tendency_label')}).")
    if fp.get("integrated_lufs") is not None:
        obs.append(f"Integrated loudness {fp['integrated_lufs']:.1f} LUFS, loudness range {fp.get('loudness_range_lu', 0):.1f} LU, true peak {fp.get('true_peak_dbtp', 0):.1f} dBTP.")
    if fp.get("spectral_centroid_hz"):
        obs.append(f"Median spectral centroid {fp['spectral_centroid_hz']:.0f} Hz; harmonic share of energy {fp.get('harmonicity', 0) * 100:.0f}%.")
    if fp.get("onset_rate_per_s") is not None:
        obs.append(f"{fp['onset_rate_per_s']:.1f} note/drum onsets per second; groove consistency {fp.get('groove_consistency') or 0:.2f}.")
    return obs


def compose_explanation(result: dict) -> dict:
    moods = [m for m in result.get("moods", []) if m["score"] >= 50][:3]
    e, v = _dim(result, "energy"), _dim(result, "valence")
    mood_txt = ", ".join(m["name"].lower() for m in moods) if moods else "no single dominant mood"
    summary = (f"A {_band(e)}-energy, {result['scores']['valence']['category'].lower()} recording whose strongest mood "
               f"readings are {mood_txt}.")
    interpretations = _relationships(result)
    if moods:
        m = moods[0]
        top_ev = [x for x in m["evidence"] if x["value"] is not None][:2]
        if top_ev:
            interpretations.append(f"The {m['name'].lower()} reading ({m['score']:.0f}) rests mainly on "
                                   + " and ".join(f"{x['label']} ({x['value']:.0f})" for x in top_ev) + ".")
    paragraphs = [
        {"title": "Identity", "kind": "interpretation", "text": summary},
        {"title": "Why it sounds this way", "kind": "interpretation", "text": " ".join(interpretations)},
    ]
    narrative = result.get("narrative", {}).get("text")
    if narrative:
        paragraphs.append({"title": "How it develops", "kind": "interpretation", "text": narrative})
    return {
        "source": "sonora-composer",
        "summary": summary,
        "paragraphs": paragraphs,
        "observations": _observations(result),
        "interpretations": interpretations,
        "caveats": [
            "Dimensions and moods are model estimates of perceived qualities, not objective properties of the music.",
            "Mood percentages are uncalibrated evidence strengths unless marked as calibrated probabilities.",
        ],
    }


def _arc(values: list[float]) -> str:
    v = np.asarray(values, dtype=float)
    if v.size < 6:
        return "steady"
    thirds = [v[: v.size // 3].mean(), v[v.size // 3: 2 * v.size // 3].mean(), v[2 * v.size // 3:].mean()]
    a, b, c = thirds
    if b - max(a, c) >= 8:
        return "arch"
    if min(a, c) - b >= 8:
        return "dip"
    if c - a >= 10:
        return "rising"
    if a - c >= 10:
        return "falling"
    return "steady"


ARC_TEXT = {
    "arch": "builds to a peak in the middle before easing off",
    "dip": "dips in the middle before returning",
    "rising": "grows steadily towards the end",
    "falling": "starts strongest and winds down",
    "steady": "stays broadly steady",
}


def compose_narrative(sections: list[dict], events: list[dict], timeline: dict) -> dict:
    if not timeline or not timeline.get("times"):
        return {"text": "", "beats": []}
    curves = timeline["curves"]
    times = timeline["times"]
    windows = timeline["windows"]
    beats = []
    energy_arc = _arc(curves["energy"])
    intensity_arc = _arc(curves["emotional_intensity"])

    def dominant_mood(a: float, b: float) -> str | None:
        tally: dict[str, float] = {}
        for w in windows:
            if a <= w["time"] < b:
                for m in w["moods"][:2]:
                    tally[m["name"]] = tally.get(m["name"], 0) + m["score"]
        return max(tally, key=tally.get).lower() if tally else None

    for s in sections:
        mood = dominant_mood(s["start"], s["end"])
        en = s.get("energy")
        desc = f"{mmss(s['start'])}–{mmss(s['end'])} · {s['name']}"
        detail = []
        if en is not None:
            detail.append(f"energy {en:.0f}")
        if s.get("intensity") is not None:
            detail.append(f"intensity {s['intensity']:.0f}")
        if mood:
            detail.append(f"mostly {mood}")
        beats.append({"time": s["start"], "text": desc + (": " + ", ".join(detail) if detail else "")})
    key_events = [e for e in events if e["type"] in ("energy_surge", "dynamic_drop", "rhythmic_entrance", "vocal_entrance", "key_change", "emotional_peak")]
    for e in key_events:
        beats.append({"time": e["time"], "text": f"{mmss(e['time'])} · {e['description']}"})
    beats.sort(key=lambda b: b["time"])

    peak_i = int(np.argmax(curves["energy"]))
    calm_i = int(np.argmin(curves["energy"]))
    inten_i = int(np.argmax(curves["emotional_intensity"]))
    parts = [f"Across the recording the energy {ARC_TEXT[energy_arc]}, peaking around {mmss(times[peak_i])} "
             f"(energy {curves['energy'][peak_i]:.0f}) and at its calmest near {mmss(times[calm_i])} ({curves['energy'][calm_i]:.0f})."]
    if inten_i != peak_i and abs(times[inten_i] - times[peak_i]) > 10:
        parts.append(f"The emotional peak ({curves['emotional_intensity'][inten_i]:.0f}) arrives at {mmss(times[inten_i])}, "
                     "separately from the loudest, most energetic moment.")
    else:
        parts.append(f"Emotional intensity {ARC_TEXT[intensity_arc]} and peaks with the energy around {mmss(times[inten_i])}.")
    opening = dominant_mood(0, min(30, times[-1]))
    closing = dominant_mood(max(0, times[-1] - 30), times[-1] + 1)
    if opening and closing and opening != closing:
        parts.append(f"It opens predominantly {opening} and closes predominantly {closing}.")
    labelled = [s for s in sections if s.get("label")]
    if labelled:
        parts.append("Recognisable sections: " + ", ".join(f"{s['label'].lower()} at {mmss(s['start'])}" for s in labelled[:5]) + ".")
    surges = [e for e in events if e["type"] == "energy_surge"]
    if surges:
        big = max(surges, key=lambda e: e["magnitude"])
        parts.append(f"The biggest lift is at {mmss(big['time'])} (+{big['magnitude']:.1f} LU in three seconds).")
    return {"text": " ".join(parts), "beats": beats, "energy_arc": energy_arc, "intensity_arc": intensity_arc}
