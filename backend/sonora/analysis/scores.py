"""SONORA's six core dimensions (0-100), estimated by documented evidence fusion.

Each dimension is a weighted mean of *components*: trained-model outputs (Essentia heads
trained on labelled music), signal indicators (DSP measurements mapped to 0-1 with fixed,
documented ranges) and, rarely, other derived quantities. Weights express how directly a
component measures the dimension; they are renormalised over the components available.

Confidence is NOT a calibrated probability. It combines
  * agreement   - how much the components agree (1 - weighted spread),
  * reliability - a per-component prior (trained classifiers > heuristics),
  * coverage    - how much of the intended evidence was available.
The ± uncertainty band is a heuristic derived from the same quantities.

All mapping constants live in ``NORMS`` so they can be audited and tuned in one place.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np

DIMENSIONS = ["energy", "danceability", "valence", "acousticness", "instrumentalness", "emotional_intensity"]

DIMENSION_INFO = {
    "energy": {
        "label": "Energy", "short": "How intense and powerful versus subdued the music feels.",
        "nature": "Perceptual dimension estimated from arousal models and signal intensity measures.",
        "bands": [(20, "Extremely subdued"), (40, "Low energy"), (60, "Moderate energy"), (80, "High energy"), (101, "Extremely energetic")],
    },
    "danceability": {
        "label": "Danceability", "short": "How rhythmically suitable the music is for dancing.",
        "nature": "Perceptual dimension estimated from a trained danceability classifier and rhythm measurements.",
        "bands": [(20, "Not danceable"), (40, "Weakly danceable"), (60, "Moderately danceable"), (80, "Very danceable"), (101, "Extremely danceable")],
    },
    "valence": {
        "label": "Valence", "short": "Perceived positive versus negative emotional character.",
        "nature": "Perceptual dimension estimated from valence regressors trained on listener ratings (DEAM, emoMusic) and mood classifiers. Major/minor mode is a weak cue only.",
        "bands": [(20, "Very dark / negative"), (40, "Melancholic / subdued"), (60, "Mixed / neutral"), (80, "Positive / uplifting"), (101, "Euphoric")],
    },
    "acousticness": {
        "label": "Acousticness", "short": "Acoustic, naturally performed versus electronically produced sound.",
        "nature": "Model-estimated dimension (not a physical measurement). Independent of recording quality.",
        "bands": [(20, "Predominantly electronic"), (40, "Mostly electronic"), (60, "Mixed acoustic / electronic"), (80, "Mostly acoustic"), (101, "Predominantly acoustic")],
    },
    "instrumentalness": {
        "label": "Instrumentalness", "short": "Instrumental versus vocal-led.",
        "nature": "Model-estimated dimension from voice/instrumental classification over time.",
        "bands": [(20, "Strongly vocal-led"), (40, "Predominantly vocal"), (60, "Mixed vocals / instruments"), (80, "Mostly instrumental"), (101, "Predominantly instrumental")],
    },
    "emotional_intensity": {
        "label": "Emotional Intensity", "short": "How emotionally charged, expressive or dramatic — regardless of positive or negative.",
        "nature": "Model-estimated, perceptual and the most subjective dimension. Deliberately not derived from loudness.",
        "bands": [(20, "Very restrained"), (40, "Restrained"), (60, "Moderately expressive"), (80, "Highly expressive"), (101, "Overwhelmingly intense")],
    },
}

# Fixed signal ranges mapped linearly to 0-1 (values outside are clipped).
NORMS = {
    "loudness_lufs": (-32.0, -8.0),
    "onset_rate": (0.5, 5.5),
    "centroid_hz": (700.0, 3200.0),
    "percussive_ratio": (0.12, 0.55),
    "bpm": (60.0, 170.0),
    "pulse_clarity": (0.08, 0.55),
    "groove_consistency": (0.55, 0.95),
    "beat_strength": (1.0, 2.2),
    "lra_lu": (3.0, 15.0),
    "tension": (0.30, 0.62),
    "harmonic_change_per_min": (5.0, 45.0),
    "sub_bass_share": (0.02, 0.22),
    "plr_db": (7.0, 18.0),
    "development": (0.03, 0.18),
    "buildup_lu": (2.0, 12.0),
    "surge_lu": (3.0, 12.0),
    "embedding_self_similarity": (0.62, 0.92),
    "bar_repetition": (0.2, 0.9),
    "tempo_variability": (0.02, 0.12),
    "engagement": (0.25, 0.95),
    "local_loudness_rel_lu": (-8.0, 4.0),
    "entropy": (0.55, 0.85),
}

ACOUSTIC_INSTRUMENTS = [
    "accordion", "acousticbassguitar", "acousticguitar", "bongo", "brass", "cello", "clarinet",
    "classicalguitar", "doublebass", "flute", "harmonica", "harp", "horn", "oboe", "orchestra", "piano",
    "pipeorgan", "saxophone", "strings", "trombone", "trumpet", "viola", "violin",
]
ELECTRONIC_INSTRUMENTS = ["beat", "computer", "drummachine", "pad", "sampler", "synthesizer"]
# Amplified/electric instruments are performed, but they are not acoustic sound sources;
# they count part-way towards the electronic side.
ELECTRIC_INSTRUMENTS = ["electricguitar", "bass", "electricpiano", "rhodes", "keyboard"]
ELECTRIC_WEIGHT = 0.6

MTG_POSITIVE = ["happy", "positive", "uplifting", "fun", "hopeful", "upbeat", "summer", "inspiring"]
MTG_NEGATIVE = ["sad", "melancholic", "dark", "heavy", "dramatic"]
MTG_INTENSE = ["emotional", "dramatic", "drama", "epic", "powerful", "sad", "melancholic", "dark", "heavy",
               "inspiring", "love", "romantic", "trailer", "film"]
MTG_BACKGROUND = ["background", "corporate", "commercial", "advertising"]


def lin(x: float | None, key: str) -> float | None:
    if x is None or (isinstance(x, float) and not math.isfinite(x)):
        return None
    lo, hi = NORMS[key]
    return float(np.clip((x - lo) / (hi - lo), 0.0, 1.0))


def va01(v: float | None) -> float | None:
    """Map a 1-9 arousal/valence rating to 0-1 with a logistic centred on the scale midpoint (5)."""
    if v is None:
        return None
    return float(1.0 / (1.0 + math.exp(-(v - 5.0) / 0.9)))


@dataclass
class Component:
    key: str
    label: str
    source: str              # "model" | "signal" | "derived"
    value: float | None      # 0-1
    weight: float
    reliability: float
    raw: str | None = None

    def to_dict(self) -> dict:
        return {
            "key": self.key, "label": self.label, "source": self.source,
            "value": None if self.value is None else round(self.value * 100, 1),
            "weight": round(self.weight, 3), "reliability": self.reliability, "raw": self.raw,
        }


@dataclass
class Fusion:
    value: float
    confidence: float
    uncertainty: float
    agreement: float
    coverage: float
    used: list[Component] = field(default_factory=list)
    missing: list[Component] = field(default_factory=list)


def fuse(components: list[Component]) -> Fusion:
    declared = sum(c.weight for c in components) or 1.0
    used = [c for c in components if c.value is not None and c.weight > 0]
    missing = [c for c in components if c.value is None]
    if not used:
        return Fusion(0.5, 0.0, 50.0, 0.0, 0.0, [], missing)
    w = np.array([c.weight for c in used])
    v = np.array([c.value for c in used], dtype=float)
    r = np.array([c.reliability for c in used])
    W = w.sum()
    value = float((w * v).sum() / W)
    spread = float(math.sqrt((w * (v - value) ** 2).sum() / W))
    agreement = float(np.clip(1 - spread / 0.35, 0, 1))
    reliability = float((w * r).sum() / W)
    coverage = float(W / declared)
    confidence = float(np.clip(0.45 * agreement + 0.35 * reliability + 0.20 * coverage, 0, 1))
    uncertainty = float(np.clip(100 * (0.5 * spread + 0.25 * (1 - reliability) + 0.10 * (1 - coverage)), 3, 35))
    return Fusion(value, confidence, uncertainty, agreement, coverage, used, missing)


def category(dim: str, value100: float) -> str:
    for upper, label in DIMENSION_INFO[dim]["bands"]:
        if value100 < upper:
            return label
    return DIMENSION_INFO[dim]["bands"][-1][1]


def confidence_label(conf: float) -> str:
    return "high" if conf >= 0.72 else ("medium" if conf >= 0.5 else "low")


# ---------------------------------------------------------------------------
# Signal indicators (0-1). Shared by dimensions and mood recipes.
# ---------------------------------------------------------------------------

def tempo_suitability(bpm: float | None) -> float | None:
    if not bpm:
        return None
    candidates = [bpm]
    if bpm > 150:
        candidates.append(bpm / 2)
    if bpm < 80:
        candidates.append(bpm * 2)
    return float(max(math.exp(-0.5 * ((t - 120.0) / 22.0) ** 2) for t in candidates))


def dsp_indicators(m: dict) -> dict:
    """``m`` holds raw measurements (track- or window-level). Missing values stay None."""
    sync = m.get("syncopation")
    sync_balance = None if sync is None else float(np.clip(1 - abs(sync - 0.45) / 0.45, 0, 1))
    repetition_parts = [x for x in (lin(m.get("embedding_self_similarity"), "embedding_self_similarity"),
                                    lin(m.get("bar_repetition"), "bar_repetition")) if x is not None]
    harm = lin(m.get("harmonic_change_per_min"), "harmonic_change_per_min")
    density_parts = [x for x in (lin(m.get("onset_rate"), "onset_rate"), lin(m.get("entropy"), "entropy")) if x is not None]
    density = float(np.mean(density_parts)) if density_parts else None
    return {
        "loudness": lin(m.get("loudness_lufs"), "loudness_lufs"),
        "onset_density": lin(m.get("onset_rate"), "onset_rate"),
        "brightness": lin(m.get("centroid_hz"), "centroid_hz"),
        "percussiveness": lin(m.get("percussive_ratio"), "percussive_ratio"),
        "tempo": lin(m.get("bpm"), "bpm"),
        "pulse": lin(m.get("pulse_clarity"), "pulse_clarity"),
        "regularity": m.get("beat_regularity"),
        "groove": lin(m.get("groove_consistency"), "groove_consistency"),
        "beat_strength": lin(m.get("beat_strength"), "beat_strength"),
        "syncopation_balance": sync_balance,
        "tempo_suitability": tempo_suitability(m.get("bpm")),
        "mode_major": None if m.get("mode_tendency") is None else float(np.clip(0.5 + 4 * m["mode_tendency"], 0, 1)),
        "tension": lin(m.get("tonal_tension"), "tension"),
        "harmonic_movement": harm,
        "harmonic_static": None if harm is None else 1 - harm,
        "harmonic_complexity": lin(m.get("entropy"), "entropy"),
        "dynamic_contrast": lin(m.get("lra_lu"), "lra_lu"),
        "development": lin(m.get("development"), "development"),
        "buildup": lin(m.get("buildup_lu"), "buildup_lu"),
        "surges": lin(m.get("surge_lu"), "surge_lu"),
        "density": density,
        "sparseness": None if density is None else 1 - density,
        "repetition": float(np.mean(repetition_parts)) if repetition_parts else None,
        "sub_bass": lin(m.get("sub_bass_share"), "sub_bass_share"),
        "dynamic_headroom": lin(m.get("plr_db"), "plr_db"),
        "rubato": lin(m.get("tempo_variability"), "tempo_variability"),
        "local_loudness": lin(m.get("local_loudness_rel_lu"), "local_loudness_rel_lu"),
        "valence_mixed": m.get("valence_mixed"),
    }


# ---------------------------------------------------------------------------
# Evidence helpers
# ---------------------------------------------------------------------------

def _h(ev: dict, name: str) -> float | None:
    return (ev.get("heads") or {}).get(name)


def _mtg(ev: dict, tag: str) -> float | None:
    return (ev.get("mtg") or {}).get(tag)


def _mean_or_none(values: list[float | None]) -> float | None:
    vals = [v for v in values if v is not None]
    return float(np.mean(vals)) if vals else None


def _fmt(x: float | None, nd: int = 2, unit: str = "") -> str | None:
    return None if x is None else f"{x:.{nd}f}{unit}"


def _pct(x: float | None) -> str | None:
    return None if x is None else f"{x * 100:.0f}%"


def mtg_balance(ev: dict) -> float | None:
    pos = _mean_or_none([_mtg(ev, t) for t in MTG_POSITIVE])
    neg = _mean_or_none([_mtg(ev, t) for t in MTG_NEGATIVE])
    if pos is None or neg is None:
        return None
    return float(np.clip(0.5 + (pos - neg), 0, 1))


def mtg_intensity(ev: dict) -> float | None:
    vals = sorted([v for v in (_mtg(ev, t) for t in MTG_INTENSE) if v is not None], reverse=True)
    bg = _mean_or_none([_mtg(ev, t) for t in MTG_BACKGROUND])
    if not vals or bg is None:
        return None
    top = float(np.mean(vals[:3]))
    return float(np.clip(0.5 + 0.9 * (top - 0.5) - 0.5 * (bg - 0.5), 0, 1))


def instrument_acoustic_share(ev: dict) -> float | None:
    raw = ev.get("instr_raw") or {}
    if not raw:
        return None
    a = sum(raw.get(k, 0.0) for k in ACOUSTIC_INSTRUMENTS)
    e = sum(raw.get(k, 0.0) for k in ELECTRONIC_INSTRUMENTS) + ELECTRIC_WEIGHT * sum(raw.get(k, 0.0) for k in ELECTRIC_INSTRUMENTS)
    if a + e <= 1e-6:
        return None
    return float(a / (a + e))


def msd_ratio(ev: dict, positive: list[str], negative: list[str]) -> float | None:
    raw = ev.get("msd_raw") or {}
    if not raw:
        return None
    p = max(raw.get(k, 0.0) for k in positive)
    n = max(raw.get(k, 0.0) for k in negative)
    if p + n <= 1e-6:
        return None
    return float(p / (p + n))


# ---------------------------------------------------------------------------
# Dimensions
# ---------------------------------------------------------------------------

def energy_components(ev: dict, window: bool = False) -> list[Component]:
    d = ev["dsp"]
    raw = ev.get("raw", {})
    va = ev.get("va") or {}
    relaxed = _h(ev, "mood_relaxed")
    # Arousal regressors shrink towards the middle of their scale and the mood heads are less
    # reliable outside pop/electronic material, so signal intensity carries about half the weight.
    comps = [
        Component("arousal_model", "Arousal regressors (DEAM + emoMusic)", "model", va01(va.get("arousal")), 0.26, 0.70,
                  _fmt(va.get("arousal"), 2, " / 9")),
        Component("aggressive", "Aggressive-mood classifier", "model", _h(ev, "mood_aggressive"), 0.10, 0.80, _pct(_h(ev, "mood_aggressive"))),
        Component("not_relaxed", "Relaxed-mood classifier (inverted)", "model", None if relaxed is None else 1 - relaxed, 0.05, 0.70,
                  None if relaxed is None else f"relaxed {relaxed * 100:.0f}%"),
        Component("party", "Party-mood classifier", "model", _h(ev, "mood_party"), 0.04, 0.75, _pct(_h(ev, "mood_party"))),
        Component("onset_density", "Onset density", "signal", d.get("onset_density"), 0.14, 0.60, _fmt(raw.get("onset_rate"), 2, " onsets/s")),
        Component("brightness", "Spectral brightness (centroid)", "signal", d.get("brightness"), 0.07, 0.55, _fmt(raw.get("centroid_hz"), 0, " Hz")),
        Component("percussiveness", "Percussive energy share", "signal", d.get("percussiveness"), 0.08, 0.55, _pct(raw.get("percussive_ratio"))),
        Component("tempo", "Tempo (weak cue)", "signal", d.get("tempo"), 0.04, 0.40, _fmt(raw.get("bpm"), 0, " BPM")),
    ]
    if window:
        comps.append(Component("local_loudness", "Loudness relative to the track", "signal", d.get("local_loudness"), 0.15, 0.60,
                               _fmt(raw.get("local_loudness_rel_lu"), 1, " LU")))
    else:
        comps.append(Component("loudness", "Integrated loudness", "signal", d.get("loudness"), 0.15, 0.50,
                               _fmt(raw.get("loudness_lufs"), 1, " LUFS")))
    return comps


def danceability_components(ev: dict, window: bool = False) -> list[Component]:
    d = ev["dsp"]
    raw = ev.get("raw", {})
    return [
        Component("dance_model", "Danceability classifier", "model", _h(ev, "danceability"), 0.35, 0.80, _pct(_h(ev, "danceability"))),
        Component("pulse", "Pulse clarity", "signal", d.get("pulse"), 0.15, 0.65, _fmt(raw.get("pulse_clarity"), 2)),
        Component("regularity", "Beat regularity", "signal", d.get("regularity"), 0.10, 0.60, _fmt(raw.get("beat_regularity"), 2)),
        Component("tempo_suitability", "Tempo suitability for dancing", "signal", d.get("tempo_suitability"), 0.10, 0.55,
                  _fmt(raw.get("bpm"), 0, " BPM")),
        Component("groove", "Groove consistency (bar-to-bar)", "signal", d.get("groove"), 0.10, 0.60, _fmt(raw.get("groove_consistency"), 2)),
        Component("beat_strength", "Beat emphasis", "signal", d.get("beat_strength"), 0.08, 0.55, _fmt(raw.get("beat_strength"), 2, "×")),
        Component("party", "Party-mood classifier", "model", _h(ev, "mood_party"), 0.07, 0.75, _pct(_h(ev, "mood_party"))),
        Component("syncopation", "Syncopation balance", "signal", d.get("syncopation_balance"), 0.05, 0.40, _fmt(raw.get("syncopation"), 2)),
    ]


def valence_components(ev: dict, window: bool = False) -> list[Component]:
    d = ev["dsp"]
    raw = ev.get("raw", {})
    va = ev.get("va") or {}
    happy, sad = _h(ev, "mood_happy"), _h(ev, "mood_sad")
    hs = None if happy is None or sad is None else float(np.clip((happy - sad + 1) / 2, 0, 1))
    aggressive = _h(ev, "mood_aggressive")
    return [
        # DEAM-style valence predictions inherit the arousal-valence correlation of their training
        # ratings; the aggressive classifier is weighted up so forceful-but-dark music can score low.
        Component("valence_model", "Valence regressors (DEAM + emoMusic)", "model", va01(va.get("valence")), 0.30, 0.70,
                  _fmt(va.get("valence"), 2, " / 9")),
        Component("happy_vs_sad", "Happy vs sad classifiers", "model", hs, 0.25, 0.80,
                  None if hs is None else f"happy {happy * 100:.0f}% · sad {sad * 100:.0f}%"),
        Component("mood_tags", "Positive vs negative mood tags (MTG-Jamendo)", "model", mtg_balance(ev), 0.15, 0.55, None),
        Component("mode", "Major/minor tendency (weak cue)", "signal", d.get("mode_major"), 0.07, 0.35,
                  None if raw.get("mode_label") is None else str(raw.get("mode_label"))),
        Component("not_aggressive", "Aggressive classifier (inverted)", "model", None if aggressive is None else 1 - aggressive, 0.12, 0.60,
                  None if aggressive is None else f"aggressive {aggressive * 100:.0f}%"),
        Component("bright_timbre", "Bright vs dark timbre classifier", "model", _h(ev, "timbre"), 0.05, 0.45, _pct(_h(ev, "timbre"))),
        Component("low_tension", "Tonal tension (inverted)", "signal", None if d.get("tension") is None else 1 - d["tension"], 0.06, 0.40,
                  _fmt(raw.get("tonal_tension"), 2)),
    ]


def acousticness_components(ev: dict, window: bool = False) -> list[Component]:
    d = ev["dsp"]
    raw = ev.get("raw", {})
    electronic = _h(ev, "mood_electronic")
    sub = d.get("sub_bass")
    return [
        # "Not electronic" is weaker evidence than "acoustic": a guitar band is neither.
        Component("acoustic_model", "Acoustic classifier", "model", _h(ev, "mood_acoustic"), 0.35, 0.80, _pct(_h(ev, "mood_acoustic"))),
        Component("not_electronic", "Electronic classifier (inverted)", "model", None if electronic is None else 1 - electronic, 0.15, 0.75,
                  None if electronic is None else f"electronic {electronic * 100:.0f}%"),
        Component("instrumentation", "Acoustic vs electric/electronic instrument tags", "model", instrument_acoustic_share(ev), 0.30, 0.60, None),
        Component("msd_tags", "Acoustic vs electronic genre tags (MSD)", "model",
                  msd_ratio(ev, ["acoustic", "folk"], ["electronic", "electronica", "electro", "House", "dance"]), 0.10, 0.50, None),
        Component("low_sub_bass", "Sub-bass share (inverted, weak cue)", "signal", None if sub is None else 1 - sub, 0.10, 0.30,
                  _pct(raw.get("sub_bass_share"))),
    ]


def instrumentalness_components(ev: dict, window: bool = False) -> list[Component]:
    voice_frac = ev.get("voice_fraction")
    instr_voice = (ev.get("instr") or {}).get("voice")
    return [
        Component("voice_model", "Voice / instrumental classifier", "model", _h(ev, "voice_instrumental"), 0.40, 0.85,
                  _pct(_h(ev, "voice_instrumental"))),
        Component("vocal_time", "Share of time without detected vocals", "model", None if voice_frac is None else 1 - voice_frac, 0.25, 0.80,
                  None if voice_frac is None else f"vocals in {voice_frac * 100:.0f}% of the track"),
        Component("voice_tag", "Voice instrument tag (inverted)", "model", None if instr_voice is None else 1 - instr_voice, 0.15, 0.55, None),
        Component("msd_tags", "Instrumental vs vocalist tags (MSD)", "model",
                  msd_ratio(ev, ["instrumental"], ["female vocalists", "male vocalists", "female vocalist"]), 0.10, 0.50, None),
    ]


def intensity_components(ev: dict, window: bool = False) -> list[Component]:
    d = ev["dsp"]
    raw = ev.get("raw", {})
    va = ev.get("va") or {}
    val01 = va01(va.get("valence"))
    extremity = None if val01 is None else float(abs(val01 - 0.5) * 2)
    engagement = lin(ev.get("engagement"), "engagement")
    comps = [
        Component("mood_tags", "Expressive vs background mood tags (MTG-Jamendo)", "model", mtg_intensity(ev), 0.22, 0.55, None),
        Component("engagement", "Engagement regressor", "model", engagement, 0.15, 0.65, _fmt(ev.get("engagement"), 2)),
        Component("valence_extremity", "Emotional polarity (distance from neutral valence)", "derived", extremity, 0.10, 0.50, None),
        Component("tension", "Tonal tension", "signal", d.get("tension"), 0.08, 0.45, _fmt(raw.get("tonal_tension"), 2)),
        Component("arousal", "Arousal (minor contribution)", "model", va01(va.get("arousal")), 0.05, 0.60, _fmt(va.get("arousal"), 2, " / 9")),
    ]
    if window:
        comps += [
            Component("local_loudness", "Local dynamic level", "signal", d.get("local_loudness"), 0.10, 0.45,
                      _fmt(raw.get("local_loudness_rel_lu"), 1, " LU")),
        ]
    else:
        repetition = d.get("repetition")
        comps += [
            Component("dynamic_contrast", "Dynamic contrast (loudness range)", "signal", d.get("dynamic_contrast"), 0.14, 0.60,
                      _fmt(raw.get("lra_lu"), 1, " LU")),
            Component("development", "Temporal development", "signal", d.get("development"), 0.10, 0.50, _fmt(raw.get("development"), 3)),
            Component("harmonic_movement", "Harmonic movement", "signal", d.get("harmonic_movement"), 0.06, 0.45,
                      _fmt(raw.get("harmonic_change_per_min"), 1, " changes/min")),
            Component("non_repetition", "Non-repetitiveness", "signal", None if repetition is None else 1 - repetition, 0.08, 0.45, None),
            Component("rubato", "Expressive timing (tempo variability)", "signal", d.get("rubato"), 0.04, 0.35,
                      _fmt(raw.get("tempo_variability"), 3)),
        ]
    return comps


COMPONENT_BUILDERS = {
    "energy": energy_components,
    "danceability": danceability_components,
    "valence": valence_components,
    "acousticness": acousticness_components,
    "instrumentalness": instrumentalness_components,
    "emotional_intensity": intensity_components,
}


def explain_dimension(dim: str, value100: float, fusion: Fusion) -> str:
    label = DIMENSION_INFO[dim]["label"]
    cat = category(dim, value100).lower()
    ranked = sorted(fusion.used, key=lambda c: -c.weight * abs((c.value or 0.5) - 0.5))
    ups = [c for c in ranked if (c.value or 0) * 100 >= value100 + 5][:2]
    downs = [c for c in ranked if (c.value or 0) * 100 <= value100 - 5][:2]

    def phrase(c: Component) -> str:
        return f"{c.label.lower()}{f' ({c.raw})' if c.raw else ''}"

    parts = [f"{label} {value100:.0f} — {cat}."]
    if ups and downs:
        parts.append(f"Pushed up by {', '.join(phrase(c) for c in ups)}; held back by {', '.join(phrase(c) for c in downs)}.")
    elif ups:
        parts.append(f"Driven mainly by {', '.join(phrase(c) for c in ups)}.")
    elif downs:
        parts.append(f"Kept low mainly by {', '.join(phrase(c) for c in downs)}.")
    else:
        top = ranked[:2]
        if top:
            parts.append(f"The evidence agrees closely, led by {', '.join(phrase(c) for c in top)}.")
    if fusion.agreement < 0.35:
        parts.append("The evidence sources disagree strongly, so treat this score with caution.")
    if fusion.coverage < 0.7:
        parts.append("Some intended evidence was unavailable for this analysis.")
    return " ".join(parts)


def score_dimension(dim: str, ev: dict, window: bool = False) -> dict:
    comps = COMPONENT_BUILDERS[dim](ev, window)
    f = fuse(comps)
    value100 = round(f.value * 100, 1)
    if window:
        return {"value": value100, "confidence": round(f.confidence, 3)}
    model_share = sum(c.weight for c in f.used if c.source == "model") / (sum(c.weight for c in f.used) or 1)
    return {
        "key": dim,
        "label": DIMENSION_INFO[dim]["label"],
        "value": value100,
        "category": category(dim, value100),
        "confidence": round(f.confidence, 3),
        "confidence_label": confidence_label(f.confidence),
        "uncertainty": round(f.uncertainty, 1),
        "agreement": round(f.agreement, 3),
        "coverage": round(f.coverage, 3),
        "model_evidence_share": round(model_share, 3),
        "components": [c.to_dict() for c in sorted(f.used, key=lambda c: -c.weight)],
        "missing_components": [c.label for c in f.missing],
        "explanation": explain_dimension(dim, value100, f),
        "description": DIMENSION_INFO[dim]["short"],
        "nature": DIMENSION_INFO[dim]["nature"],
        "method": "Weighted evidence fusion (see docs/METHODOLOGY.md)",
    }


def score_all(ev: dict, window: bool = False) -> dict:
    return {dim: score_dimension(dim, ev, window) for dim in DIMENSIONS}
