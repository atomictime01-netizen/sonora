"""Ask SONORA without an LLM: intent detection + answers composed from the analysis.

Every number in an answer is read from the result document; when a question cannot be
answered from the data the engine says so. Used when no Anthropic key is configured, or
when the user chooses local answers.
"""

from __future__ import annotations

import re

import numpy as np

from ..analysis.explain import mmss
from ..analysis.taxonomy import MOODS, OPEN_VOCABULARY

DIM_WORDS = {
    "energy": ["energy", "energetic", "intense sound", "powerful", "calm", "subdued", "loud", "quiet", "mellow"],
    "danceability": ["dance", "danceab", "groove", "groovy", "dancing"],
    "valence": ["sad", "happy", "valence", "positive", "negative", "dark", "bright mood", "uplifting", "depress", "cheerful", "gloomy"],
    "acousticness": ["acoustic", "electronic", "synthetic", "organic", "produced"],
    "instrumentalness": ["instrumental", "vocal", "voice", "singing", "singer", "vocals"],
    "emotional_intensity": ["emotional", "intensity", "intense", "dramatic", "expressive", "moving", "charged"],
}

SECTION_WORDS = ["intro", "verse", "chorus", "bridge", "drop", "breakdown", "outro", "build-up", "buildup"]


def _ranges_for(term: str, result: dict) -> list[tuple[float, float]]:
    dur = result["track"]["duration"]
    term = term.lower()
    if term in ("first half", "beginning half"):
        return [(0, dur / 2)]
    if term in ("second half", "last half"):
        return [(dur / 2, dur)]
    if term in ("beginning", "start", "opening"):
        return [(0, min(30, dur / 4))]
    if term in ("end", "ending", "finish", "close"):
        return [(max(0, dur - 30), dur)]
    out = []
    for s in result.get("sections", []):
        if (s.get("label") or "").lower().replace("-", "") == term.replace("-", ""):
            out.append((s["start"], s["end"]))
    return out


def _window_stats(result: dict, ranges: list[tuple[float, float]]) -> dict | None:
    rows = [w for w in (result.get("timeline") or {}).get("windows", []) if any(a <= w["time"] < b for a, b in ranges)]
    if not rows:
        return None
    dims = {k: float(np.mean([r["dims"][k] for r in rows])) for k in rows[0]["dims"]}
    loud = [r["features"]["loudness_lufs"] for r in rows if r["features"]["loudness_lufs"] is not None]
    tally: dict[str, float] = {}
    for r in rows:
        for m in r["moods"][:2]:
            tally[m["name"]] = tally.get(m["name"], 0) + m["score"]
    feats = {
        "loudness": float(np.mean(loud)) if loud else None,
        "onset_rate": float(np.mean([r["features"]["onset_rate"] for r in rows])),
        "brightness": float(np.mean([r["features"]["centroid_hz"] for r in rows])),
        "percussive": float(np.mean([r["features"]["percussive_ratio"] for r in rows])),
        "voice": float(np.mean([r["features"]["vocal_presence"] for r in rows if r["features"]["vocal_presence"] is not None] or [np.nan])),
        "tension": float(np.mean([r["features"]["tension"] for r in rows])),
    }
    return {"dims": dims, "features": feats, "moods": sorted(tally, key=tally.get, reverse=True)[:3], "n": len(rows)}


def _fmt_range(ranges: list[tuple[float, float]]) -> str:
    return ", ".join(f"{mmss(a)}–{mmss(b)}" for a, b in ranges[:3])


