"""Streaming loudness, peak and stereo analysis (ITU-R BS.1770-4 / EBU R128 / EBU Tech 3342).

The file is decoded in chunks at its native rate (capped at 48 kHz) so memory stays flat
even for long tracks. K-weighting uses the same biquad design as pyloudnorm; results were
cross-checked against pyloudnorm in ``tests/test_loudness.py``.
"""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from scipy import signal

from ..audio.io import stream_decode
from .context import AnalysisContext


def _biquad(kind: str, gain_db: float, q: float, fc: float, rate: float) -> tuple[np.ndarray, np.ndarray]:
    a_gain = 10 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * (fc / rate)
    alpha = math.sin(w0) / (2.0 * q)
    cos_w0 = math.cos(w0)
    if kind == "high_shelf":
        sq = 2 * math.sqrt(a_gain) * alpha
        b0 = a_gain * ((a_gain + 1) + (a_gain - 1) * cos_w0 + sq)
        b1 = -2 * a_gain * ((a_gain - 1) + (a_gain + 1) * cos_w0)
        b2 = a_gain * ((a_gain + 1) + (a_gain - 1) * cos_w0 - sq)
        a0 = (a_gain + 1) - (a_gain - 1) * cos_w0 + sq
        a1 = 2 * ((a_gain - 1) - (a_gain + 1) * cos_w0)
        a2 = (a_gain + 1) - (a_gain - 1) * cos_w0 - sq
    elif kind == "high_pass":
        b0 = (1 + cos_w0) / 2
        b1 = -(1 + cos_w0)
        b2 = (1 + cos_w0) / 2
        a0 = 1 + alpha
        a1 = -2 * cos_w0
        a2 = 1 - alpha
    else:
        raise ValueError(kind)
    b = np.array([b0, b1, b2]) / a0
    a = np.array([1.0, a1 / a0, a2 / a0])
    return b, a


def k_weighting(rate: float) -> list[tuple[np.ndarray, np.ndarray]]:
    return [
        _biquad("high_shelf", 3.999843853973347, 0.7071752369554193, 1681.974450955533, rate),
        _biquad("high_pass", 0.0, 0.5003270373253953, 38.13547087613982, rate),
    ]


def _gated_integrated(block_energy: np.ndarray) -> float:
    """BS.1770 gating on per-block channel-summed mean-square energy."""
    if block_energy.size == 0:
        return float("-inf")
    with np.errstate(divide="ignore"):
        lk = -0.691 + 10 * np.log10(block_energy)
    abs_gated = block_energy[lk >= -70.0]
    if abs_gated.size == 0:
        return float("-inf")
    rel_threshold = -0.691 + 10 * np.log10(abs_gated.mean()) - 10.0
    with np.errstate(divide="ignore"):
        lk_abs = -0.691 + 10 * np.log10(abs_gated)
    final = abs_gated[lk_abs >= rel_threshold]
    if final.size == 0:
        return float("-inf")
    return float(-0.691 + 10 * np.log10(final.mean()))


def _loudness_range(short_term_energy: np.ndarray) -> float:
    """EBU Tech 3342 loudness range from 3 s short-term blocks."""
    if short_term_energy.size < 3:
        return 0.0
    with np.errstate(divide="ignore"):
        st = -0.691 + 10 * np.log10(short_term_energy)
    st = st[st >= -70.0]
    if st.size < 3:
        return 0.0
    rel = -0.691 + 10 * np.log10(np.mean(10 ** ((st + 0.691) / 10))) - 20.0
    st = st[st >= rel]
    if st.size < 3:
        return 0.0
    return float(np.percentile(st, 95) - np.percentile(st, 10))


