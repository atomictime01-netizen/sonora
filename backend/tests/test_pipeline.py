"""End-to-end pipeline on synthetic audio, plus everything that consumes a result."""

import json

import pytest

from sonora.analysis.compare import compare
from sonora.analysis.context import AnalysisContext, Cancelled
from sonora.analysis.pipeline import run_analysis, stages_for
from sonora.audio.io import probe
from sonora.config import settings
from sonora.export import CSV_KINDS, to_csv, to_html_report
from sonora.llm import local_ask
from sonora.models.essentia_onnx import EssentiaModels


def _engines():
    ess = EssentiaModels(settings.model_dir, 2)
    return {"settings": settings, "essentia": ess if ess.embeddings_available else None, "clap": None}


@pytest.fixture(scope="module")
def results(groove_wav, quiet_wav, tmp_path_factory):
    out = {}
    for name, path in (("groove", groove_wav), ("quiet", quiet_wav)):
        d = tmp_path_factory.mktemp(name)
        ctx = AnalysisContext(stages=stages_for("deep", False))
        out[name] = run_analysis(name, path, d, probe(path), "deep", {"display_name": path.name, "use_llm": False}, _engines(), ctx)
        out[name + "_dir"] = d
    return out


def test_result_shape(results):
    r = results["groove"]
    assert set(r["scores"]) == {"energy", "danceability", "valence", "acousticness", "instrumentalness", "emotional_intensity"}
    for s in r["scores"].values():
        assert 0 <= s["value"] <= 100 and 0 <= s["confidence"] <= 1 and s["explanation"]
    assert len(r["moods"]) == 32
    assert r["timeline"]["windows"] and r["visuals"]["stft"]["frames"] > 0
    assert (results["groove_dir"] / "result.json").exists()
    json.dumps(r)  # serialisable


def test_measurements_are_right(results):
    fp = results["groove"]["fingerprint"]
    bpm = fp["bpm"]
    assert min(abs(bpm - 120), abs(bpm - 60), abs(bpm - 240)) < 4, bpm
    assert fp["key"] in ("A minor", "C major")  # A–C–E pad


def test_contrast_between_tracks(results):
    g, q = results["groove"]["scores"], results["quiet"]["scores"]
    assert g["energy"]["value"] > q["energy"]["value"]
    assert g["danceability"]["value"] > q["danceability"]["value"]


def test_cancellation_is_cooperative(groove_wav, tmp_path):
    ctx = AnalysisContext(stages=stages_for("quick", False))
    ctx.cancel_event.set()
    with pytest.raises(Cancelled):
        run_analysis("c", groove_wav, tmp_path, probe(groove_wav), "quick", {}, _engines(), ctx)


def test_exports(results):
    r = results["groove"]
    for kind in CSV_KINDS:
        assert to_csv(r, kind).count("\n") >= 1
    html = to_html_report(r)
    assert "<svg" in html and "SONORA" in html and "<script" not in html


def test_local_ask_is_grounded(results):
    r = results["groove"]
    ans = local_ask.answer(r, "What is the tempo?")
    assert f"{r['fingerprint']['bpm']:.0f} BPM" in ans["answer"]
    ans = local_ask.answer(r, "Why is the danceability score low?")
    assert ans["intent"] == "dimension:danceability"
    assert f"{r['scores']['danceability']['value']:.0f}/100" in ans["answer"]
    ans = local_ask.answer(r, "Is this track more melancholic or nostalgic?")
    assert ans["intent"] == "mood_comparison"
    ans = local_ask.answer(r, "What are the biggest differences between the first and second half?")
    assert ans["intent"] == "half_comparison"


def test_compare(results):
    c = compare([results["groove"], results["quiet"]])
    assert [t["letter"] for t in c["tracks"]] == ["A", "B"]
    assert c["differences"] and any("energetic" in d["text"] or "danceable" in d["text"] for d in c["differences"])


def test_llm_context_handles_partial_result(results):
    """The AI explanation runs before the result's metadata exists (regression)."""
    from sonora.llm.context import build_context

    partial = {k: v for k, v in results["groove"].items() if k not in ("analysis", "engine", "visuals", "disclosures")}
    text = build_context(partial)
    assert "ANALYSIS DATA" in text and len(text) > 1000