def _compare_ranges(result: dict, a_term: str, b_term: str) -> str | None:
    ra, rb = _ranges_for(a_term, result), _ranges_for(b_term, result)
    if not ra or not rb:
        missing = [t for t, r in ((a_term, ra), (b_term, rb)) if not r]
        labels = sorted({s["label"] for s in result.get("sections", []) if s.get("label")})
        return (f"SONORA did not detect a section it could label **{', '.join(missing)}** with enough evidence. "
                f"Labelled sections in this track: {', '.join(labels) if labels else 'none (only neutral Section A/B/... names)'}.")
    sa, sb = _window_stats(result, ra), _window_stats(result, rb)
    if not sa or not sb:
        return None
    lines = [f"**{a_term.title()}** ({_fmt_range(ra)}) vs **{b_term.title()}** ({_fmt_range(rb)}):"]
    diffs = sorted(((k, sb["dims"][k] - sa["dims"][k]) for k in sa["dims"]), key=lambda kv: -abs(kv[1]))
    for k, d in diffs[:4]:
        if abs(d) >= 3:
            lines.append(f"- {k.replace('_', ' ').title()}: {sa['dims'][k]:.0f} → {sb['dims'][k]:.0f} ({d:+.0f})")
    fa, fb = sa["features"], sb["features"]
    if fa["loudness"] is not None and fb["loudness"] is not None:
        lines.append(f"- Loudness (short-term): {fa['loudness']:.1f} → {fb['loudness']:.1f} LUFS ({fb['loudness'] - fa['loudness']:+.1f} LU)")
    lines.append(f"- Onset density: {fa['onset_rate']:.1f} → {fb['onset_rate']:.1f} per second; brightness {fa['brightness']:.0f} → {fb['brightness']:.0f} Hz")
    if not np.isnan(fa["voice"]) and not np.isnan(fb["voice"]):
        lines.append(f"- Vocal presence (classifier): {fa['voice'] * 100:.0f}% → {fb['voice'] * 100:.0f}%")
    lines.append(f"- Dominant moods: {', '.join(sa['moods']) or '—'} → {', '.join(sb['moods']) or '—'}")
    between = [e for e in result.get("events", []) if ra[0][1] - 2 <= e["time"] <= rb[0][0] + 2]
    if between:
        lines.append("Transitions in between: " + "; ".join(f"{mmss(e['time'])} {e['label'].lower()}" for e in between[:4]) + ".")
    return "\n".join(lines)


LOW_WORDS = {"valence": ["sad", "dark", "negative", "depress", "gloomy"], "energy": ["calm", "subdued", "quiet", "mellow"]}
HIGH_WORDS = {"valence": ["happy", "positive", "uplifting", "cheerful"], "energy": ["energetic", "powerful", "loud"]}


def _premise_check(result: dict, dim: str, question: str) -> str | None:
    """Correct a question whose premise contradicts the measurement ("why is it so sad?" at valence 70)."""
    value = result["scores"][dim]["value"]
    label = result["scores"][dim]["label"]
    low_word = next((w for w in LOW_WORDS.get(dim, []) if w in question), None)
    high_word = next((w for w in HIGH_WORDS.get(dim, []) if w in question), None)
    asks_low = bool(re.search(r"\b(low|lack|not)\b", question)) or low_word is not None
    asks_high = bool(re.search(r"\bhigh\b", question)) or high_word is not None
    if asks_low and value >= 55:
        word = {"sad": "sad", "dark": "dark", "negative": "negative", "depress": "depressing", "gloomy": "gloomy"}.get(low_word or "", "low")
        return f"SONORA does not measure this as {word} — {label.lower()} is {value:.0f}/100, which is on the higher side."
    if asks_high and value <= 45:
        word = high_word or "high"
        return f"SONORA does not measure this as {word} — {label.lower()} is {value:.0f}/100, which is on the lower side."
    return None


def _dimension_answer(result: dict, dim: str, question: str) -> str:
    s = result["scores"][dim]
    comps = s["components"]
    value = s["value"]
    ups = [c for c in comps if c["value"] is not None and c["value"] >= value + 5][:3]
    downs = [c for c in comps if c["value"] is not None and c["value"] <= value - 5][:3]
    lines = [f"**{s['label']} is {value:.0f}/100 ({s['category'].lower()}, {s['confidence_label']} confidence, ±{s['uncertainty']:.0f}).**"]
    premise = _premise_check(result, dim, question)
    if premise:
        lines.insert(0, premise)
    if ups:
        lines.append("Pushing it up: " + "; ".join(f"{c['label']} {c['value']:.0f}" + (f" ({c['raw']})" if c["raw"] else "") for c in ups) + ".")
    if downs:
        lines.append("Holding it down: " + "; ".join(f"{c['label']} {c['value']:.0f}" + (f" ({c['raw']})" if c["raw"] else "") for c in downs) + ".")
    tl = result.get("timeline") or {}
    curve = (tl.get("curves") or {}).get(dim)
    if curve and len(curve) > 3:
        hi, lo = int(np.argmax(curve)), int(np.argmin(curve))
        lines.append(f"Over time it ranges from {min(curve):.0f} (around {mmss(tl['times'][lo])}) to {max(curve):.0f} (around {mmss(tl['times'][hi])}).")
    if dim == "valence" and result["fingerprint"].get("mode_tendency_label"):
        lines.append(f"Pitch content is {result['fingerprint']['mode_tendency_label']} ({result['fingerprint'].get('key')}); "
                     "SONORA treats mode as a weak cue only.")
    if dim == "emotional_intensity" or "despite" in question or "even though" in question:
        e = result["scores"]["energy"]["value"]
        i = result["scores"]["emotional_intensity"]["value"]
        if i - e >= 10:
            lines.append(f"Intensity ({i:.0f}) exceeds energy ({e:.0f}): the charge comes from expressive cues — "
                         f"dynamic contrast {result['fingerprint'].get('loudness_range_lu', 0):.1f} LU, tonal tension "
                         f"{result['fingerprint'].get('tonal_tension', 0):.2f} and expressive mood tags — rather than loudness or speed.")
    lines.append(f"_{s['nature']}_")
    return "\n\n".join(lines)