def analyse_loudness(path: Path, native_rate: int, channels: int, duration: float,
                     ctx: AnalysisContext | None = None, stage_key: str = "loudness") -> dict:
    rate = int(min(max(native_rate or 44100, 8000), 48000))
    n_ch = 1 if channels <= 1 else 2
    filters = k_weighting(rate)
    zi = [[signal.lfilter_zi(b, a) * 0.0 for (b, a) in filters] for _ in range(n_ch)]

    step = int(round(0.1 * rate))  # 100 ms sub-blocks: 400 ms = 4, 3 s = 30 sub-blocks
    sub_energy: list[np.ndarray] = []  # per sub-block mean-square per channel
    pending = np.zeros((0, n_ch), dtype=np.float64)

    sample_peak = 0.0
    true_peak = 0.0
    clipped = 0
    total = 0
    sum_m2 = 0.0
    sum_s2 = 0.0
    sum_lr = 0.0
    sum_l2 = 0.0
    sum_r2 = 0.0

    expected = max(1, int(duration * rate))
    for chunk in stream_decode(path, rate, n_ch, chunk_seconds=10.0):
        if ctx is not None:
            ctx.progress(stage_key, min(0.99, total / expected))
        x = chunk.astype(np.float64)
        total += x.shape[0]
        abs_x = np.abs(x)
        sample_peak = max(sample_peak, float(abs_x.max(initial=0.0)))
        clipped += int(np.count_nonzero(abs_x >= 0.9999))
        # 4x oversampled true peak (BS.1770-4 Annex 2 recommends >= 4x). Inter-sample peaks
        # exceed neighbouring sample peaks by at most a few dB, so only 1024-sample blocks
        # within 4 dB of the running maximum are oversampled (with margins for the filter).
        block = 1024
        for c in range(n_ch):
            col = abs_x[:, c]
            n_blk = int(np.ceil(col.size / block))
            padded = np.pad(col, (0, n_blk * block - col.size))
            blk_max = padded.reshape(n_blk, block).max(axis=1)
            threshold = max(true_peak, float(blk_max.max(initial=0.0))) * 0.63  # -4 dB
            for b in np.nonzero(blk_max >= threshold)[0]:
                lo_i, hi_i = max(0, b * block - 64), min(col.size, (b + 1) * block + 64)
                up = signal.resample_poly(x[lo_i:hi_i, c], 4, 1)
                true_peak = max(true_peak, float(np.abs(up).max(initial=0.0)))
        if n_ch == 2:
            left, right = x[:, 0], x[:, 1]
            mid = 0.5 * (left + right)
            side = 0.5 * (left - right)
            sum_m2 += float(np.dot(mid, mid))
            sum_s2 += float(np.dot(side, side))
            sum_lr += float(np.dot(left, right))
            sum_l2 += float(np.dot(left, left))
            sum_r2 += float(np.dot(right, right))
        # K-weighting with filter state carried across chunks.
        kw = np.empty_like(x)
        for c in range(n_ch):
            y = x[:, c]
            for i, (b, a) in enumerate(filters):
                y, zi[c][i] = signal.lfilter(b, a, y, zi=zi[c][i])
            kw[:, c] = y
        pending = np.concatenate([pending, kw], axis=0)
        n_blocks = pending.shape[0] // step
        if n_blocks:
            blk = pending[: n_blocks * step].reshape(n_blocks, step, n_ch)
            sub_energy.append((blk ** 2).mean(axis=1))
            pending = pending[n_blocks * step:]

    if total == 0:
        raise ValueError("No audio decoded for loudness analysis")

    sub = np.concatenate(sub_energy, axis=0) if sub_energy else np.zeros((0, n_ch))
    # BS.1770 channel weights are 1.0 for L/R (and mono).
    sub_sum = sub.sum(axis=1)

    def windowed(n_sub: int) -> np.ndarray:
        if sub_sum.size < n_sub:
            return np.array([sub_sum.mean()]) if sub_sum.size else np.zeros(0)
        csum = np.concatenate([[0.0], np.cumsum(sub_sum)])
        return (csum[n_sub:] - csum[:-n_sub]) / n_sub

    momentary = windowed(4)      # 400 ms windows, 100 ms hop (75% overlap)
    short_term = windowed(30)    # 3 s windows, 100 ms hop
    integrated = _gated_integrated(momentary)
    lra = _loudness_range(short_term)

    def to_lufs(e: np.ndarray) -> np.ndarray:
        with np.errstate(divide="ignore"):
            return np.maximum(-0.691 + 10 * np.log10(np.maximum(e, 1e-12)), -90.0)

    st_lufs = to_lufs(short_term)
    mom_lufs = to_lufs(momentary)
    rms = math.sqrt(float(sub.mean())) if sub.size else 0.0  # K-weighted RMS proxy

    sample_peak_db = 20 * math.log10(sample_peak) if sample_peak > 0 else -120.0
    true_peak_db = 20 * math.log10(true_peak) if true_peak > 0 else -120.0

    stereo: dict[str, float | None]
    if n_ch == 2 and (sum_m2 + sum_s2) > 0:
        width = sum_s2 / (sum_m2 + sum_s2)
        denom = math.sqrt(sum_l2 * sum_r2)
        corr = sum_lr / denom if denom > 0 else 1.0
        stereo = {"width": round(width, 4), "correlation": round(corr, 4), "is_mono": bool(width < 1e-4)}
    else:
        stereo = {"width": 0.0, "correlation": 1.0, "is_mono": True}

    return {
        "rate": rate,
        "channels_analysed": n_ch,
        "integrated_lufs": round(integrated, 2) if math.isfinite(integrated) else None,
        "loudness_range_lu": round(lra, 2),
        "max_momentary_lufs": round(float(mom_lufs.max()), 2) if mom_lufs.size else None,
        "max_short_term_lufs": round(float(st_lufs.max()), 2) if st_lufs.size else None,
        "sample_peak_dbfs": round(sample_peak_db, 2),
        "true_peak_dbtp": round(true_peak_db, 2),
        "plr_db": round(true_peak_db - integrated, 2) if math.isfinite(integrated) else None,
        "clipped_sample_ratio": round(clipped / (total * n_ch), 6),
        "stereo": stereo,
        # Short-term loudness curve, 10 Hz, aligned to the end of each 3 s window.
        "short_term_curve": {
            "hop_s": 0.1,
            "window_s": 3.0,
            "values": [round(float(v), 2) for v in st_lufs],
        },
        "_k_weighted_rms": rms,
    }
