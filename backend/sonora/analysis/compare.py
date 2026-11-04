"""Multi-track comparison: aligned numbers and grounded difference statements."""

from __future__ import annotations

import numpy as np

from .features import PITCH_CLASSES
from .scores import DIMENSIONS

# (comparative up, comparative down, superlative up, superlative down)
DIM_PHRASES = {
    "energy": ("more energetic", "calmer", "most energetic", "calmest"),
    "danceability": ("more danceable", "less danceable", "most danceable", "least danceable"),
    "valence": ("more positive in character", "darker in character", "most positive in character", "darkest in character"),
    "acousticness": ("more acoustic", "more electronic", "most acoustic", "most electronic"),
    "instrumentalness": ("more instrumental", "more vocal-led", "most instrumental", "most vocal-led"),
    "emotional_intensity": ("more emotionally intense", "more emotionally restrained", "most emotionally intense", "most emotionally restrained"),
}
MIN_TEMPO_CONFIDENCE = 0.4

CAMELOT_MAJOR = {"B": "1B", "F#": "2B", "C#": "3B", "G#": "4B", "D#": "5B", "A#": "6B", "F": "7B", "C": "8B", "G": "9B",
                 "D": "10B", "A": "11B", "E": "12B"}
CAMELOT_MINOR = {"G#": "1A", "D#": "2A", "A#": "3A", "F": "4A", "C": "5A", "G": "6A", "D": "7A", "A": "8A", "E": "9A",
                 "B": "10A", "F#": "11A", "C#": "12A"}


def camelot(key: str | None) -> str | None:
    if not key:
        return None
    tonic, _, mode = key.partition(" ")
    return (CAMELOT_MAJOR if mode == "major" else CAMELOT_MINOR).get(tonic)


def _resample(curve: list[float], n: int = 50) -> list[float]:
    if not curve:
        return []
    x = np.linspace(0, 1, len(curve))
    return [round(float(v), 1) for v in np.interp(np.linspace(0, 1, n), x, curve)]


def _letter(i: int) -> str:
    return chr(65 + i)


def compare(results: list[dict]) -> dict:
    tracks = []
    for i, r in enumerate(results):
        fp = r["fingerprint"]
        tracks.append({
            "letter": _letter(i), "id": r["id"], "title": r["track"]["title"], "artist": r["track"].get("artist"),
            "duration": r["track"]["duration"], "mode": r["analysis"]["mode"],
            "scores": {d: r["scores"][d]["value"] for d in DIMENSIONS},
            "confidence": {d: r["scores"][d]["confidence_label"] for d in DIMENSIONS},
            "moods": [{"id": m["id"], "name": m["name"], "score": m["score"], "group": m["group"]} for m in r["moods"]],
            "bpm": fp.get("bpm"), "tempo_confidence": fp.get("tempo_confidence"),
            "key": fp.get("key"), "camelot": camelot(fp.get("key")),
            "integrated_lufs": fp.get("integrated_lufs"), "loudness_range_lu": fp.get("loudness_range_lu"),
            "spectral_centroid_hz": fp.get("spectral_centroid_hz"), "harmonicity": fp.get("harmonicity"),
            "onset_rate_per_s": fp.get("onset_rate_per_s"), "pulse_clarity": fp.get("pulse_clarity"),
            "groove_consistency": fp.get("groove_consistency"), "syncopation": fp.get("syncopation"),
            "tonal_tension": fp.get("tonal_tension"), "band_energy_share": fp.get("band_energy_share"),
            "timeline": {d: _resample(((r.get("timeline") or {}).get("curves") or {}).get(d, [])) for d in
                         ("energy", "valence", "emotional_intensity", "danceability")},
            "instrumentation": [x["instrument"] for x in (r.get("instrumentation") or [])[:4]],
        })
    statements = differences(tracks)
    return {"tracks": tracks, "differences": statements, "pairwise": pairwise(tracks)}


