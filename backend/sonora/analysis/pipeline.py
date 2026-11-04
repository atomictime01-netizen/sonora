"""End-to-end analysis pipeline (Quick and Deep modes)."""

from __future__ import annotations

import gc
import json
import math
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from .. import ENGINE_VERSION
from ..audio.io import ProbeInfo, decode
from ..models.clap import save_embeddings
from ..models.essentia_onnx import RESAMPLE_CUTOFF
from ..models.registry import CLAP_INFO, ESSENTIA_LICENSE
from . import features as F
from .context import AnalysisContext, Stage
from .explain import compose_explanation, compose_narrative, fact_table
from .learned import (aggregate, embedding_self_similarity, instrumentation, load_reference, run_models,
                      top_styles)
from .loudness import analyse_loudness
from .moods import (blends, dims01_from_scores, explain_mood, load_calibration, mood_timestamps,
                    open_vocabulary, score_moods, strength_label, supporting_features, valence_mixed)
from .scores import DIMENSIONS, dsp_indicators, lin, score_all
from .structure import block_features, cluster_segments, detect_events, label_sections, segment
from .timeline import build_timeline

SCHEMA = "sonora.analysis/1"

MODE_DESCRIPTIONS = {
    "quick": "Decoding, loudness, spectral/rhythm/tonal measurements, EffNet + MusiCNN model inference (non-overlapping "
             "patches), six dimensions, mood classification without CLAP, a coarse 10 s timeline and a basic report.",
    "deep": "Everything in Quick plus overlapping model patches, CLAP audio-text mood similarity and open-vocabulary "
            "descriptors, a 6 s / 3 s emotional timeline with per-window moods, section and transition detection, "
            "narrative, CQT/chroma/mel visualisation data and (if configured) an LLM-written explanation.",
}


def stages_for(mode: str, llm_enabled: bool, remote_audio: bool = False) -> list[Stage]:
    stages = [
        Stage("decode", "Decoding audio", 1.0),
        Stage("loudness", "Loudness & peaks (EBU R128)", 1.5),
        Stage("spectral", "Spectral, timbre & HPSS features", 2.0),
        Stage("rhythm", "Tempo, beats & groove", 1.0),
        Stage("tonal", "Key, chroma & harmony", 1.5 if mode == "deep" else 0.8),
        Stage("embeddings", "EffNet embeddings & classifiers", 2.0 if mode == "deep" else 1.2),
        Stage("emotion_models", "MusiCNN arousal / valence models", 2.0 if mode == "deep" else 1.2),
    ]
    if mode == "deep":
        stages.append(Stage("clap", "CLAP audio-text mood similarity", 6.0))
    if mode == "deep" and remote_audio:
        stages.append(Stage("remote_audio", "Remote audio-language model (opt-in)", 2.0))
    stages.append(Stage("timeline", "Emotional timeline", 1.5 if mode == "deep" else 0.6))
    if mode == "deep":
        stages.append(Stage("structure", "Sections & transitions", 1.0))
    stages += [
        Stage("scoring", "Six dimensions & mood fusion", 0.4),
        Stage("report", "Explanation & narrative", 0.3),
    ]
    if mode == "deep":
        stages.append(Stage("llm", "Written explanation (AI)", 2.0 if llm_enabled else 0.1))
    stages.append(Stage("visuals", "Visualisation data", 0.8))
    return stages


# ---------------------------------------------------------------------------
# Visual data products: uint8 matrices, time-major (frame after frame).
# ---------------------------------------------------------------------------

def _pool_time(m: np.ndarray, factor: int, how: str = "max") -> np.ndarray:
    if factor <= 1:
        return m
    n = m.shape[1] // factor
    r = m[:, : n * factor].reshape(m.shape[0], n, factor)
    return r.max(axis=2) if how == "max" else r.mean(axis=2)


def _quantise(m: np.ndarray, lo: float, hi: float) -> np.ndarray:
    return np.clip((m - lo) / (hi - lo) * 255.0, 0, 255).astype(np.uint8)


