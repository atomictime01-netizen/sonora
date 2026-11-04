"""Evidence fusion, confidence semantics and mood scoring."""

import math

from sonora.analysis.moods import MISSING_PRIOR, score_moods
from sonora.analysis.scores import Component, category, dsp_indicators, fuse, score_all, va01


def test_fuse_weighted_mean_and_missing():
    f = fuse([
        Component("a", "a", "model", 0.8, 0.5, 0.8),
        Component("b", "b", "signal", 0.4, 0.5, 0.5),
        Component("c", "c", "model", None, 1.0, 0.9),
    ])
    assert math.isclose(f.value, 0.6)
    assert [c.key for c in f.missing] == ["c"]
    assert math.isclose(f.coverage, 0.5)


def test_agreement_lowers_confidence():
    agree = fuse([Component("a", "a", "model", 0.7, 1, 0.8), Component("b", "b", "model", 0.72, 1, 0.8)])
    disagree = fuse([Component("a", "a", "model", 0.1, 1, 0.8), Component("b", "b", "model", 0.95, 1, 0.8)])
    assert agree.confidence > disagree.confidence
    assert disagree.uncertainty > agree.uncertainty


def test_category_bands():
    assert category("energy", 10) == "Extremely subdued"
    assert category("energy", 50) == "Moderate energy"
    assert category("energy", 95) == "Extremely energetic"
    assert category("acousticness", 15) == "Predominantly electronic"


def test_va_mapping_is_monotonic_and_centred():
    assert math.isclose(va01(5.0), 0.5)
    assert va01(3.0) < va01(5.0) < va01(7.0)


def _ev(**dsp_raw):
    raw = dict(dsp_raw)
    return {"heads": {}, "mtg": {}, "instr": {}, "instr_raw": {}, "msd_raw": {}, "va": {}, "clap": {},
            "dsp": dsp_indicators(raw), "raw": raw}


def test_signal_only_energy_contrast():
    loud = score_all(_ev(loudness_lufs=-8, onset_rate=5, centroid_hz=3000, percussive_ratio=0.5, bpm=128))
    quiet = score_all(_ev(loudness_lufs=-30, onset_rate=0.6, centroid_hz=800, percussive_ratio=0.12, bpm=70))
    assert loud["energy"]["value"] > quiet["energy"]["value"] + 40
    # Without trained models the scores say so.
    assert loud["energy"]["missing_components"]


def test_tempo_alone_does_not_make_energy():
    fast_soft = score_all(_ev(loudness_lufs=-30, onset_rate=0.8, centroid_hz=900, percussive_ratio=0.12, bpm=175))
    assert fast_soft["energy"]["value"] < 30


def test_missing_mood_evidence_shrinks_towards_prior():
    ev = {"heads": {"mood_sad": 0.95}, "mtg": {"melancholic": 0.95, "sad": 0.95}, "dsp": {}, "clap": {}}
    dims = {"valence": 0.1}
    no_clap = {m["id"]: m for m in score_moods(ev, dims)}
    ev["clap"] = {"melancholic": 0.95}
    with_clap = {m["id"]: m for m in score_moods(ev, dims)}
    assert with_clap["melancholic"]["score"] > no_clap["melancholic"]["score"]
    # 25% of melancholic's weight is CLAP; without it that share sits at the prior.
    assert no_clap["melancholic"]["score"] < 95 * 0.75 + MISSING_PRIOR * 100 * 0.25 + 1


def test_calibration_is_applied_only_when_present():
    ev = {"heads": {"mood_happy": 0.9}, "mtg": {}, "dsp": {}, "clap": {}}
    plain = score_moods(ev, {"valence": 0.8})
    assert all(m["calibrated_probability"] is None for m in plain)
    cal = {"moods": {"joyful": {"a": 0.08, "b": -4.0}}, "meta": {}}
    calibrated = {m["id"]: m for m in score_moods(ev, {"valence": 0.8}, cal)}
    assert 0 < calibrated["joyful"]["calibrated_probability"] < 1
