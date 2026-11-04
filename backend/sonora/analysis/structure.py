"""Structural segmentation, functional section labels and transition events.

Segmentation: 0.5 s blocks of standardised timbre (MFCC), harmony (chroma), loudness and
EffNet-embedding features -> self-similarity matrix -> Foote checkerboard novelty ->
boundaries -> segments clustered by similarity (A, B, C ...).

Functional labels (Intro, Verse, Chorus, Bridge, Drop, Breakdown, Outro) are assigned only
when explicit rules are met, and each label carries the evidence that triggered it.
Otherwise sections keep neutral names such as "Section B2".
"""

from __future__ import annotations

import numpy as np
from scipy import signal as sps
from scipy.cluster.hierarchy import fcluster, linkage
from scipy.spatial.distance import pdist

from . import features as F
from .learned import LearnedOutputs, embedding_novelty

BLOCK_S = 0.5


def _blocks(matrix: np.ndarray, frames_per_block: int) -> np.ndarray:
    n = matrix.shape[1] // frames_per_block
    trimmed = matrix[:, : n * frames_per_block]
    return trimmed.reshape(matrix.shape[0], n, frames_per_block).mean(axis=2)


def _zscore(x: np.ndarray) -> np.ndarray:
    return (x - x.mean(axis=1, keepdims=True)) / (x.std(axis=1, keepdims=True) + 1e-6)


def block_features(ff: F.FrameFeatures, tonal: F.TonalFeatures, lo: LearnedOutputs) -> np.ndarray:
    fpb = max(1, int(round(BLOCK_S * F.FPS)))
    mfcc = _blocks(ff.mfcc[1:], fpb)
    chroma = _blocks(tonal.chroma, fpb)
    rms_db = _blocks((20 * np.log10(ff.rms + 1e-9))[None, :], fpb)
    n = min(mfcc.shape[1], chroma.shape[1], rms_db.shape[1])
    parts = [_zscore(mfcc[:, :n]), 1.2 * _zscore(chroma[:, :n]), 0.8 * _zscore(rms_db[:, :n])]
    if lo.effnet_emb is not None and lo.effnet_times is not None and len(lo.effnet_times) > 4:
        emb = lo.effnet_emb - lo.effnet_emb.mean(axis=0)
        u, s, vt = np.linalg.svd(emb, full_matrices=False)
        k = min(12, vt.shape[0])
        proj = emb @ vt[:k].T  # (patches, k)
        block_t = (np.arange(n) + 0.5) * BLOCK_S
        idx = np.clip(np.searchsorted(lo.effnet_times, block_t), 0, len(lo.effnet_times) - 1)
        parts.append(1.0 * _zscore(proj[idx].T))
    X = np.vstack(parts)
    # Light temporal smoothing (2 s) so boundaries reflect sections, not single notes.
    kernel = np.ones(4) / 4
    X = np.apply_along_axis(lambda r: np.convolve(r, kernel, mode="same"), 1, X)
    return X


def foote_novelty(X: np.ndarray, half: int) -> np.ndarray:
    unit = X / (np.linalg.norm(X, axis=0, keepdims=True) + 1e-9)
    S = unit.T @ unit
    n = S.shape[0]
    g = np.outer(sps.windows.gaussian(2 * half, std=half / 2), sps.windows.gaussian(2 * half, std=half / 2))
    sign = np.ones((2 * half, 2 * half))
    sign[:half, half:] = -1
    sign[half:, :half] = -1
    K = g * sign
    padded = np.pad(S, half, mode="edge")
    nov = np.array([(padded[i:i + 2 * half, i:i + 2 * half] * K).sum() for i in range(n)])
    nov = np.clip(nov, 0, None)
    return nov / (nov.max() + 1e-9), S


def segment(X: np.ndarray, duration: float) -> tuple[list[tuple[float, float]], np.ndarray, np.ndarray]:
    n = X.shape[1]
    half = 16  # 8 s each side
    if n < 4 * half:
        return [(0.0, duration)], np.zeros(n), np.eye(n)
    nov, S = foote_novelty(X, half)
    min_gap = int(8.0 / BLOCK_S)
    peaks, props = sps.find_peaks(nov, distance=min_gap, prominence=0.08)
    target = int(np.clip(round(duration / 22.0), 2, 14))
    if peaks.size > target:
        keep = np.argsort(-props["prominences"])[:target]
        peaks = np.sort(peaks[keep])
    bounds = [0.0] + [float(p * BLOCK_S) for p in peaks] + [duration]
    segs = []
    for a, b in zip(bounds[:-1], bounds[1:]):
        if segs and b - a < 6.0:
            segs[-1] = (segs[-1][0], b)
        else:
            segs.append((a, b))
    if len(segs) > 1 and segs[-1][1] - segs[-1][0] < 6.0:
        last = segs.pop()
        segs[-1] = (segs[-1][0], last[1])
    return segs, nov, S