def write_visual(dir_: Path, name: str, matrix: np.ndarray, fps: float, lo: float, hi: float, extra: dict) -> dict:
    q = _quantise(matrix, lo, hi)
    (dir_ / f"{name}.u8").write_bytes(np.ascontiguousarray(q.T).tobytes())
    return {"frames": int(q.shape[1]), "bins": int(q.shape[0]), "fps": round(fps, 5), "min": round(lo, 2),
            "max": round(hi, 2), "layout": "time-major uint8", **extra}


def build_visuals(out_dir: Path, ff: F.FrameFeatures, tonal: F.TonalFeatures, mode: str) -> dict:
    vis_dir = out_dir / "visuals"
    vis_dir.mkdir(exist_ok=True)
    T = ff.n_frames
    factor = max(2, math.ceil(T / 6000))
    fps = F.FPS / factor
    visuals = {}
    if ff.stft_db is not None:
        stft = _pool_time(ff.stft_db, factor, "max")
        hi = float(np.percentile(stft, 99.9))
        visuals["stft"] = write_visual(vis_dir, "stft", stft, fps, hi - 90, hi,
                                       {"unit": "dB", "freq_scale": "linear", "sr": F.SR, "n_fft": F.N_FFT,
                                        "fmax": F.SR / 2})
    mel = _pool_time(ff.mel_db, factor, "max")
    hi = float(np.percentile(mel, 99.9))
    visuals["mel"] = write_visual(vis_dir, "mel", mel, fps, hi - 85, hi,
                                  {"unit": "dB", "freq_scale": "mel",
                                   "freqs_hz": [round(float(f), 1) for f in F.librosa.mel_frequencies(n_mels=F.N_MELS, fmin=20.0, fmax=F.SR / 2)]})
    if tonal.cqt_db is not None:
        cqt = _pool_time(tonal.cqt_db, factor, "max")
        hi = float(np.percentile(cqt, 99.9))
        visuals["cqt"] = write_visual(vis_dir, "cqt", cqt, fps, hi - 80, hi,
                                      {"unit": "dB", "freq_scale": "log (semitones)", "fmin_hz": 32.703, "bins_per_octave": 12,
                                       "note_min": "C1"})
    chroma = _pool_time(tonal.chroma, factor, "mean")
    visuals["chroma"] = write_visual(vis_dir, "chroma", chroma, fps, 0.0, 1.0,
                                     {"unit": "relative", "labels": F.PITCH_CLASSES})
    return visuals


# ---------------------------------------------------------------------------

def _loudness_dynamics(loud: dict) -> dict:
    curve = np.asarray((loud.get("short_term_curve") or {}).get("values") or [], dtype=float)
    if curve.size < 40:
        return {"buildup_lu": None, "surge_lu": None}
    sm = np.convolve(curve, np.ones(10) / 10, mode="same")
    lag3, lag30 = 30, 300
    surge = float(np.max(sm[lag3:] - sm[:-lag3])) if sm.size > lag3 else None
    buildup = None
    if sm.size > lag30:
        # Largest rise between any point and the maximum of the following 30 s.
        rises = [sm[i: i + lag30].max() - sm[i] for i in range(0, sm.size - lag30, 10)]
        buildup = float(max(rises)) if rises else None
    return {"buildup_lu": buildup, "surge_lu": surge}