def differences(tracks: list[dict]) -> list[dict]:
    """Ranked natural-language contrasts. With >2 tracks, extremes are described."""
    out: list[dict] = []
    if len(tracks) < 2:
        return out
    for d in DIMENSIONS:
        vals = [(t["scores"][d], t) for t in tracks]
        hi, lo = max(vals, key=lambda v: v[0]), min(vals, key=lambda v: v[0])
        gap = hi[0] - lo[0]
        if gap >= 8:
            up, down, sup_up, sup_down = DIM_PHRASES[d]
            text = (f"Track {hi[1]['letter']} is {up} than Track {lo[1]['letter']} ({hi[0]:.0f} vs {lo[0]:.0f})"
                    if len(tracks) == 2 else
                    f"Track {hi[1]['letter']} is the {sup_up} ({hi[0]:.0f}); Track {lo[1]['letter']} is the {sup_down} ({lo[0]:.0f})")
            out.append({"kind": "dimension", "dimension": d, "magnitude": gap, "text": text + "."})

    # Interplay statements: the interesting cases where dimensions diverge.
    for a in tracks:
        for b in tracks:
            if a is b:
                continue
            ia, ib = a["scores"]["emotional_intensity"], b["scores"]["emotional_intensity"]
            la, lb = a.get("integrated_lufs"), b.get("integrated_lufs")
            ea, eb = a["scores"]["energy"], b["scores"]["energy"]
            if ib - ia >= 10 and la is not None and lb is not None and lb < la - 2:
                out.append({"kind": "interplay", "magnitude": ib - ia + 5,
                            "text": f"Track {b['letter']} is more emotionally intense ({ib:.0f} vs {ia:.0f}) despite being "
                                    f"{la - lb:.1f} LU quieter — its intensity comes from expression rather than loudness."})
            if ea - eb >= 12 and a["scores"]["valence"] < b["scores"]["valence"] - 10:
                out.append({"kind": "interplay", "magnitude": ea - eb,
                            "text": f"Track {a['letter']} has more energy ({ea:.0f} vs {eb:.0f}) yet a darker emotional profile "
                                    f"(valence {a['scores']['valence']:.0f} vs {b['scores']['valence']:.0f})."})
    groove = [(t.get("groove_consistency"), t) for t in tracks if t.get("groove_consistency") is not None]
    if len(groove) >= 2:
        hi, lo = max(groove, key=lambda v: v[0]), min(groove, key=lambda v: v[0])
        if hi[0] - lo[0] >= 0.1:
            out.append({"kind": "rhythm", "magnitude": (hi[0] - lo[0]) * 60,
                        "text": f"Track {hi[1]['letter']} has the {'more' if len(tracks) == 2 else 'most'} consistent dance groove (bar-to-bar consistency "
                                f"{hi[0]:.2f} vs {lo[0]:.2f})."})
    ac = sorted(tracks, key=lambda t: t["scores"]["acousticness"])
    if ac[-1]["scores"]["acousticness"] >= 60 and ac[0]["scores"]["acousticness"] <= 40:
        out.append({"kind": "timbre", "magnitude": ac[-1]["scores"]["acousticness"] - ac[0]["scores"]["acousticness"],
                    "text": f"Track {ac[0]['letter']} is predominantly electronic, while Track {ac[-1]['letter']} is mostly acoustic."})
    # Only compare tempos the beat tracker is reasonably sure of (half/double-time errors are common).
    bpms = [(t["bpm"], t) for t in tracks if t.get("bpm") and (t.get("tempo_confidence") or 0) >= MIN_TEMPO_CONFIDENCE]
    if len(bpms) >= 2:
        hi, lo = max(bpms, key=lambda v: v[0]), min(bpms, key=lambda v: v[0])
        if hi[0] - lo[0] >= 8:
            out.append({"kind": "tempo", "magnitude": (hi[0] - lo[0]) / 3,
                        "text": f"Track {hi[1]['letter']} is faster ({hi[0]:.0f} vs {lo[0]:.0f} BPM) — though tempo alone does not make a track more energetic."})
    bright = [(t["spectral_centroid_hz"], t) for t in tracks if t.get("spectral_centroid_hz")]
    if len(bright) >= 2:
        hi, lo = max(bright, key=lambda v: v[0]), min(bright, key=lambda v: v[0])
        if hi[0] / max(lo[0], 1) >= 1.3:
            out.append({"kind": "spectrum", "magnitude": 10,
                        "text": f"Track {hi[1]['letter']} sounds brighter (spectral centroid {hi[0]:.0f} Hz vs {lo[0]:.0f} Hz)."})
    # Top-mood contrast.
    for t in tracks:
        others = [o for o in tracks if o is not t]
        top = t["moods"][0] if t["moods"] else None
        if top:
            other_scores = [next((m["score"] for m in o["moods"] if m["id"] == top["id"]), 0) for o in others]
            if other_scores and top["score"] - max(other_scores) >= 12:
                out.append({"kind": "mood", "magnitude": top["score"] - max(other_scores),
                            "text": f"Track {t['letter']}'s defining mood is {top['name'].lower()} ({top['score']:.0f}), much weaker "
                                    f"elsewhere ({max(other_scores):.0f} at most)."})
    out.sort(key=lambda s: -s["magnitude"])
    seen, unique = set(), []
    for s in out:
        if s["text"] not in seen:
            seen.add(s["text"])
            unique.append({**s, "magnitude": round(float(s["magnitude"]), 1)})
    return unique[:10]


def pairwise(tracks: list[dict]) -> list[dict]:
    pairs = []
    for i, a in enumerate(tracks):
        for b in tracks[i + 1:]:
            va = np.array([a["scores"][d] for d in DIMENSIONS])
            vb = np.array([b["scores"][d] for d in DIMENSIONS])
            dist = float(np.linalg.norm(va - vb) / np.sqrt(len(DIMENSIONS)))
            mix = None
            if a.get("camelot") and b.get("camelot") and a.get("bpm") and b.get("bpm"):
                na, la = int(a["camelot"][:-1]), a["camelot"][-1]
                nb, lb = int(b["camelot"][:-1]), b["camelot"][-1]
                harmonic = (na == nb) or (la == lb and min((na - nb) % 12, (nb - na) % 12) == 1)
                ratio = max(a["bpm"], b["bpm"]) / min(a["bpm"], b["bpm"])
                tempo_ok = ratio <= 1.06 or abs(ratio - 2) <= 0.12
                mix = {"harmonic_match": harmonic, "tempo_compatible": tempo_ok,
                       "camelot": [a["camelot"], b["camelot"]]}
            pairs.append({"a": a["letter"], "b": b["letter"], "profile_distance": round(dist, 1),
                          "similarity": round(max(0.0, 100 - dist * 2), 1), "dj_mix": mix})
    return pairs


__all__ = ["compare", "camelot", "PITCH_CLASSES"]