def _mood_answer(result: dict, mood_id: str) -> str:
    m = next((x for x in result["moods"] if x["id"] == mood_id), None)
    if not m:
        return "That mood was not scored in this analysis."
    rank = [x["id"] for x in result["moods"]].index(mood_id) + 1
    ev = [e for e in m["evidence"] if e["value"] is not None]
    lines = [f"**{m['name']}: evidence strength {m['score']:.0f}/100 ({m['strength']}), ranked #{rank} of {len(result['moods'])} moods.**",
             m["description"]]
    if ev:
        lines.append("Evidence: " + "; ".join(f"{e['label']} {e['value']:.0f} ({e['kind']})" for e in ev[:5]) + ".")
    if m.get("timestamps"):
        lines.append("Strongest at " + ", ".join(f"{mmss(t['start'])}–{mmss(t['end'])}" for t in m["timestamps"][:3]) + ".")
    if m.get("calibrated_probability") is not None:
        lines.append(f"Calibrated probability: {m['calibrated_probability'] * 100:.0f}%.")
    else:
        lines.append("_This is an uncalibrated evidence strength, not a probability._")
    return "\n\n".join(lines)


def _open_vocab_answer(result: dict, term: str) -> str | None:
    items = {x["term"]: x["affinity"] for x in result["mood_summary"].get("open_vocabulary") or []}
    if term in items:
        return (f"CLAP (audio-text similarity) rates **{term}** at {items[term]:.0f}/100 relative affinity — one of the descriptors that best "
                "matches this recording. This is a similarity score, not a classifier probability.")
    return None