def cluster_segments(X: np.ndarray, segs: list[tuple[float, float]]) -> list[int]:
    if len(segs) <= 1:
        return [0] * len(segs)
    vecs = []
    for a, b in segs:
        i0, i1 = int(a / BLOCK_S), max(int(a / BLOCK_S) + 1, int(b / BLOCK_S))
        vecs.append(X[:, i0:i1].mean(axis=1))
    V = np.array(vecs)
    D = pdist(V, metric="cosine")
    Z = linkage(D, method="average")
    labels = fcluster(Z, t=0.45, criterion="distance")
    # Relabel in order of first appearance: 0 = A, 1 = B ...
    mapping, out = {}, []
    for lab in labels:
        if lab not in mapping:
            mapping[lab] = len(mapping)
        out.append(mapping[lab])
    return out


def _mean_in(times: list[float], values: list[float | None], a: float, b: float) -> float | None:
    vals = [v for t, v in zip(times, values) if a <= t < b and v is not None]
    return float(np.mean(vals)) if vals else None


def label_sections(segs: list[tuple[float, float]], clusters: list[int], timeline: dict, scores: dict,
                   duration: float) -> list[dict]:
    times = timeline["times"]
    curves = timeline["curves"]
    loud = curves["loudness_lufs"]
    valid_loud = [v for v in loud if v is not None]
    track_loud = float(np.median(valid_loud)) if valid_loud else None
    acoustic = scores["acousticness"]["value"]
    instrumental = scores["instrumentalness"]["value"]
    dance = scores["danceability"]["value"]
    electronic_dance = acoustic < 40 and dance > 55
    song_like = instrumental < 55

    sections = []
    counts: dict[int, int] = {}
    for (a, b), c in zip(segs, clusters):
        counts[c] = counts.get(c, 0) + 1
        letter = chr(ord("A") + c) if c < 26 else f"S{c}"
        sections.append({
            "start": round(a, 2), "end": round(b, 2), "duration": round(b - a, 2),
            "cluster": letter, "occurrence": counts[c],
            "loudness_lufs": None if _mean_in(times, loud, a, b) is None else round(_mean_in(times, loud, a, b), 1),
            "energy": _mean_in(times, curves["energy"], a, b),
            "valence": _mean_in(times, curves["valence"], a, b),
            "intensity": _mean_in(times, curves["emotional_intensity"], a, b),
            "danceability": _mean_in(times, curves["danceability"], a, b),
            "vocal_presence": _mean_in(times, curves["vocal_presence"], a, b),
            "label": None, "label_confidence": None, "evidence": [],
        })
    total = {c: counts[c] for c in counts}
    for s in sections:
        s["repeats"] = total[ord(s["cluster"][0]) - ord("A")] if len(s["cluster"]) == 1 else 1

    def rel(s: dict) -> float:
        return (s["loudness_lufs"] - track_loud) if (s["loudness_lufs"] is not None and track_loud is not None) else 0.0

    n = len(sections)
    if n >= 3:
        # Repeated material and its loudest instance.
        repeated = {}
        for s in sections:
            if s["repeats"] >= 2:
                repeated.setdefault(s["cluster"], []).append(s)
        ranked = sorted(repeated.items(), key=lambda kv: -np.mean([rel(x) for x in kv[1]]))
        # Intro / outro
        first, last = sections[0], sections[-1]
        if first["duration"] <= max(30.0, 0.2 * duration) and rel(first) <= -2.0:
            first["label"], first["label_confidence"] = "Intro", 0.7 if rel(first) <= -4 else 0.55
            first["evidence"].append(f"Opens the track {abs(rel(first)):.1f} LU quieter than the track median")
        if last["duration"] <= max(40.0, 0.25 * duration) and rel(last) <= -2.0:
            last["label"], last["label_confidence"] = "Outro", 0.7 if rel(last) <= -4 else 0.55
            last["evidence"].append(f"Closes the track {abs(rel(last)):.1f} LU below the track median")
        if ranked:
            top_cluster, members = ranked[0]
            top_rel = float(np.mean([rel(x) for x in members]))
            others = [kv for kv in ranked[1:]]
            if electronic_dance:
                for s_idx, s in enumerate(sections):
                    if s["cluster"] == top_cluster and s["label"] is None and s_idx > 0:
                        jump = rel(s) - rel(sections[s_idx - 1])
                        if jump >= 3.0 and top_rel >= 1.0:
                            s["label"], s["label_confidence"] = "Drop", min(0.85, 0.5 + jump / 20)
                            s["evidence"].append(f"Recurring highest-energy material entered with a +{jump:.1f} LU jump in an electronic, danceable track")
            elif song_like and top_rel >= 0.5:
                for s in sections:
                    if s["cluster"] == top_cluster and s["label"] is None:
                        s["label"], s["label_confidence"] = "Chorus", min(0.8, 0.45 + 0.05 * len(members) + top_rel / 20)
                        s["evidence"].append(f"Loudest recurring section ({len(members)} occurrences, {top_rel:+.1f} LU vs median) in a vocal track")
                if others:
                    verse_cluster, verse_members = others[0]
                    for s in sections:
                        if s["cluster"] == verse_cluster and s["label"] is None and rel(s) < top_rel:
                            s["label"], s["label_confidence"] = "Verse", 0.5
                            s["evidence"].append(f"Recurring section ({len(verse_members)} occurrences) quieter than the chorus material")
                # Bridge: a one-off section in the second half, before the last chorus.
                chorus_starts = [s["start"] for s in sections if s["label"] == "Chorus"]
                if chorus_starts:
                    last_chorus = max(chorus_starts)
                    for s in sections:
                        if s["label"] is None and s["repeats"] == 1 and s["start"] > 0.45 * duration and s["end"] <= last_chorus + 1:
                            s["label"], s["label_confidence"] = "Bridge", 0.45
                            s["evidence"].append("Unique material in the second half that leads back into the chorus")
                            break
        # Breakdown: a markedly quieter, less percussive passage in the middle followed by a lift.
        for i in range(1, n - 1):
            s = sections[i]
            if s["label"] is None and rel(s) <= -4.0 and rel(sections[i + 1]) - rel(s) >= 3.0:
                s["label"], s["label_confidence"] = "Breakdown", 0.55
                s["evidence"].append(f"Mid-track drop to {rel(s):+.1f} LU, followed by a {rel(sections[i + 1]) - rel(s):.1f} LU lift")
    for s in sections:
        neutral = f"Section {s['cluster']}{s['occurrence'] if s['repeats'] > 1 else ''}"
        s["name"] = s["label"] or neutral
        s["neutral_name"] = neutral
        for k in ("energy", "valence", "intensity", "danceability", "vocal_presence"):
            if s[k] is not None:
                s[k] = round(s[k], 1) if k != "vocal_presence" else round(s[k], 3)
    return sections


