"""Layer 4 — temporal understanding: the emotional timeline.

The recording is analysed in overlapping windows (Deep: 6 s windows every 3 s; Quick:
10 s every 5 s). For each window SONORA gathers window-level signal measurements and the
model outputs of the patches inside it, then applies exactly the same scoring functions
used for the whole track, so a window's Energy is comparable with the track's Energy.
"""

from __future__ import annotations

import numpy as np

from . import features as F
from .learned import LearnedOutputs, aggregate
from .moods import dims01_from_scores, score_moods, valence_mixed
from .scores import DIMENSIONS, dsp_indicators, score_all
from .taxonomy import MOOD_BY_ID


def make_windows(duration: float, win: float, hop: float) -> list[tuple[float, float]]:
    if duration <= win:
        return [(0.0, duration)]
    starts = np.arange(0.0, max(duration - win, 0) + 1e-6, hop)
    wins = [(float(s), float(min(s + win, duration))) for s in starts]
    if duration - wins[-1][1] > hop * 0.5:
        wins.append((duration - win, duration))
    return wins


def short_term_at(loud: dict, t0: float, t1: float) -> float | None:
    curve = loud.get("short_term_curve") or {}
    vals = np.asarray(curve.get("values") or [], dtype=float)
    if vals.size == 0:
        return None
    hop = curve.get("hop_s", 0.1)
    centres = np.arange(vals.size) * hop + curve.get("window_s", 3.0) / 2
    sel = (centres >= t0) & (centres < t1)
    if not sel.any():
        sel = np.array([int(np.argmin(np.abs(centres - (t0 + t1) / 2)))])
        return float(vals[sel][0])
    # Average in the energy domain, as loudness meters do.
    return float(10 * np.log10(np.mean(10 ** (vals[sel] / 10))))


def window_measurements(ff: F.FrameFeatures, tonal: F.TonalFeatures, rhythm: dict, loud: dict,
                        onset_times: np.ndarray, t0: float, t1: float, track_st_median: float | None) -> dict:
    f0, f1 = int(t0 * F.FPS), max(int(t0 * F.FPS) + 2, int(t1 * F.FPS))
    f1 = min(f1, ff.n_frames)
    dur = max(t1 - t0, 1e-3)
    env = ff.onset_env[f0:f1]
    pulse = None
    if env.size > int(F.FPS * 2):
        x = env - env.mean()
        ac = np.correlate(x, x, mode="full")[x.size - 1:]
        ac = ac / (ac[0] + 1e-9)
        lo, hi = int(F.FPS * 60 / 220), min(int(F.FPS * 60 / 40), ac.size - 1)
        pulse = float(np.clip(ac[lo:hi].max(), 0, 1)) if hi > lo else None
    beat_times = np.asarray(rhythm.get("beat_times") or [])
    wb = beat_times[(beat_times >= t0) & (beat_times < t1)]
    regularity = None
    beat_strength = None
    if wb.size >= 4:
        ibi = np.diff(wb)
        regularity = float(np.clip(1 - (ibi.std() / (ibi.mean() + 1e-9)) / 0.12, 0, 1))
        bf = np.clip((wb * F.FPS).astype(int), 0, ff.n_frames - 1)
        beat_strength = float(ff.onset_env[bf].mean() / (ff.onset_env[f0:f1].mean() + 1e-9))
    chroma_profile = tonal.chroma[:, f0:f1].mean(axis=1) if f1 > f0 else None
    mode_tendency = None
    local_key = None
    if chroma_profile is not None and np.isfinite(chroma_profile).all() and chroma_profile.sum() > 0:
        k = F.estimate_key(chroma_profile)
        mode_tendency, local_key = k["mode_tendency"], k["key"]
    band = ff.band_energy[:, f0:f1].sum(axis=1)
    st = short_term_at(loud, t0, t1)
    return {
        "loudness_lufs": st,
        "local_loudness_rel_lu": None if st is None or track_st_median is None else st - track_st_median,
        "onset_rate": float(((onset_times >= t0) & (onset_times < t1)).sum() / dur),
        "centroid_hz": float(np.median(ff.centroid[f0:f1])),
        "percussive_ratio": float(1 - ff.harmonic_ratio[f0:f1].mean()),
        "bpm": rhythm.get("bpm"),
        "pulse_clarity": pulse,
        "beat_regularity": regularity,
        "beat_strength": beat_strength,
        "mode_tendency": mode_tendency,
        "mode_label": None if mode_tendency is None else ("major-leaning" if mode_tendency > 0.05 else "minor-leaning" if mode_tendency < -0.05 else "ambiguous"),
        "local_key": local_key,
        "tonal_tension": float(tonal.summary["_tension_curve"][f0:f1].mean()),
        "entropy": float(tonal.summary["_entropy_curve"][f0:f1].mean()),
        "sub_bass_share": float(band[0] / (band.sum() + 1e-12)),
    }