def answer(result: dict, question: str) -> dict:
    q = question.lower().strip()
    # Two-way mood comparison: "more A or B".
    mood_names = {m["name"].lower(): m["id"] for m in MOODS}
    found_moods = [mid for name, mid in mood_names.items() if re.search(rf"\b{name}", q)]
    if len(found_moods) >= 2 and (" or " in q or "versus" in q or " vs" in q):
        a, b = found_moods[:2]
        ma = next(x for x in result["moods"] if x["id"] == a)
        mb = next(x for x in result["moods"] if x["id"] == b)
        lead, other = (ma, mb) if ma["score"] >= mb["score"] else (mb, ma)
        gap = lead["score"] - other["score"]
        verdict = "clearly" if gap >= 12 else "slightly" if gap >= 4 else "about equally — the evidence barely separates them"
        text = (f"**More {lead['name'].lower()} than {other['name'].lower()} — {verdict}** "
                f"({lead['score']:.0f} vs {other['score']:.0f} evidence strength).\n\n"
                + _mood_answer(result, lead["id"]) + "\n\n" + _mood_answer(result, other["id"]))
        return {"answer": text, "intent": "mood_comparison"}

    # Section / half comparisons. Halves first, so "the first and second half" is not read as a
    # section called "first".
    if re.search(r"\bfirst\b", q) and re.search(r"\bsecond\b", q) and "half" in q:
        cmp = _compare_ranges(result, "first half", "second half")
        if cmp:
            return {"answer": cmp, "intent": "half_comparison"}
    m = re.search(r"between (?:the )?([a-z\- ]+?) and (?:the )?([a-z\- ]+?)(?:\?|$| sections?)", q)
    if m:
        cmp = _compare_ranges(result, m.group(1).strip(), m.group(2).strip())
        if cmp:
            return {"answer": cmp, "intent": "section_comparison"}

    # Questions about one section ("what makes the chorus energetic").
    for word in SECTION_WORDS:
        if re.search(rf"\b{word}\b", q):
            ranges = _ranges_for(word, result)
            if not ranges:
                return {"answer": _compare_ranges(result, word, "first half") or "", "intent": "section_missing"}
            st = _window_stats(result, ranges)
            whole = _window_stats(result, [(0, result["track"]["duration"] + 1)])
            if st and whole:
                diffs = sorted(((k, st["dims"][k] - whole["dims"][k]) for k in st["dims"]), key=lambda kv: -abs(kv[1]))
                lines = [f"**The {word} ({_fmt_range(ranges)}) compared with the whole track:**"]
                for k, d in diffs[:4]:
                    lines.append(f"- {k.replace('_', ' ').title()}: {st['dims'][k]:.0f} vs {whole['dims'][k]:.0f} ({d:+.0f})")
                f, w = st["features"], whole["features"]
                if f["loudness"] is not None and w["loudness"] is not None:
                    lines.append(f"- Loudness {f['loudness']:.1f} LUFS vs {w['loudness']:.1f} ({f['loudness'] - w['loudness']:+.1f} LU)")
                lines.append(f"- Onsets {f['onset_rate']:.1f}/s vs {w['onset_rate']:.1f}/s; percussive share {f['percussive'] * 100:.0f}% vs {w['percussive'] * 100:.0f}%")
                lines.append(f"- Moods here: {', '.join(st['moods'])}")
                sec = next((s for s in result["sections"] if (s.get("label") or "").lower() == word), None)
                if sec and sec.get("evidence"):
                    lines.append(f"Why SONORA calls it a {word}: {sec['evidence'][0]}.")
                return {"answer": "\n".join(lines), "intent": "section_detail"}

    # Single mood.
    if found_moods:
        return {"answer": _mood_answer(result, found_moods[0]), "intent": "mood"}
    for term in OPEN_VOCABULARY:
        if re.search(rf"\b{re.escape(term)}\b", q):
            ans = _open_vocab_answer(result, term)
            if ans:
                return {"answer": ans, "intent": "open_vocabulary"}

    # Facts.
    fp = result["fingerprint"]
    if re.search(r"\b(bpm|tempo|fast|slow|speed)\b", q):
        alt = fp.get("tempo_alternatives") or []
        return {"answer": f"Tempo ≈ **{fp['bpm']:.0f} BPM** (tempo confidence {fp.get('tempo_confidence', 0):.2f}, pulse clarity "
                          f"{fp.get('pulse_clarity', 0):.2f})." + (f" A {alt[0]['relation']} reading of {alt[0]['bpm']} BPM is also plausible." if alt else ""),
                "intent": "fact"}
    if re.search(r"\b(key|scale|major|minor|harmony|chord)", q):
        return {"answer": f"The pitch-class profile best matches **{fp['key']}** (confidence {fp.get('key_confidence', 0):.2f}; runner-up "
                          f"{fp.get('key_runner_up')}). Mode tendency: {fp.get('mode_tendency_label')}. Harmonic changes ≈ "
                          f"{fp.get('harmonic_change_rate_per_min') or 0:.0f} per minute; tonal tension {fp.get('tonal_tension', 0):.2f}.",
                "intent": "fact"}
    if re.search(r"\b(instrument|instruments|piano|guitar|drum|synth|strings)", q):
        inst = result.get("instrumentation") or []
        if inst:
            return {"answer": "Instrument tagger (MTG-Jamendo, model estimate): " + ", ".join(
                f"{x['instrument']} ({x['activation'] * 100:.0f}%)" for x in inst[:6]) + ".", "intent": "fact"}
    if re.search(r"\b(genre|style)\b", q):
        st = result.get("styles") or []
        if st:
            return {"answer": "Closest Discogs styles (EffNet, model estimate): " + ", ".join(f"{s['genre']} — {s['style']}" for s in st[:4]) + ".",
                    "intent": "fact"}
    if re.search(r"\b(lufs|loudness|master)", q):
        return {"answer": f"Integrated loudness **{fp['integrated_lufs']} LUFS**, loudness range {fp['loudness_range_lu']} LU, "
                          f"true peak {fp['true_peak_dbtp']} dBTP, peak-to-loudness ratio {fp.get('plr_db')} dB.", "intent": "fact"}

    # Dimensions.
    best_dim, best_hits = None, 0
    for dim, words in DIM_WORDS.items():
        hits = sum(1 for w in words if w in q)
        if hits > best_hits:
            best_dim, best_hits = dim, hits
    if "despite" in q or "even though" in q or ("quiet" in q and "intense" in q):
        best_dim = "emotional_intensity"
    if best_dim:
        return {"answer": _dimension_answer(result, best_dim, q), "intent": f"dimension:{best_dim}"}

    # Fallback: identity summary.
    ex = result.get("explanation") or {}
    return {"answer": (ex.get("summary") or "") + "\n\n" + " ".join(ex.get("interpretations", [])[:3])
            + "\n\nTry asking about a dimension (\"why is the danceability low?\"), a mood (\"is it more melancholic or nostalgic?\"), "
              "a section (\"what changes between the intro and the drop?\") or a measurement (tempo, key, loudness).",
            "intent": "summary"}