def fingerprint_table(fp: dict, detail: dict) -> list[dict]:
    """Rows for the acoustic-fingerprint table: measured vs derived vs estimated, with units."""
    def row(key, label, value, unit, desc, kind, interp=None, group="Signal"):
        return {"key": key, "label": label, "value": value, "unit": unit, "description": desc,
                "kind": kind, "interpretation": interp, "group": group}

    rows = [
        row("bpm", "Tempo", fp.get("bpm"), "BPM", "Estimated beats per minute (dynamic-programming beat tracker).", "measured",
            f"confidence {fp.get('tempo_confidence', 0):.2f}" + (f"; alt. {fp['tempo_alternatives'][0]['bpm']} BPM ({fp['tempo_alternatives'][0]['relation']})" if fp.get("tempo_alternatives") else ""), "Rhythm"),
        row("key", "Musical key", fp.get("key"), None, "Best-matching tonal centre from the pitch-class profile (3 key profiles averaged).", "estimated",
            f"confidence {fp.get('key_confidence', 0):.2f}; runner-up {fp.get('key_runner_up')}", "Harmony"),
        row("mode", "Mode tendency", fp.get("mode_tendency"), "Δr", "Best major-key correlation minus best minor-key correlation.", "measured",
            fp.get("mode_tendency_label"), "Harmony"),
        row("integrated_lufs", "Integrated loudness", fp.get("integrated_lufs"), "LUFS", "ITU-R BS.1770-4 gated loudness of the whole track.", "measured",
            None, "Dynamics"),
        row("loudness_range_lu", "Loudness range", fp.get("loudness_range_lu"), "LU", "EBU Tech 3342 LRA: spread of short-term loudness (10th–95th percentile).", "measured",
            "wide dynamics" if (fp.get("loudness_range_lu") or 0) > 10 else "compressed dynamics" if (fp.get("loudness_range_lu") or 0) < 5 else "moderate dynamics", "Dynamics"),
        row("true_peak_dbtp", "True peak", fp.get("true_peak_dbtp"), "dBTP", "Maximum inter-sample peak (4× oversampling).", "measured", None, "Dynamics"),
        row("sample_peak_dbfs", "Peak amplitude", fp.get("sample_peak_dbfs"), "dBFS", "Maximum absolute sample value.", "measured", None, "Dynamics"),
        row("rms_dbfs", "RMS energy", fp.get("rms_dbfs"), "dBFS", "Median frame RMS level (unweighted).", "measured", None, "Dynamics"),
        row("dynamic_range_db", "Dynamic range", fp.get("dynamic_range_db"), "dB", "95th minus 10th percentile of frame RMS level.", "measured", None, "Dynamics"),
        row("plr_db", "Peak-to-loudness ratio", fp.get("plr_db"), "dB", "True peak minus integrated loudness; low values indicate heavy limiting.", "measured", None, "Dynamics"),
        row("spectral_centroid_hz", "Spectral centroid", fp.get("spectral_centroid_hz"), "Hz", "Median centre of mass of the spectrum — perceived brightness.", "measured",
            "bright" if (fp.get("spectral_centroid_hz") or 0) > 2500 else "dark/warm" if (fp.get("spectral_centroid_hz") or 0) < 1200 else "balanced", "Spectrum"),
        row("spectral_bandwidth_hz", "Spectral bandwidth", fp.get("spectral_bandwidth_hz"), "Hz", "Median spread of the spectrum around its centroid.", "measured", None, "Spectrum"),
        row("spectral_rolloff_hz", "Spectral rolloff", fp.get("spectral_rolloff_hz"), "Hz", "Median frequency below which 85% of spectral energy lies.", "measured", None, "Spectrum"),
        row("spectral_flatness", "Spectral flatness", fp.get("spectral_flatness"), None, "Noise-like (1) vs tonal (0) spectrum, median.", "measured", None, "Spectrum"),
        row("zero_crossing_rate", "Zero-crossing rate", fp.get("zero_crossing_rate"), "per sample", "How often the waveform changes sign; rises with noise and brightness.", "measured", None, "Spectrum"),
        row("harmonicity", "Harmonicity", fp.get("harmonicity"), "share", "Harmonic share of energy after harmonic–percussive separation.", "measured", None, "Spectrum"),
        row("onset_rate_per_s", "Onset rate", fp.get("onset_rate_per_s"), "/s", "Detected note/drum onsets per second.", "measured", None, "Rhythm"),
        row("onset_strength", "Onset strength", fp.get("onset_strength_mean"), None, "Mean spectral-flux onset envelope (rhythmic activity).", "measured", None, "Rhythm"),
        row("beat_strength", "Beat strength", fp.get("beat_strength"), "×", "Onset strength on beats relative to the average.", "measured", None, "Rhythm"),
        row("pulse_clarity", "Pulse clarity", fp.get("pulse_clarity"), None, "Peak of the onset-envelope autocorrelation (0–1).", "measured", None, "Rhythm"),
        row("groove_consistency", "Groove consistency", fp.get("groove_consistency"), None, "Similarity of each bar's 16-step percussive pattern to the typical bar.", "measured", None, "Rhythm"),
        row("syncopation", "Syncopation", fp.get("syncopation"), None, "Off-beat vs on-beat onset energy on a 16th-note grid.", "measured", None, "Rhythm"),
        row("rhythmic_complexity", "Rhythmic complexity", fp.get("rhythmic_complexity"), "0–1", "Combines syncopation, pattern entropy and bar-to-bar variation.", "derived", None, "Rhythm"),
        row("chroma_entropy", "Chroma entropy", fp.get("chroma_entropy"), "0–1", "Spread of energy across the 12 pitch classes.", "measured", None, "Harmony"),
        row("harmonic_change_rate_per_min", "Harmonic change rate", fp.get("harmonic_change_rate_per_min"), "/min", "Beat-synchronous chroma changes per minute (chord-change proxy).", "measured", None, "Harmony"),
        row("tonal_tension", "Tonal tension", fp.get("tonal_tension"), "0–1", "Distance of local pitch content from the home key, plus pitch-class entropy.", "derived", None, "Harmony"),
        row("harmonic_complexity", "Harmonic complexity", fp.get("harmonic_complexity"), "0–1", "Combines chroma entropy, harmonic change rate and tension.", "derived", None, "Harmony"),
        row("musical_density", "Musical density", fp.get("musical_density"), "0–1", "Combines onset density, pitch-class activity and spectral flatness.", "derived", None, "Texture"),
        row("repetition", "Repetitiveness", fp.get("repetition"), "0–1", "Mean similarity between 10 s blocks of learned embeddings.", "derived", None, "Texture"),
        row("stereo_width", "Stereo width", fp.get("stereo_width"), "S/(M+S)", "Share of side-channel energy; 0 = mono.", "measured", None, "Production"),
        row("sub_bass_share", "Sub-bass share", fp.get("sub_bass_share"), "share", "Share of spectral energy below 60 Hz.", "measured", None, "Production"),
        row("spectral_tilt", "Spectral tilt", fp.get("spectral_tilt_db_per_octave"), "dB/oct", "Slope of the long-term spectrum (100 Hz–10 kHz).", "measured", None, "Production"),
        row("clipping", "Clipped samples", fp.get("clipped_sample_ratio"), "share", "Fraction of samples at or above full scale.", "measured", None, "Production"),
    ]
    return [r for r in rows if r["value"] is not None]