def detect_events(ff: F.FrameFeatures, tonal: F.TonalFeatures, loud: dict, lo: LearnedOutputs, timeline: dict,
                  duration: float) -> list[dict]:
    events: list[dict] = []
    # --- loudness surges / drops from the 10 Hz short-term loudness ---
    curve = loud.get("short_term_curve") or {}
    vals = np.asarray(curve.get("values") or [], dtype=float)
    if vals.size > 60:
        hop = curve.get("hop_s", 0.1)
        t = np.arange(vals.size) * hop + curve.get("window_s", 3.0) / 2
        sm = np.convolve(vals, np.ones(10) / 10, mode="same")
        lag = int(3.0 / hop)
        delta = np.full_like(sm, 0.0)
        delta[lag:] = sm[lag:] - sm[:-lag]
        for sign, kind, label in ((1, "energy_surge", "Energy surge"), (-1, "dynamic_drop", "Dynamic drop")):
            peaks, props = sps.find_peaks(sign * delta, height=6.0, distance=int(8.0 / hop))
            for p in peaks:
                events.append({"time": round(float(t[p] - 1.5), 2), "type": kind, "label": label,
                               "magnitude": round(float(delta[p]), 1),
                               "description": f"{label}: loudness {'rises' if sign > 0 else 'falls'} {abs(delta[p]):.1f} LU within 3 s"})
    # --- rhythmic entrances from the percussive onset envelope ---
    perc = np.convolve(ff.onset_perc, np.ones(int(F.FPS)) / int(F.FPS), mode="same")
    if perc.size > F.FPS * 10 and perc.max() > 0:
        p = perc / perc.max()
        low, high = 0.3, 0.55
        quiet_run = 0
        i = 0
        while i < p.size:
            if p[i] < low:
                quiet_run += 1
            else:
                if quiet_run >= int(4 * F.FPS):
                    j = i
                    while j < min(p.size, i + int(3 * F.FPS)) and p[j] < high:
                        j += 1
                    if j < p.size and p[j] >= high:
                        events.append({"time": round(i / F.FPS, 2), "type": "rhythmic_entrance", "label": "Rhythmic entrance",
                                       "magnitude": round(float(p[j] - p[max(0, i - 1)]), 2),
                                       "description": "Percussive activity enters after at least 4 s of near-silence in the rhythm section"})
                quiet_run = 0
            i += 1
    # --- harmonic shifts from chroma novelty ---
    fpb = max(1, int(round(BLOCK_S * F.FPS)))
    chroma_blocks = _blocks(tonal.chroma, fpb)
    if chroma_blocks.shape[1] > 64:
        nov, _ = foote_novelty(_zscore(chroma_blocks), 12)
        peaks, props = sps.find_peaks(nov, distance=int(12 / BLOCK_S), prominence=0.25)
        for p in peaks[np.argsort(-props["prominences"])[:5]]:
            events.append({"time": round(float(p * BLOCK_S), 2), "type": "harmonic_shift", "label": "Harmonic shift",
                           "magnitude": round(float(nov[p]), 2),
                           "description": "The pitch-class content changes markedly (chroma novelty peak)"})
    # --- key changes from longer windows ---
    win_f, hop_f = int(20 * F.FPS), int(5 * F.FPS)
    keys = []
    for f0 in range(0, max(1, tonal.chroma.shape[1] - win_f), hop_f):
        k = F.estimate_key(tonal.chroma[:, f0:f0 + win_f].mean(axis=1))
        keys.append((f0 / F.FPS + 10, k["key"], k["correlation"] or 0))
    for (t_prev, k_prev, _), (t_cur, k_cur, c_cur), nxt in zip(keys, keys[1:], keys[2:] + [None]):
        if k_cur != k_prev and c_cur > 0.6 and nxt is not None and nxt[1] == k_cur:
            events.append({"time": round(t_cur - 5, 2), "type": "key_change", "label": f"Key change → {k_cur}",
                           "magnitude": round(c_cur, 2),
                           "description": f"Sustained tonal centre moves from {k_prev} to {k_cur} (window correlation {c_cur:.2f})"})
    # --- instrumentation / timbre changes from embedding novelty ---
    nov = embedding_novelty(lo)
    if nov is not None:
        times, values = nov
        if values.size > 5:
            thr = values.mean() + 1.5 * values.std()
            peaks, _ = sps.find_peaks(values, height=thr, distance=10)
            for p in peaks[:6]:
                desc = "The timbre/instrumentation changes (EffNet embedding novelty peak)"
                if lo.instr is not None:
                    t_ = times[p]
                    before = lo.instr[(lo.effnet_times >= t_ - 6) & (lo.effnet_times < t_)].mean(axis=0)
                    after = lo.instr[(lo.effnet_times >= t_) & (lo.effnet_times < t_ + 6)].mean(axis=0)
                    diff = after - before
                    gained = [lo.instr_labels[i] for i in np.argsort(-diff)[:2] if diff[i] > 0.08]
                    lost = [lo.instr_labels[i] for i in np.argsort(diff)[:2] if diff[i] < -0.08]
                    if gained or lost:
                        desc = "Instrumentation changes: " + "; ".join(
                            ([f"more {', '.join(gained)}"] if gained else []) + ([f"less {', '.join(lost)}"] if lost else []))
                events.append({"time": round(float(times[p]), 2), "type": "instrumentation_change",
                               "label": "Instrumentation change", "magnitude": round(float(values[p]), 3), "description": desc})
    # --- vocal entrances ---
    vp = timeline["curves"].get("vocal_presence") or []
    times = timeline["times"]
    for i in range(2, len(vp)):
        if None in (vp[i], vp[i - 1], vp[i - 2]):
            continue
        if vp[i - 2] < 0.3 and vp[i - 1] < 0.35 and vp[i] > 0.6:
            events.append({"time": round(times[i] - timeline["window_s"] / 2, 2), "type": "vocal_entrance", "label": "Vocals enter",
                           "magnitude": round(vp[i], 2), "description": "The voice classifier switches from instrumental to vocal"})
    # --- emotional peaks ---
    inten = np.asarray(timeline["curves"]["emotional_intensity"], dtype=float)
    if inten.size >= 5:
        top = int(np.argmax(inten))
        events.append({"time": times[top], "type": "emotional_peak", "label": "Emotional peak",
                       "magnitude": round(float(inten[top]), 1),
                       "description": f"Highest windowed emotional intensity ({inten[top]:.0f}/100)"})
    events.sort(key=lambda e: e["time"])
    # Merge near-duplicates of the same type.
    merged: list[dict] = []
    for e in events:
        if merged and merged[-1]["type"] == e["type"] and e["time"] - merged[-1]["time"] < 6:
            if abs(e["magnitude"]) > abs(merged[-1]["magnitude"]):
                merged[-1] = e
            continue
        merged.append(e)
    return [e for e in merged if 0 <= e["time"] <= duration]