def _smooth(values: list[float]) -> list[float]:
    v = np.asarray(values, dtype=float)
    if v.size < 3:
        return [round(float(x), 1) for x in v]
    padded = np.concatenate([[v[0]], v, [v[-1]]])
    s = 0.25 * padded[:-2] + 0.5 * padded[1:-1] + 0.25 * padded[2:]
    return [round(float(x), 1) for x in s]


def build_timeline(ff: F.FrameFeatures, tonal: F.TonalFeatures, rhythm: dict, loud: dict, lo: LearnedOutputs,
                   duration: float, mode: str, reference: dict | None, ctx=None) -> dict:
    win, hop = (6.0, 3.0) if mode == "deep" else (10.0, 5.0)
    windows = make_windows(duration, win, hop)
    onset_times = np.asarray(F.librosa.onset.onset_detect(onset_envelope=ff.onset_env, sr=F.SR, hop_length=F.HOP, units="time"))
    st_vals = np.asarray((loud.get("short_term_curve") or {}).get("values") or [], dtype=float)
    st_vals = st_vals[st_vals > -70]
    track_st_median = float(np.median(st_vals)) if st_vals.size else None

    rows = []
    for i, (t0, t1) in enumerate(windows):
        raw = window_measurements(ff, tonal, rhythm, loud, onset_times, t0, t1, track_st_median)
        ev = aggregate(lo, t0, t1, reference)
        raw["valence_mixed"] = valence_mixed(ev["heads"])
        ev["dsp"] = dsp_indicators(raw)
        ev["raw"] = raw
        dims = score_all(ev, window=True)
        moods = score_moods(ev, dims01_from_scores(dims), window=True)
        moods.sort(key=lambda m: -m["score"])
        rows.append({
            "start": round(t0, 2), "end": round(t1, 2), "time": round((t0 + t1) / 2, 2),
            "dims": {k: v["value"] for k, v in dims.items()},
            "moods": [{"id": m["id"], "name": MOOD_BY_ID[m["id"]]["name"], "score": m["score"]} for m in moods[:4]],
            "all_moods": moods,
            "features": {
                "loudness_lufs": None if raw["loudness_lufs"] is None else round(raw["loudness_lufs"], 1),
                "onset_rate": round(raw["onset_rate"], 2),
                "centroid_hz": round(raw["centroid_hz"], 0),
                "percussive_ratio": round(raw["percussive_ratio"], 3),
                "tension": round(raw["tonal_tension"], 3),
                "local_key": raw["local_key"],
                "mode": raw["mode_label"],
                "vocal_presence": None if ev.get("voice_fraction") is None else round(1 - ev["heads"].get("voice_instrumental", 1), 3),
                "arousal": None if not ev.get("va") else round(ev["va"]["arousal"], 2),
                "valence_raw": None if not ev.get("va") else round(ev["va"]["valence"], 2),
            },
        })
        if ctx is not None and i % 5 == 0:
            ctx.progress("timeline", (i + 1) / len(windows))

    curves = {dim: _smooth([r["dims"][dim] for r in rows]) for dim in DIMENSIONS}
    curves["loudness_lufs"] = [r["features"]["loudness_lufs"] for r in rows]
    curves["tension"] = [r["features"]["tension"] for r in rows]
    curves["vocal_presence"] = [r["features"]["vocal_presence"] for r in rows]
    curves["brightness_hz"] = [r["features"]["centroid_hz"] for r in rows]
    window_moods = [r.pop("all_moods") for r in rows]
    return {
        "window_s": win,
        "hop_s": hop,
        "times": [r["time"] for r in rows],
        "curves": curves,
        "windows": rows,
        "_window_moods": window_moods,
        "_window_ranges": [(r["start"], r["end"]) for r in rows],
        "track_short_term_median_lufs": None if track_st_median is None else round(track_st_median, 2),
    }