def run_analysis(analysis_id: str, audio_path: Path, out_dir: Path, info: ProbeInfo, mode: str, options: dict,
                 engines: dict, ctx: AnalysisContext) -> dict:
    t_start = time.perf_counter()
    settings = engines["settings"]
    essentia = engines.get("essentia")
    clap = engines.get("clap")
    reference = load_reference(settings.model_dir)
    calibration = load_calibration(settings.model_dir)
    llm_allowed = bool(options.get("use_llm", True)) and settings.llm_configured

    # ---- decode ----
    ctx.start("decode", "Decoding to 22.05 kHz mono")
    y = decode(audio_path, F.SR, 1)
    duration = len(y) / F.SR
    if duration < settings.min_duration_s:
        raise ValueError(f"Recording is too short to analyse ({duration:.1f} s).")
    ctx.progress("decode", 0.5, "Decoding to 16 kHz for Essentia models")
    y16 = decode(audio_path, 16000, 1, resample_cutoff=RESAMPLE_CUTOFF)
    y48 = None
    if mode == "deep" and clap is not None and clap.installed():
        ctx.progress("decode", 0.8, "Decoding to 48 kHz for CLAP")
        y48 = decode(audio_path, 48000, 1)
    ctx.done("decode", f"{duration:.1f} s")

    # ---- loudness ----
    ctx.start("loudness")
    loud = analyse_loudness(audio_path, info.sample_rate, info.channels, duration, ctx, "loudness")
    ctx.done("loudness", f"{loud['integrated_lufs']} LUFS")

    # ---- spectral ----
    ctx.start("spectral", "STFT, spectral descriptors, HPSS")
    ff = F.frame_features(y, keep_stft=True, progress=lambda f: ctx.progress("spectral", f))
    spectral = F.spectral_summary(ff)
    ctx.done("spectral")

    # ---- rhythm ----
    ctx.start("rhythm")
    rhythm = F.rhythm_analysis(ff, duration)
    ctx.done("rhythm", f"{rhythm['bpm']} BPM")

    # ---- tonal ----
    ctx.start("tonal", "Constant-Q chroma" if mode == "deep" else "STFT chroma")
    beat_frames = np.round(np.asarray(rhythm["beat_times"]) * F.FPS).astype(int)
    tonal = F.tonal_analysis(y, ff, beat_frames, use_cqt=(mode == "deep"), progress=lambda f: ctx.progress("tonal", f))
    ctx.done("tonal", tonal.summary["key"])

    # ---- learned models ----
    lo = run_models(y16, essentia, mode, ctx, clap_engine=clap, y48=y48, reference=reference)
    if lo.clap_emb is not None:
        save_embeddings(out_dir / "clap.npz", lo.clap_emb.mean(axis=0), lo.clap_emb, lo.clap_times)
    audio_caption = None
    if any(st.key == "remote_audio" for st in ctx.stages):
        ctx.start("remote_audio", "Sending a 30 s excerpt to the configured remote model")
        try:
            from ..models.remote_audio import describe

            audio_caption = describe(y16, settings.remote_audio_llm_url, settings.remote_audio_llm_model,
                                     settings.remote_audio_llm_key)
            ctx.done("remote_audio")
        except Exception as exc:  # noqa: BLE001 - optional enrichment
            ctx.fail("remote_audio", f"{type(exc).__name__}: {str(exc)[:160]}")
            ctx.warn("The remote audio-language model could not be reached; its caption is missing.")
    del y16, y48
    gc.collect()
    for note in lo.notes:
        ctx.warn(note)

    # ---- timeline ----
    ctx.start("timeline")
    timeline = build_timeline(ff, tonal, rhythm, loud, lo, duration, mode, reference, ctx)
    ctx.done("timeline", f"{len(timeline['times'])} windows")

    # ---- global evidence & scores ----
    ctx.start("scoring")
    dyn = _loudness_dynamics(loud)
    energy_curve = np.asarray(timeline["curves"]["energy"], dtype=float) / 100
    rms_db = 20 * np.log10(ff.rms + 1e-10)
    active = rms_db[rms_db > rms_db.max() - 50]
    raw = {
        "loudness_lufs": loud["integrated_lufs"],
        "lra_lu": loud["loudness_range_lu"],
        "plr_db": loud["plr_db"],
        "onset_rate": rhythm["onset_rate_per_s"],
        "centroid_hz": spectral["spectral_centroid_hz"]["median"],
        "percussive_ratio": spectral["percussive_ratio"],
        "bpm": rhythm["bpm"],
        "pulse_clarity": rhythm["pulse_clarity"],
        "beat_regularity": rhythm["beat_regularity"],
        "groove_consistency": rhythm["groove_consistency"],
        "beat_strength": rhythm["beat_strength"],
        "syncopation": rhythm["syncopation"],
        "mode_tendency": tonal.summary["mode_tendency"],
        "mode_label": f"{tonal.summary['key']} ({tonal.summary['mode_tendency_label']})",
        "tonal_tension": tonal.summary["tonal_tension"],
        "harmonic_change_per_min": tonal.summary["harmonic_change_rate_per_min"],
        "entropy": tonal.summary["chroma_entropy"],
        "development": float(energy_curve.std()) if energy_curve.size > 3 else None,
        "buildup_lu": dyn["buildup_lu"],
        "surge_lu": dyn["surge_lu"],
        "embedding_self_similarity": embedding_self_similarity(lo),
        "bar_repetition": rhythm["bar_repetition"],
        "sub_bass_share": spectral["band_energy_share"]["sub_bass"],
        "tempo_variability": rhythm["tempo_variability"],
    }
    ev = aggregate(lo, 0.0, duration + 1, reference)
    raw["valence_mixed"] = valence_mixed(ev["heads"])
    ev["dsp"] = dsp_indicators(raw)
    ev["raw"] = raw
    scores = score_all(ev)
    dims01 = dims01_from_scores(scores)
    ctx.done("scoring")

    # ---- structure & events ----
    sections: list[dict] = []
    events: list[dict] = []
    if mode == "deep":
        ctx.start("structure", "Self-similarity segmentation")
        X = block_features(ff, tonal, lo)
        segs, _, _ = segment(X, duration)
        clusters = cluster_segments(X, segs)
        sections = label_sections(segs, clusters, timeline, scores, duration)
        events = detect_events(ff, tonal, loud, lo, timeline, duration)
        ctx.done("structure", f"{len(sections)} sections, {len(events)} events")

    # ---- fingerprint ----
    harmonic_complexity = np.mean([x for x in (
        lin(tonal.summary["chroma_entropy"], "entropy"),
        lin(tonal.summary["harmonic_change_rate_per_min"], "harmonic_change_per_min"),
        lin(tonal.summary["tonal_tension"], "tension")) if x is not None])
    density = np.mean([x for x in (
        lin(rhythm["onset_rate_per_s"], "onset_rate"),
        float(np.clip((tonal.summary["active_pitch_classes"] or 0) / 6, 0, 1)),
        float(np.clip((spectral["spectral_flatness"]["median"] or 0) / 0.1, 0, 1))) if x is not None])
    fingerprint = {
        "bpm": rhythm["bpm"], "tempo_confidence": rhythm["tempo_confidence"], "tempo_alternatives": rhythm["tempo_alternatives"],
        "pulse_clarity": rhythm["pulse_clarity"], "beat_strength": rhythm["beat_strength"], "beat_regularity": rhythm["beat_regularity"],
        "groove_consistency": rhythm["groove_consistency"], "syncopation": rhythm["syncopation"],
        "rhythmic_complexity": rhythm["rhythmic_complexity"], "onset_rate_per_s": rhythm["onset_rate_per_s"],
        "onset_strength_mean": spectral["onset_strength"]["mean"],
        "key": tonal.summary["key"], "key_confidence": tonal.summary["confidence"], "mode": tonal.summary["mode"],
        "mode_tendency": tonal.summary["mode_tendency"], "mode_tendency_label": tonal.summary["mode_tendency_label"],
        "key_runner_up": tonal.summary["runner_up"]["key"], "relative_key": tonal.summary["relative_key"],
        "chroma_entropy": tonal.summary["chroma_entropy"], "harmonic_change_rate_per_min": tonal.summary["harmonic_change_rate_per_min"],
        "tonal_tension": tonal.summary["tonal_tension"], "harmonic_complexity": round(float(harmonic_complexity), 3),
        "dominant_pitch_classes": tonal.summary["dominant_pitch_classes"], "chroma_profile": tonal.summary["chroma_profile"],
        "integrated_lufs": loud["integrated_lufs"], "loudness_range_lu": loud["loudness_range_lu"],
        "true_peak_dbtp": loud["true_peak_dbtp"], "sample_peak_dbfs": loud["sample_peak_dbfs"], "plr_db": loud["plr_db"],
        "clipped_sample_ratio": loud["clipped_sample_ratio"], "stereo_width": loud["stereo"]["width"],
        "stereo_correlation": loud["stereo"]["correlation"],
        "rms_dbfs": round(float(np.median(active)), 2) if active.size else None,
        "dynamic_range_db": round(float(np.percentile(active, 95) - np.percentile(active, 10)), 2) if active.size else None,
        "spectral_centroid_hz": spectral["spectral_centroid_hz"]["median"],
        "spectral_bandwidth_hz": spectral["spectral_bandwidth_hz"]["median"],
        "spectral_rolloff_hz": spectral["spectral_rolloff_hz"]["median"],
        "spectral_flatness": spectral["spectral_flatness"]["median"],
        "zero_crossing_rate": spectral["zero_crossing_rate"]["median"],
        "harmonicity": spectral["harmonicity"], "percussive_ratio": spectral["percussive_ratio"],
        "band_energy_share": spectral["band_energy_share"], "sub_bass_share": spectral["band_energy_share"]["sub_bass"],
        "spectral_tilt_db_per_octave": spectral["spectral_tilt_db_per_octave"],
        "musical_density": round(float(density), 3),
        "repetition": None if raw["embedding_self_similarity"] is None else round(lin(raw["embedding_self_similarity"], "embedding_self_similarity"), 3),
        "mfcc_mean": spectral["mfcc_mean"], "spectral_contrast_db": spectral["spectral_contrast_db"],
        "groove_pattern_16": rhythm["groove_pattern_16"],
    }

    # ---- moods ----
    moods = score_moods(ev, dims01, calibration)
    window_moods = timeline.pop("_window_moods")
    window_ranges = timeline.pop("_window_ranges")
    partial = {"scores": scores, "fingerprint": fingerprint, "events": events}
    facts = fact_table(partial)
    for m in moods:
        m["strength"] = strength_label(m["score"])
        m["explanation"] = explain_mood(m)
        m["timestamps"] = mood_timestamps(m["id"], window_moods, window_ranges, m["score"]) if mode == "deep" or len(window_moods) > 2 else []
        m["supporting_features"] = supporting_features(m["id"], facts)

    instr = instrumentation(lo, ev)
    vocals = {
        "voice_probability": None if "voice_instrumental" not in ev["heads"] else round(1 - ev["heads"]["voice_instrumental"], 3),
        "vocal_time_share": None if ev.get("voice_fraction") is None else round(ev["voice_fraction"], 3),
        "vocal_prominence": None if ev.get("voice_prominence") is None else round(ev["voice_prominence"], 3),
    }

    result: dict = {
        "schema": SCHEMA,
        "id": analysis_id,
        "track": {
            "title": info.tags.get("title") or (Path(options["display_name"]).stem if options.get("display_name") else audio_path.stem),
            "artist": info.tags.get("artist"), "album": info.tags.get("album"), "date": info.tags.get("date"),
            "genre_tag": info.tags.get("genre"), "filename": options.get("display_name"),
            "duration": round(duration, 3), "container": info.container, "codec": info.codec, "codec_long": info.codec_long,
            "sample_rate": info.sample_rate, "channels": info.channels, "channel_layout": info.channel_layout,
            "bit_rate": info.bit_rate, "bits_per_sample": info.bits_per_sample, "size_bytes": info.size_bytes,
            "sha256": options.get("sha256"),
        },
        "scores": scores,
        "moods": moods,
        "mood_summary": {
            "detected": [m["name"] for m in moods if m["score"] >= 50],
            "blends": blends(moods),
            "open_vocabulary": open_vocabulary({k: v for k, v in ev["clap"].items()}),
            "clap_used": bool(ev["clap"]),
            "calibrated": calibration is not None,
            "score_semantics": "Evidence strength 0-100 (uncalibrated) unless calibrated_probability is present.",
        },
        "fingerprint": fingerprint,
        "fingerprint_table": fingerprint_table(fingerprint, {}),
        "instrumentation": instr,
        "styles": top_styles(lo),
        "vocals": vocals,
        "model_outputs": {
            "classifier_probabilities": {k: round(v, 4) for k, v in ev["heads"].items()},
            "arousal_valence": ev.get("va") or None,
            "engagement": None if ev.get("engagement") is None else round(ev["engagement"], 4),
            "approachability": None if ev.get("approachability") is None else round(ev["approachability"], 4),
            "mtg_moodtheme_top": sorted(({"tag": k, "activation": round(v, 4), "relative_strength": round(ev["mtg"][k] * 100, 1)}
                                         for k, v in ev["mtg_raw"].items()), key=lambda r: -r["activation"])[:12],
            "msd_tags_top": sorted(({"tag": k, "activation": round(v, 4)} for k, v in ev["msd_raw"].items()),
                                   key=lambda r: -r["activation"])[:10],
            "clap_similarity_top": sorted(({"concept": k, "cosine": round(v, 4)} for k, v in ev["clap_raw"].items()),
                                          key=lambda r: -r["cosine"])[:12],
        },
        "signal_indicators": {k: (None if v is None else round(v, 4)) for k, v in ev["dsp"].items()},
        "timeline": timeline,
        "sections": sections,
        "events": events,
        "loudness_curve": loud["short_term_curve"],
        "audio_llm_caption": audio_caption,
        "beats": rhythm["beat_times"],
    }

    # ---- report ----
    ctx.start("report")
    result["narrative"] = compose_narrative(sections, events, timeline) if mode == "deep" else {"text": "", "beats": []}
    result["explanation"] = compose_explanation(result)
    ctx.done("report")

    result["llm_explanation"] = None
    # The AI step sees the result before its final metadata is attached; give it the mode now.
    result["analysis"] = {"mode": mode, "warnings": list(ctx.warnings)}
    if mode == "deep":
        if llm_allowed:
            ctx.start("llm", f"Asking {settings.llm_label} to write the explanation")
            try:
                from ..llm.provider import write_explanation

                result["llm_explanation"] = write_explanation(result, settings)
                ctx.done("llm")
            except Exception as exc:  # noqa: BLE001 - explanation is optional; composer output remains
                ctx.fail("llm", f"{type(exc).__name__}: {str(exc)[:160]}")
                ctx.warn("The LLM explanation failed; the deterministic explanation is shown instead.")
        else:
            ctx.skip("llm", "LLM not configured" if not settings.llm_configured else "Disabled for this analysis")

    ctx.start("visuals")
    result["visuals"] = build_visuals(out_dir, ff, tonal, mode)
    ctx.done("visuals")

    cards = lo.model_cards
    result["engine"] = {
        "version": ENGINE_VERSION,
        "models": {
            "essentia": {"available": lo.available["essentia"], "license": ESSENTIA_LICENSE, "cards": cards},
            "clap": {**CLAP_INFO, "id": clap.model_id if clap else CLAP_INFO["id"], "used": lo.available["clap"]},
            "llm": {"used": result["llm_explanation"] is not None, "provider": settings.llm_provider if result["llm_explanation"] else None,
                    "model": result["llm_explanation"]["model"] if result["llm_explanation"] else None},
        },
        "reference_corpus": None if reference is None else reference.get("corpus"),
        "calibration": None if calibration is None else calibration.get("meta"),
    }
    result["analysis"] = {
        "mode": mode,
        "mode_description": MODE_DESCRIPTIONS[mode],
        "created_at": datetime.now(timezone.utc).isoformat(),
        "processing_s": round(time.perf_counter() - t_start, 2),
        "stage_timings_s": ctx.timings,
        "warnings": ctx.warnings,
        "config": {
            "dsp_sample_rate": F.SR, "n_fft": F.N_FFT, "hop": F.HOP, "model_sample_rate": 16000,
            "effnet_patch_hop_frames": 62 if mode == "deep" else 128,
            "musicnn_patch_hop_frames": 93 if mode == "deep" else 187,
            "timeline_window_s": timeline["window_s"], "timeline_hop_s": timeline["hop_s"],
            "clap_window_s": 10.0 if mode == "deep" else None,
            "llm_used": result["llm_explanation"] is not None,
        },
    }
    result["disclosures"] = [
        ("Audio is processed locally on this machine. It is never uploaded to third parties." if audio_caption is None else
         f"At your request, one 30-second excerpt was sent to the remote audio model at {audio_caption['endpoint_host']}; "
         "everything else was processed locally."),
        (f"Only derived numerical analysis results (never audio) were sent to {settings.llm_recipient} to write the explanation."
         if result["llm_explanation"] else "No data was sent to any external AI provider for this analysis."),
        "Acousticness, Instrumentalness and Emotional Intensity are perceptual, model-estimated dimensions — not physical measurements.",
        "Essentia models are licensed CC BY-NC-SA 4.0 (non-commercial use).",
    ]
    (out_dir / "result.json").write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":"), default=_json_default),
                                         encoding="utf-8")
    return result


def _json_default(o):
    if isinstance(o, (np.floating,)):
        return float(o)
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, np.ndarray):
        return o.tolist()
    raise TypeError(type(o))


__all__ = ["run_analysis", "stages_for", "MODE_DESCRIPTIONS", "DIMENSIONS"]
