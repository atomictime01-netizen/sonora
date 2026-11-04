"""Layers 2-3 — learned representations and classifiers.

Runs every model once over the whole recording (per patch), keeps the per-patch outputs,
and aggregates them for any time range: the whole track for global evidence, or one
timeline window for temporal evidence. Nothing here is fabricated when a model is
missing: the corresponding evidence is simply absent and reported as such.

Multi-label tag outputs (MTG-Jamendo, instruments, CLAP) are *reference-normalised*:
compared with their distribution over SONORA's reference corpus
(``model_store/reference_stats.json``, built by ``scripts/build_reference_stats.py``),
so a tag reads 0.5 when it is as active as for a typical reference track.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from ..models.essentia_onnx import EssentiaModels, essentia_mel
from ..models.registry import ESSENTIA_HEADS
from .taxonomy import mood_prompts, open_vocab_prompts

BINARY_HEADS = ["mood_happy", "mood_sad", "mood_aggressive", "mood_relaxed", "mood_party", "mood_acoustic",
                "mood_electronic", "danceability", "voice_instrumental", "timbre", "tonal_atonal"]

DEFAULT_TAG_BASELINE = 0.04   # used only when no reference statistics exist
DEFAULT_TAG_SPREAD = 1.0


def _logit(p: np.ndarray | float) -> np.ndarray | float:
    p = np.clip(p, 1e-4, 1 - 1e-4)
    return np.log(p / (1 - p))


def load_reference(model_dir: Path) -> dict | None:
    path = Path(model_dir) / "reference_stats.json"
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


@dataclass
class LearnedOutputs:
    available: dict[str, bool]
    effnet_times: np.ndarray | None = None
    effnet_emb: np.ndarray | None = None
    discogs: np.ndarray | None = None
    discogs_labels: list[str] = field(default_factory=list)
    heads: dict[str, np.ndarray] = field(default_factory=dict)          # name -> (n,) positive prob
    engagement: np.ndarray | None = None
    approachability: np.ndarray | None = None
    mtg: np.ndarray | None = None
    mtg_labels: list[str] = field(default_factory=list)
    instr: np.ndarray | None = None
    instr_labels: list[str] = field(default_factory=list)
    musicnn_times: np.ndarray | None = None
    msd: np.ndarray | None = None
    msd_labels: list[str] = field(default_factory=list)
    va: dict[str, np.ndarray] = field(default_factory=dict)             # model -> (n, 2) [valence, arousal]
    clap_times: np.ndarray | None = None
    clap_emb: np.ndarray | None = None
    clap_concepts: dict[str, np.ndarray] = field(default_factory=dict)  # concept -> text embedding
    model_cards: list[dict] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)


def run_models(y16: np.ndarray, models: EssentiaModels | None, mode: str, ctx, clap_engine=None,
               y48: np.ndarray | None = None, reference: dict | None = None) -> LearnedOutputs:
    out = LearnedOutputs(available={"essentia": False, "musicnn": False, "clap": False})
    if models is None or not models.embeddings_available:
        out.notes.append("Essentia models are not installed; dimensions and moods use signal measurements only.")
        ctx.skip("embeddings", "Models not installed")
        ctx.skip("emotion_models", "Models not installed")
    else:
        ctx.start("embeddings", "Computing Essentia mel bands")
        mel = essentia_mel(y16)
        ctx.progress("embeddings", 0.1, "EfficientNet (Discogs) embeddings")
        hop = 62 if mode == "deep" else 128
        eff = models.embed("effnet", mel, hop=hop, progress=lambda f: ctx.progress("embeddings", 0.1 + 0.6 * f))
        out.effnet_times, out.effnet_emb = eff.times, eff.embeddings
        out.discogs, out.discogs_labels = eff.activations, eff.labels
        ctx.progress("embeddings", 0.75, "Mood, instrument and voice classifiers")
        for name in BINARY_HEADS:
            if models.head_available(name):
                out.heads[name] = models.positive_probability(name, eff.embeddings)
        for name, attr in (("engagement", "engagement"), ("approachability", "approachability")):
            if models.head_available(name):
                values, _ = models.head(name, eff.embeddings)
                setattr(out, attr, values[:, 0])
        if models.head_available("mtg_moodtheme"):
            out.mtg, out.mtg_labels = models.head("mtg_moodtheme", eff.embeddings)
        if models.head_available("mtg_instrument"):
            out.instr, out.instr_labels = models.head("mtg_instrument", eff.embeddings)
        out.available["essentia"] = True
        ctx.done("embeddings", f"{len(eff.times)} patches")

        ctx.start("emotion_models", "MusiCNN embeddings")
        mhop = 93 if mode == "deep" else 187
        mus = models.embed("musicnn", mel, hop=mhop, progress=lambda f: ctx.progress("emotion_models", 0.85 * f))
        out.musicnn_times, out.msd, out.msd_labels = mus.times, mus.activations, mus.labels
        for name in ("deam", "emomusic"):
            if models.head_available(name):
                values, labels = models.head(name, mus.embeddings)
                vi, ai = labels.index("valence"), labels.index("arousal")
                out.va[name] = np.stack([values[:, vi], values[:, ai]], axis=1)
        out.available["musicnn"] = True
        ctx.done("emotion_models", f"{len(mus.times)} patches")
        del mel
        out.model_cards = [models.model_card(n) for n in ["effnet", "musicnn", *ESSENTIA_HEADS.keys()]
                           if (n in ("effnet", "musicnn")) or models.head_available(n)]

    if mode == "deep":
        if clap_engine is None or not clap_engine.installed():
            ctx.skip("clap", "CLAP not installed")
            out.notes.append("CLAP is not installed, so open-vocabulary mood similarity is unavailable.")
        else:
            try:
                ctx.start("clap", "Loading CLAP audio-text model")
                clap_engine.load()
                duration = len(y48) / 48000 if y48 is not None else 0
                hop_s = 10.0 if duration > 150 else 5.0
                ctx.progress("clap", 0.05, "Embedding audio windows")
                emb, times = clap_engine.audio_embeddings(y48, hop_s=hop_s,
                                                          progress=lambda f: ctx.progress("clap", 0.05 + 0.85 * f))
                ctx.progress("clap", 0.92, "Embedding mood descriptors")
                concepts = {**mood_prompts(), **open_vocab_prompts()}
                out.clap_concepts = clap_engine.prompt_embeddings(concepts)
                out.clap_emb, out.clap_times = emb, times
                out.available["clap"] = True
                ctx.done("clap", f"{len(times)} windows")
            except Exception as exc:  # noqa: BLE001 - report and continue without CLAP
                ctx.fail("clap", f"CLAP failed: {exc}")
                out.notes.append(f"CLAP inference failed ({type(exc).__name__}); mood evidence excludes CLAP.")
    return out


# ---------------------------------------------------------------------------
# Aggregation
# ---------------------------------------------------------------------------

def _select(times: np.ndarray | None, t0: float, t1: float) -> np.ndarray | None:
    if times is None or len(times) == 0:
        return None
    sel = np.nonzero((times >= t0) & (times < t1))[0]
    if sel.size == 0:
        centre = (t0 + t1) / 2
        sel = np.array([int(np.argmin(np.abs(times - centre)))])
    return sel


def _tag_strength(act: np.ndarray, labels: list[str], ref: dict | None) -> dict[str, float]:
    out = {}
    lg = _logit(act)
    for i, tag in enumerate(labels):
        stats = (ref or {}).get(tag)
        if stats:
            med, spread = stats["median_logit"], max(stats["spread"], 0.6)
        else:
            med, spread = float(_logit(DEFAULT_TAG_BASELINE)), DEFAULT_TAG_SPREAD
        out[tag] = float(1 / (1 + math.exp(-(lg[i] - med) / spread)))
    return out


def clap_affinities(lo: LearnedOutputs, sel: np.ndarray | None, reference: dict | None) -> tuple[dict, dict]:
    """Return (affinity 0-1 per concept, raw cosine similarity per concept)."""
    if lo.clap_emb is None or not lo.clap_concepts or sel is None:
        return {}, {}
    a = lo.clap_emb[sel].mean(axis=0)
    a = a / (np.linalg.norm(a) + 1e-9)
    names = list(lo.clap_concepts.keys())
    T = np.stack([lo.clap_concepts[n] for n in names])
    sims = T @ a
    mu, sd = float(sims.mean()), float(sims.std() + 1e-6)
    ref = (reference or {}).get("clap", {})
    aff = {}
    for n, s in zip(names, sims):
        z_within = (s - mu) / sd
        r = ref.get(n)
        if r:
            z_ref = (s - r["mean"]) / max(r["std"], 0.015)
            z = 0.55 * z_within + 0.55 * z_ref
        else:
            z = z_within
        aff[n] = float(1 / (1 + math.exp(-z)))
    return aff, {n: float(s) for n, s in zip(names, sims)}


def aggregate(lo: LearnedOutputs, t0: float, t1: float, reference: dict | None) -> dict:
    """Evidence dictionary for the time range [t0, t1)."""
    ev: dict = {"heads": {}, "mtg": {}, "mtg_raw": {}, "instr": {}, "instr_raw": {}, "msd_raw": {}, "va": {},
                "clap": {}, "clap_raw": {}, "engagement": None, "approachability": None, "voice_fraction": None}
    sel = _select(lo.effnet_times, t0, t1)
    if sel is not None:
        for name, p in lo.heads.items():
            ev["heads"][name] = float(p[sel].mean())
        if "voice_instrumental" in lo.heads:
            p_voice = 1 - lo.heads["voice_instrumental"][sel]
            ev["voice_fraction"] = float((p_voice > 0.5).mean())
            voiced = p_voice[p_voice > 0.5]
            ev["voice_prominence"] = float(voiced.mean()) if voiced.size else 0.0
        if lo.engagement is not None:
            ev["engagement"] = float(lo.engagement[sel].mean())
        if lo.approachability is not None:
            ev["approachability"] = float(lo.approachability[sel].mean())
        if lo.mtg is not None:
            act = lo.mtg[sel].mean(axis=0)
            ev["mtg_raw"] = {t: float(v) for t, v in zip(lo.mtg_labels, act)}
            ev["mtg"] = _tag_strength(act, lo.mtg_labels, (reference or {}).get("mtg"))
        if lo.instr is not None:
            act = lo.instr[sel].mean(axis=0)
            ev["instr_raw"] = {t: float(v) for t, v in zip(lo.instr_labels, act)}
            ev["instr"] = _tag_strength(act, lo.instr_labels, (reference or {}).get("instr"))
    msel = _select(lo.musicnn_times, t0, t1)
    if msel is not None:
        if lo.msd is not None:
            ev["msd_raw"] = {t: float(v) for t, v in zip(lo.msd_labels, lo.msd[msel].mean(axis=0))}
        per_model = {}
        for name, vals in lo.va.items():
            v = vals[msel].mean(axis=0)
            per_model[name] = {"valence": float(v[0]), "arousal": float(v[1])}
        if per_model:
            ev["va"] = {
                "valence": float(np.mean([m["valence"] for m in per_model.values()])),
                "arousal": float(np.mean([m["arousal"] for m in per_model.values()])),
                "per_model": per_model,
            }
    csel = _select(lo.clap_times, t0, t1)
    ev["clap"], ev["clap_raw"] = clap_affinities(lo, csel, reference)
    return ev


def embedding_self_similarity(lo: LearnedOutputs, block_s: float = 10.0) -> float | None:
    """Mean cosine similarity between 10 s blocks of EffNet embeddings (high = repetitive)."""
    if lo.effnet_emb is None or lo.effnet_times is None or len(lo.effnet_times) < 4:
        return None
    end = float(lo.effnet_times.max()) + 1
    blocks = []
    for t in np.arange(0, end, block_s):
        sel = (lo.effnet_times >= t) & (lo.effnet_times < t + block_s)
        if sel.any():
            v = lo.effnet_emb[sel].mean(axis=0)
            blocks.append(v / (np.linalg.norm(v) + 1e-9))
    if len(blocks) < 2:
        return None
    B = np.stack(blocks)
    S = B @ B.T
    off = S[~np.eye(len(B), dtype=bool)]
    return float(off.mean())


def embedding_novelty(lo: LearnedOutputs, step_s: float = 1.0, context_s: float = 6.0) -> tuple[np.ndarray, np.ndarray] | None:
    """Cosine distance between the embedding context before and after each time step (timbre change)."""
    if lo.effnet_emb is None or lo.effnet_times is None or len(lo.effnet_times) < 8:
        return None
    t_end = float(lo.effnet_times.max())
    times = np.arange(context_s, t_end - context_s + 1e-6, step_s)
    nov = []
    for t in times:
        before = lo.effnet_emb[(lo.effnet_times >= t - context_s) & (lo.effnet_times < t)]
        after = lo.effnet_emb[(lo.effnet_times >= t) & (lo.effnet_times < t + context_s)]
        if len(before) == 0 or len(after) == 0:
            nov.append(0.0)
            continue
        a, b = before.mean(axis=0), after.mean(axis=0)
        nov.append(1 - float(a @ b / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-9)))
    return times, np.array(nov)


def top_styles(lo: LearnedOutputs, n: int = 5) -> list[dict]:
    if lo.discogs is None or not lo.discogs_labels:
        return []
    mean = lo.discogs.mean(axis=0)
    idx = np.argsort(-mean)[:n]
    out = []
    for i in idx:
        label = lo.discogs_labels[i]
        genre, _, style = label.partition("---")
        out.append({"genre": genre, "style": style or genre, "activation": round(float(mean[i]), 4)})
    return out


def instrumentation(lo: LearnedOutputs, ev: dict, n: int = 8) -> list[dict]:
    raw, strength = ev.get("instr_raw") or {}, ev.get("instr") or {}
    items = [{"instrument": k, "activation": round(v, 4), "relative_strength": round(strength.get(k, 0.0) * 100, 1)}
             for k, v in raw.items()]
    items.sort(key=lambda r: -r["activation"])
    return items[:n]
