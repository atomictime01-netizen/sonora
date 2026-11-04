"""Layer 1 — signal-level measurements (DSP).

Everything in this module is a *measurement* of the signal (or a direct, documented
transformation of one). Perceptual interpretations live in ``scores.py`` and ``moods.py``.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import librosa
import numpy as np
from scipy import signal as sps

SR = 22050
N_FFT = 2048
HOP = 512
FPS = SR / HOP
N_MELS = 128

BANDS = [
    ("sub_bass", 20, 60),
    ("bass", 60, 250),
    ("low_mid", 250, 500),
    ("mid", 500, 2000),
    ("high_mid", 2000, 4000),
    ("presence", 4000, 6000),
    ("brilliance", 6000, 11025),
]

PITCH_CLASSES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]

# Key profiles (index 0 = tonic). Pearson correlation with each is averaged.
KEY_PROFILES = {
    "krumhansl_kessler": (
        [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
        [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
    ),
    "temperley": (
        [5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0],
        [5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0],
    ),
    "albrecht_shanahan": (
        [0.238, 0.006, 0.111, 0.006, 0.137, 0.094, 0.016, 0.214, 0.009, 0.080, 0.008, 0.081],
        [0.220, 0.006, 0.104, 0.123, 0.019, 0.103, 0.012, 0.214, 0.062, 0.022, 0.061, 0.052],
    ),
}

EPS = 1e-10


def _f(x: float | np.floating | None, nd: int = 4) -> float | None:
    if x is None:
        return None
    x = float(x)
    if not math.isfinite(x):
        return None
    return round(x, nd)


def summary(values: np.ndarray, nd: int = 4) -> dict:
    v = np.asarray(values, dtype=np.float64)
    v = v[np.isfinite(v)]
    if v.size == 0:
        return {"mean": None, "std": None, "p10": None, "median": None, "p90": None}
    return {
        "mean": _f(v.mean(), nd),
        "std": _f(v.std(), nd),
        "p10": _f(np.percentile(v, 10), nd),
        "median": _f(np.median(v), nd),
        "p90": _f(np.percentile(v, 90), nd),
    }


# ---------------------------------------------------------------------------
# Spectral / energy features
# ---------------------------------------------------------------------------

@dataclass
class FrameFeatures:
    n_frames: int
    rms: np.ndarray
    centroid: np.ndarray
    bandwidth: np.ndarray
    rolloff: np.ndarray
    flatness: np.ndarray
    zcr: np.ndarray
    contrast: np.ndarray        # (7, T)
    mfcc: np.ndarray            # (13, T)
    onset_env: np.ndarray       # full-band spectral flux on log-mel
    onset_perc: np.ndarray      # percussive-component flux
    onset_low: np.ndarray       # < ~200 Hz flux (kick / bass attacks)
    harmonic_ratio: np.ndarray  # per frame H / (H + P)
    band_energy: np.ndarray     # (7, T) power per band
    mel_db: np.ndarray          # (128, T) dB re 1.0, for visuals and embeddings of structure
    stft_db: np.ndarray | None  # (1025, T) dB, only kept for the visual spectrogram
    harmonicity: float
    extra: dict = field(default_factory=dict)


def frame_features(y: np.ndarray, keep_stft: bool = True, progress=None) -> FrameFeatures:
    S = np.abs(librosa.stft(y, n_fft=N_FFT, hop_length=HOP)).astype(np.float32)
    if progress:
        progress(0.25)
    centroid = librosa.feature.spectral_centroid(S=S, sr=SR)[0]
    bandwidth = librosa.feature.spectral_bandwidth(S=S, sr=SR)[0]
    rolloff = librosa.feature.spectral_rolloff(S=S, sr=SR, roll_percent=0.85)[0]
    flatness = librosa.feature.spectral_flatness(S=S)[0]
    contrast = librosa.feature.spectral_contrast(S=S, sr=SR)
    rms = librosa.feature.rms(S=S, frame_length=N_FFT)[0]
    zcr = librosa.feature.zero_crossing_rate(y, frame_length=N_FFT, hop_length=HOP)[0]
    stft_db = librosa.amplitude_to_db(S, ref=1.0, top_db=None).astype(np.float32) if keep_stft else None
    if progress:
        progress(0.5)

    power = S ** 2
    del S
    freqs = librosa.fft_frequencies(sr=SR, n_fft=N_FFT)
    band_energy = np.stack(
        [power[(freqs >= lo) & (freqs < hi)].sum(axis=0) for _, lo, hi in BANDS]
    ).astype(np.float32)

    mel_fb = librosa.filters.mel(sr=SR, n_fft=N_FFT, n_mels=N_MELS, fmin=20.0, fmax=SR / 2)
    mel = (mel_fb @ power).astype(np.float32)
    del power
    mel_db = librosa.power_to_db(mel, ref=1.0, top_db=None).astype(np.float32)
    mfcc = librosa.feature.mfcc(S=mel_db, n_mfcc=13)
    if progress:
        progress(0.7)

    # Harmonic-percussive separation on the mel spectrogram (median filtering; Fitzgerald 2010).
    H, P = librosa.decompose.hpss(mel, kernel_size=(31, 17))
    h_sum, p_sum = H.sum(axis=0), P.sum(axis=0)
    harmonic_ratio = h_sum / (h_sum + p_sum + EPS)
    harmonicity = float(H.sum() / (H.sum() + P.sum() + EPS))

    onset_env = librosa.onset.onset_strength(S=mel_db, sr=SR)
    onset_perc = librosa.onset.onset_strength(S=librosa.power_to_db(P, ref=1.0, top_db=None), sr=SR)
    mel_freqs = librosa.mel_frequencies(n_mels=N_MELS, fmin=20.0, fmax=SR / 2)
    low = mel_freqs < 200
    onset_low = librosa.onset.onset_strength(S=mel_db[low], sr=SR)
    if progress:
        progress(1.0)

    n = min(len(rms), mel_db.shape[1], len(onset_env))
    return FrameFeatures(
        n_frames=n,
        rms=rms[:n], centroid=centroid[:n], bandwidth=bandwidth[:n], rolloff=rolloff[:n],
        flatness=flatness[:n], zcr=zcr[:n], contrast=contrast[:, :n], mfcc=mfcc[:, :n],
        onset_env=onset_env[:n], onset_perc=onset_perc[:n], onset_low=onset_low[:n],
        harmonic_ratio=harmonic_ratio[:n], band_energy=band_energy[:, :n],
        mel_db=mel_db[:, :n], stft_db=stft_db[:, :n] if stft_db is not None else None,
        harmonicity=harmonicity,
    )


def spectral_summary(ff: FrameFeatures) -> dict:
    total_band = ff.band_energy.sum()
    band_share = {name: _f(ff.band_energy[i].sum() / (total_band + EPS)) for i, (name, _, _) in enumerate(BANDS)}
    rms_db = 20 * np.log10(ff.rms + EPS)
    active = rms_db > (rms_db.max() - 50)  # ignore digital silence for timbre stats
    sel = active if active.any() else np.ones_like(active)
    # Spectral tilt: slope of the long-term average spectrum in dB per octave (100 Hz - 10 kHz).
    centres = np.array([math.sqrt(max(lo, 20) * hi) for _, lo, hi in BANDS])
    widths = np.array([hi - max(lo, 20) for _, lo, hi in BANDS])
    density_db = 10 * np.log10(ff.band_energy.mean(axis=1) / widths + EPS)
    use = (centres > 100) & (centres < 10000)
    tilt = float(np.polyfit(np.log2(centres[use]), density_db[use], 1)[0]) if use.sum() >= 3 else None
    return {
        "spectral_centroid_hz": summary(ff.centroid[sel], 1),
        "spectral_bandwidth_hz": summary(ff.bandwidth[sel], 1),
        "spectral_rolloff_hz": summary(ff.rolloff[sel], 1),
        "spectral_flatness": summary(ff.flatness[sel], 5),
        "zero_crossing_rate": summary(ff.zcr[sel], 5),
        "spectral_contrast_db": [_f(v, 2) for v in ff.contrast[:, sel].mean(axis=1)],
        "mfcc_mean": [_f(v, 3) for v in ff.mfcc[:, sel].mean(axis=1)],
        "mfcc_std": [_f(v, 3) for v in ff.mfcc[:, sel].std(axis=1)],
        "rms": summary(ff.rms[sel], 5),
        "rms_dbfs": summary(rms_db[sel], 2),
        "band_energy_share": band_share,
        "spectral_tilt_db_per_octave": _f(tilt, 2),
        "harmonicity": _f(ff.harmonicity),
        "percussive_ratio": _f(1 - ff.harmonicity),
        "onset_strength": summary(ff.onset_env, 4),
    }


# ---------------------------------------------------------------------------
# Rhythm
# ---------------------------------------------------------------------------

def _sample_env(env: np.ndarray, positions: np.ndarray) -> np.ndarray:
    idx = np.clip(np.round(positions).astype(int), 0, len(env) - 1)
    stacked = [env[np.clip(idx + d, 0, len(env) - 1)] for d in (-1, 0, 1)]
    return np.maximum.reduce(stacked)


def _autocorr_tempo(env: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    x = env - env.mean()
    max_lag = int(FPS * 2.2)
    ac = librosa.autocorrelate(x, max_size=max_lag + 1)
    ac = ac / (ac[0] + EPS)
    return ac, np.arange(len(ac))


def rhythm_analysis(ff: FrameFeatures, duration: float) -> dict:
    env = ff.onset_env
    tempo, beats = librosa.beat.beat_track(onset_envelope=env, sr=SR, hop_length=HOP, trim=False)
    bpm = float(np.atleast_1d(tempo)[0]) if np.size(tempo) else 0.0
    beats = np.asarray(beats, dtype=int)
    beat_times = librosa.frames_to_time(beats, sr=SR, hop_length=HOP)

    # Periodicity of the onset envelope ("pulse clarity", Lartillot et al. 2008).
    ac, lags = _autocorr_tempo(env)
    lo_lag, hi_lag = int(FPS * 60 / 220), int(FPS * 60 / 40)
    peaks, _ = sps.find_peaks(ac)
    peaks = peaks[(peaks >= lo_lag) & (peaks <= hi_lag)]
    pulse_clarity = float(np.clip(ac[peaks].max(), 0, 1)) if peaks.size else 0.0

    def ac_at_bpm(b: float) -> float:
        if b <= 0:
            return 0.0
        lag = FPS * 60.0 / b
        i = int(round(lag))
        if i <= 0 or i >= len(ac):
            return 0.0
        return float(ac[max(1, i - 1): i + 2].max())

    strength_main = ac_at_bpm(bpm)
    candidates = []
    for ratio, label in ((0.5, "half-time"), (2.0, "double-time"), (2 / 3, "3:2"), (1.5, "2:3")):
        alt = bpm * ratio
        if 40 <= alt <= 240:
            candidates.append({"bpm": _f(alt, 1), "relation": label, "periodicity": _f(ac_at_bpm(alt), 3)})
    candidates.sort(key=lambda c: -(c["periodicity"] or 0))
    best_alt = candidates[0]["periodicity"] if candidates else 0.0
    separation = (strength_main - (best_alt or 0)) / (abs(strength_main) + EPS) if strength_main > 0 else 0.0
    tempo_confidence = float(np.clip(0.6 * min(1.0, pulse_clarity / 0.5) + 0.4 * np.clip(0.5 + separation, 0, 1), 0, 1))

    out: dict = {
        "bpm": _f(bpm, 2),
        "tempo_confidence": _f(tempo_confidence, 3),
        "tempo_alternatives": candidates[:2],
        "pulse_clarity": _f(pulse_clarity, 3),
        "beat_count": int(len(beats)),
        "beat_times": [round(float(t), 3) for t in beat_times],
    }

    onsets = librosa.onset.onset_detect(onset_envelope=env, sr=SR, hop_length=HOP, units="time")
    out["onset_rate_per_s"] = _f(len(onsets) / max(duration, 1e-3), 3)

    if len(beats) >= 8:
        ibi = np.diff(beat_times)
        ibi_cv = float(ibi.std() / (ibi.mean() + EPS))
        beat_strength = float(env[beats].mean() / (env.mean() + EPS))
        # Local tempo from the tempogram, folded into the main tempo's octave, measures rubato.
        local = librosa.feature.tempo(onset_envelope=env, sr=SR, hop_length=HOP, aggregate=None)
        local = local[np.isfinite(local) & (local > 0)]
        if local.size and bpm > 0:
            folded = local.copy()
            for _ in range(3):
                folded = np.where(folded > bpm * 1.41, folded / 2, folded)
                folded = np.where(folded < bpm / 1.41, folded * 2, folded)
            tempo_variability = float(folded.std() / (folded.mean() + EPS))
        else:
            tempo_variability = None

        # 16-step grid (4 sub-divisions per beat) sampled from the onset envelopes.
        steps = (beats[:-1, None] + (np.diff(beats)[:, None] * np.arange(4)[None, :] / 4.0)).reshape(-1)
        grid_all = _sample_env(env, steps).reshape(-1, 4)
        on, e_, and_, a_ = (grid_all[:, k].mean() for k in range(4))
        syncopation = float(np.clip(((e_ + a_) / 2 + 0.5 * and_) / (1.5 * on + EPS), 0, 1.5))

        # Downbeat phase: the beat phase whose low-frequency attacks are strongest.
        low_at_beats = _sample_env(ff.onset_low, beats.astype(float))
        phase = int(np.argmax([low_at_beats[p::4].mean() if low_at_beats[p::4].size else 0 for p in range(4)]))
        perc_grid = _sample_env(ff.onset_perc, steps).reshape(-1, 4)
        bar_rows = []
        for start in range(phase, perc_grid.shape[0] - 3, 4):
            bar_rows.append(perc_grid[start:start + 4].reshape(-1))
        groove_consistency = None
        bar_repetition = None
        pattern_entropy = None
        mean_pattern = None
        if len(bar_rows) >= 4:
            bars = np.array(bar_rows)
            norms = np.linalg.norm(bars, axis=1, keepdims=True) + EPS
            unit = bars / norms
            median_pattern = np.median(bars, axis=0)
            median_unit = median_pattern / (np.linalg.norm(median_pattern) + EPS)
            sims = unit @ median_unit
            groove_consistency = float(np.clip(sims.mean(), 0, 1))
            bar_repetition = float((sims > 0.9).mean())
            p = median_pattern / (median_pattern.sum() + EPS)
            pattern_entropy = float(-(p * np.log(p + EPS)).sum() / math.log(16))
            mean_pattern = [round(float(v), 4) for v in (median_pattern / (median_pattern.max() + EPS))]

        sync_norm = min(1.0, syncopation)
        complexity_parts = [0.4 * sync_norm]
        if pattern_entropy is not None:
            complexity_parts.append(0.3 * pattern_entropy)
        if groove_consistency is not None:
            complexity_parts.append(0.3 * (1 - groove_consistency))
        weights = 0.4 + (0.3 if pattern_entropy is not None else 0) + (0.3 if groove_consistency is not None else 0)
        out.update({
            "ibi_cv": _f(ibi_cv, 4),
            "beat_regularity": _f(float(np.clip(1 - ibi_cv / 0.12, 0, 1)), 3),
            "beat_strength": _f(beat_strength, 3),
            "tempo_variability": _f(tempo_variability, 4),
            "syncopation": _f(syncopation, 3),
            "groove_consistency": _f(groove_consistency, 3),
            "bar_repetition": _f(bar_repetition, 3),
            "pattern_entropy": _f(pattern_entropy, 3),
            "groove_pattern_16": mean_pattern,
            "downbeat_phase": phase,
            "rhythmic_complexity": _f(sum(complexity_parts) / weights, 3),
        })
    else:
        out.update({
            "ibi_cv": None, "beat_regularity": None, "beat_strength": None, "tempo_variability": None,
            "syncopation": None, "groove_consistency": None, "bar_repetition": None,
            "pattern_entropy": None, "groove_pattern_16": None, "downbeat_phase": None,
            "rhythmic_complexity": None,
        })
    return out


# ---------------------------------------------------------------------------
# Tonal
# ---------------------------------------------------------------------------

def _profiles_matrix() -> tuple[np.ndarray, list[tuple[int, str]]]:
    """(n_profiles, 24, 12) rotated templates and the (tonic, mode) list in the same order."""
    keys = [(t, "major") for t in range(12)] + [(t, "minor") for t in range(12)]
    mats = []
    for major, minor in KEY_PROFILES.values():
        rows = []
        for tonic, mode in keys:
            base = np.array(major if mode == "major" else minor, dtype=np.float64)
            rows.append(np.roll(base, tonic))
        mats.append(np.array(rows))
    return np.array(mats), keys


_PROFILES, _KEYS = _profiles_matrix()


def key_correlations(chroma_profile: np.ndarray) -> np.ndarray:
    """Mean Pearson correlation of a 12-d chroma profile with each of the 24 keys."""
    x = chroma_profile - chroma_profile.mean()
    xn = np.linalg.norm(x) + EPS
    t = _PROFILES - _PROFILES.mean(axis=2, keepdims=True)
    tn = np.linalg.norm(t, axis=2) + EPS
    corr = (t @ x) / (tn * xn)  # (profiles, 24)
    return corr.mean(axis=0)


def key_name(index: int) -> str:
    tonic, mode = _KEYS[index]
    return f"{PITCH_CLASSES[tonic]} {mode}"


def estimate_key(chroma_profile: np.ndarray) -> dict:
    corr = key_correlations(chroma_profile)
    order = np.argsort(-corr)
    best, second = int(order[0]), int(order[1])
    r1, r2 = float(corr[best]), float(corr[second])
    tonic, mode = _KEYS[best]
    best_major = float(corr[:12].max())
    best_minor = float(corr[12:].max())
    relative_idx = ((tonic + 9) % 12) + 12 if mode == "major" else ((tonic + 3) % 12)
    confidence = float(np.clip(0.5 * np.clip(r1 / 0.85, 0, 1) + 0.5 * np.clip((r1 - r2) / 0.12, 0, 1), 0, 1))
    mode_diff = best_major - best_minor
    return {
        "key": key_name(best),
        "tonic": PITCH_CLASSES[tonic],
        "mode": mode,
        "correlation": _f(r1, 4),
        "confidence": _f(confidence, 3),
        "runner_up": {"key": key_name(second), "correlation": _f(r2, 4)},
        "relative_key": key_name(relative_idx),
        "relative_key_correlation": _f(float(corr[relative_idx]), 4),
        "mode_tendency": _f(mode_diff, 4),  # >0 major-leaning, <0 minor-leaning
        "mode_tendency_label": (
            "ambiguous" if abs(mode_diff) < 0.05 else ("major-leaning" if mode_diff > 0 else "minor-leaning")
        ),
        "all_correlations": {key_name(i): _f(float(corr[i]), 4) for i in range(24)},
        "_index": best,
    }


@dataclass
class TonalFeatures:
    chroma: np.ndarray          # (12, T) frame chroma, inf-normalised
    cqt_db: np.ndarray | None   # (84, T') semitone CQT in dB for visuals
    summary: dict


def tonal_analysis(y: np.ndarray, ff: FrameFeatures, beats_frames: np.ndarray, use_cqt: bool = True,
                   progress=None) -> TonalFeatures:
    cqt_db = None
    if use_cqt:
        C = np.abs(librosa.cqt(y, sr=SR, hop_length=HOP, fmin=librosa.note_to_hz("C1"),
                               n_bins=84 * 3, bins_per_octave=36)).astype(np.float32)
        if progress:
            progress(0.6)
        chroma = librosa.feature.chroma_cqt(C=C, sr=SR, hop_length=HOP, bins_per_octave=36, n_chroma=12)
        # Semitone-resolution CQT for display: max over each group of three 1/3-semitone bins.
        semis = C[: (C.shape[0] // 3) * 3].reshape(-1, 3, C.shape[1]).max(axis=1)
        cqt_db = librosa.amplitude_to_db(semis, ref=1.0, top_db=None).astype(np.float32)
        del C
    else:
        S = np.abs(librosa.stft(y, n_fft=4096, hop_length=HOP)) ** 2
        chroma = librosa.feature.chroma_stft(S=S, sr=SR, n_fft=4096, hop_length=HOP)
        del S
    n = min(chroma.shape[1], ff.n_frames)
    chroma = chroma[:, :n]
    if cqt_db is not None:
        cqt_db = cqt_db[:, :n]

    weights = ff.rms[:n] / (ff.rms[:n].max() + EPS)
    weights = np.where(weights > 0.05, weights, 0.0)
    if weights.sum() < EPS:
        weights = np.ones(n)
    profile = (chroma * weights).sum(axis=1) / (weights.sum() + EPS)
    key = estimate_key(profile)

    # Harmonic complexity descriptors.
    pc = chroma / (chroma.sum(axis=0, keepdims=True) + EPS)
    frame_entropy = -(pc * np.log(pc + EPS)).sum(axis=0) / math.log(12)
    chroma_entropy = float((frame_entropy * weights).sum() / (weights.sum() + EPS))
    active_pcs = float(((chroma > 0.5).sum(axis=0) * (weights > 0)).sum() / max(1, (weights > 0).sum()))

    harmonic_change_rate = None
    harmonic_flux = None
    if beats_frames is not None and len(beats_frames) >= 8:
        sync = librosa.util.sync(chroma, beats_frames[beats_frames < n], aggregate=np.median)
        unit = sync / (np.linalg.norm(sync, axis=0, keepdims=True) + EPS)
        dist = 1 - (unit[:, 1:] * unit[:, :-1]).sum(axis=0)
        changes = int((dist > 0.25).sum())
        beat_span = (beats_frames[-1] - beats_frames[0]) / FPS
        harmonic_change_rate = changes / max(beat_span / 60.0, 1e-3)
        harmonic_flux = float(dist.mean())

    # Tonal tension per frame: distance of a 2 s smoothed chroma from the global key template.
    tonic_idx = key["_index"]
    template = _PROFILES[:, tonic_idx, :].mean(axis=0)
    template = (template - template.mean()) / (np.linalg.norm(template - template.mean()) + EPS)
    smooth = sps.fftconvolve(chroma, np.ones((1, int(FPS * 2))) / int(FPS * 2), mode="same")
    sc = smooth - smooth.mean(axis=0, keepdims=True)
    sc = sc / (np.linalg.norm(sc, axis=0, keepdims=True) + EPS)
    key_fit = template @ sc  # (T,) correlation with the home key
    tension_curve = np.clip(0.5 * (1 - key_fit) + 0.5 * frame_entropy, 0, 1)
    tonal_tension = float((tension_curve * weights).sum() / (weights.sum() + EPS))

    tonnetz = librosa.feature.tonnetz(chroma=chroma)
    tonnetz_motion = float(np.abs(np.diff(sps.fftconvolve(tonnetz, np.ones((1, int(FPS))) / int(FPS), mode="same"), axis=1)).sum(axis=0).mean() * FPS)

    summary_ = {
        **{k: v for k, v in key.items() if not k.startswith("_")},
        "chroma_profile": {PITCH_CLASSES[i]: _f(float(profile[i]), 4) for i in range(12)},
        "dominant_pitch_classes": [PITCH_CLASSES[i] for i in np.argsort(-profile)[:3]],
        "chroma_entropy": _f(chroma_entropy, 4),
        "active_pitch_classes": _f(active_pcs, 2),
        "harmonic_change_rate_per_min": _f(harmonic_change_rate, 2),
        "harmonic_flux": _f(harmonic_flux, 4),
        "tonal_tension": _f(tonal_tension, 4),
        "key_clarity": key["correlation"],
        "tonnetz_motion": _f(tonnetz_motion, 4),
        "method": "chroma_cqt" if use_cqt else "chroma_stft",
    }
    return TonalFeatures(chroma=chroma, cqt_db=cqt_db, summary={**summary_, "_tension_curve": tension_curve,
                                                                  "_key_fit": key_fit, "_entropy_curve": frame_entropy})
