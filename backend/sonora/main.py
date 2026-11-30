"""SONORA HTTP API (FastAPI).

Run:  uvicorn sonora.main:app --host 127.0.0.1 --port 8000
The server binds to localhost by default; uploaded audio is only served back to the
browser that runs the SONORA frontend and is never exposed publicly.

With SONORA_PUBLIC=true (a hosted instance shared by many visitors) every request carries a
random per-browser client key (X-Sonora-Client). Visitors only see their own analyses, there
is no shared library, audio is deleted shortly after analysis, and results expire; each
visitor's library lives in their own browser and can be restored to the server on demand.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import io
import logging
import re
import shutil
import threading
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from pathlib import Path

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from . import ENGINE_VERSION, __version__
from .analysis.compare import compare
from .analysis.pipeline import MODE_DESCRIPTIONS
from .audio.io import ALLOWED_EXTENSIONS, AudioError, check_extension_and_magic, make_playback_copy, probe
from .config import settings
from .export import CSV_KINDS, to_csv, to_html_report
from . import gdlevels
from .jobs import JobManager, result_path
from .llm import local_ask
from .models.clap import ClapEngine, load_embeddings
from .models.essentia_onnx import EssentiaModels
from .models.registry import CLAP_INFO, ESSENTIA_LICENSE, EVALUATED_NOT_SHIPPED
from .storage import Store

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("sonora")

MEDIA_TYPES = {".mp3": "audio/mpeg", ".wav": "audio/wav", ".flac": "audio/flac", ".m4a": "audio/mp4",
               ".aac": "audio/aac", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg"}
VISUAL_KINDS = {"stft", "mel", "cqt", "chroma"}


class State:
    store: Store
    jobs: JobManager
    engines: dict
    rate: dict[str, deque] = defaultdict(deque)


state = State()


def _cleanup_loop() -> None:
    while True:
        try:
            res = state.store.cleanup()
            if any(res.values()):
                log.info("cleanup: %s", res)
        except Exception as exc:  # noqa: BLE001
            log.warning("cleanup failed: %s", exc)
        time.sleep(120 if settings.public_mode else 600)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    state.store = Store(settings)
    state.engines = {
        "settings": settings,
        "essentia": EssentiaModels(settings.model_dir, settings.compute_threads) if settings.enable_essentia else None,
        "clap": ClapEngine(settings.clap_model_id, settings.model_dir, settings.compute_threads) if settings.enable_clap else None,
    }
    # Analyses interrupted by a restart cannot resume; mark them so the UI can offer re-analysis.
    for rec in state.store.list(include_ephemeral=True, limit=1000):
        if rec["status"] in ("queued", "running"):
            state.store.update(rec["id"], status="failed", error="Interrupted by a server restart")
    # Analyses run in a separate worker process (see jobs.py); this process stays responsive.
    state.jobs = JobManager(state.store, settings)
    threading.Thread(target=_cleanup_loop, name="sonora-cleanup", daemon=True).start()
    yield
    state.jobs.shutdown()


app = FastAPI(title="SONORA API", version=__version__, lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_origin_regex=settings.cors_origin_regex,
                   allow_methods=["*"], allow_headers=["*"], expose_headers=["Content-Disposition"], max_age=3600)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("X-Frame-Options", "DENY")
    return response


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

CLIENT_KEY = re.compile(r"^[0-9a-f]{32,64}$")


def _client_ip(request: Request) -> str:
    if settings.trust_proxy:
        fwd = request.headers.get("x-forwarded-for", "")
        if fwd:
            return fwd.split(",")[0].strip()
    return request.client.host if request.client else "local"


def _owner(request: Request) -> str | None:
    """Public mode: the visitor's identity is a random key their browser generated. Only its
    hash is stored. Local single-user mode has no owners (returns None)."""
    if not settings.public_mode:
        return None
    key = request.headers.get("x-sonora-client", "").strip().lower()
    if not CLIENT_KEY.match(key):
        raise HTTPException(401, "Missing client key. Reload the page.")
    return hashlib.sha256(key.encode()).hexdigest()[:40]


def _limit(request: Request, bucket: str, per_hour: int) -> None:
    key = f"{bucket}:{_client_ip(request)}"
    q = state.rate[key]
    now = time.time()
    while q and now - q[0] > 3600:
        q.popleft()
    if len(q) >= per_hour:
        raise HTTPException(429, f"Rate limit reached ({per_hour} per hour). Try again later.")
    q.append(now)


def _record(request: Request, analysis_id: str) -> dict:
    if not Store.valid_id(analysis_id):
        raise HTTPException(404, "Analysis not found")
    rec = state.store.get(analysis_id)
    owner = _owner(request)
    # Someone else's analysis is indistinguishable from a missing one.
    if rec is None or (owner is not None and rec.get("owner") != owner):
        raise HTTPException(404, "Analysis not found")
    return rec


def _load_result(request: Request, analysis_id: str) -> dict:
    _record(request, analysis_id)
    path = result_path(state.store, analysis_id)
    if not path.exists():
        raise HTTPException(409, "Analysis is not complete yet")
    return json.loads(path.read_text(encoding="utf-8"))


def _gzip(request: Request, body: bytes, media_type: str, headers: dict | None = None) -> Response:
    headers = dict(headers or {})
    headers["Cache-Control"] = "private, no-cache"
    headers["Vary"] = "Accept-Encoding"
    if "gzip" in request.headers.get("accept-encoding", "") and len(body) > 1024:
        headers["Content-Encoding"] = "gzip"
        body = gzip.compress(body, compresslevel=5)
    return Response(content=body, media_type=media_type, headers=headers)


def _check_active(owner: str | None) -> None:
    """Public mode: one visitor cannot fill the shared queue."""
    if owner is None:
        return
    active = [r for r in state.store.list(include_ephemeral=True, limit=50, owner=owner) if r["status"] in ("queued", "running")]
    if len(active) >= settings.max_active_per_client:
        raise HTTPException(429, f"You already have {len(active)} analyses in progress. Wait for one to finish.")


def _public(rec: dict) -> dict:
    job = state.jobs.active_for(rec["id"])
    return {
        "id": rec["id"], "status": rec["status"], "mode": rec["mode"], "title": rec["title"], "artist": rec["artist"],
        "filename": rec["filename"], "duration": rec["duration"], "format": rec["format"], "size_bytes": rec["size_bytes"],
        "created_at": rec["created_at"], "updated_at": rec["updated_at"], "retained": rec["retained"],
        "summary": rec["summary"], "error": rec["error"], "job_id": job.id if job else rec.get("job_id"),
        "engine_version": rec["engine_version"], "stale_engine": bool(rec["engine_version"]) and rec["engine_version"] != ENGINE_VERSION,
        "probe": rec["probe"],
        "has_audio": bool(rec.get("playback_file")),
    }


# ---------------------------------------------------------------------------
# system
# ---------------------------------------------------------------------------

@app.get("/api/health")
def health():
    ess = state.engines.get("essentia")
    clap = state.engines.get("clap")
    return {
        "status": "ok", "version": __version__, "engine": ENGINE_VERSION,
        "warm": state.jobs.worker_ready, "warm_error": state.jobs.worker_warm_error,
        "models": {
            "essentia": bool(ess and ess.embeddings_available),
            "clap": bool(clap and clap.installed()),
            "clap_loaded": bool(clap and clap.loaded),
            "llm": settings.llm_configured,
            "llm_label": settings.llm_label,
            "remote_audio_llm": bool(settings.remote_audio_llm_url),
        },
    }


@app.get("/api/system")
def system():
    ess: EssentiaModels | None = state.engines.get("essentia")
    clap: ClapEngine | None = state.engines.get("clap")
    cards = []
    if ess and ess.embeddings_available:
        from .models.registry import EMBEDDING_MODELS, ESSENTIA_HEADS

        cards = [ess.model_card(n) for n in [*EMBEDDING_MODELS, *ESSENTIA_HEADS] if n in EMBEDDING_MODELS or ess.head_available(n)]
    return {
        **health(),
        "modes": MODE_DESCRIPTIONS,
        "limits": {"max_upload_mb": settings.max_upload_mb, "max_duration_s": settings.max_duration_s,
                   "min_duration_s": settings.min_duration_s, "formats": sorted(ALLOWED_EXTENSIONS),
                   "uploads_per_hour": settings.uploads_per_hour},
        "essentia": {"license": ESSENTIA_LICENSE, "cards": cards, "status": ess.status() if ess else {}},
        "clap": {**CLAP_INFO, **(clap.info() if clap else {"installed": False})},
        "llm": {"configured": settings.llm_configured, "provider": settings.llm_provider, "label": settings.llm_label,
                "recipient": settings.llm_recipient, "model": settings.llm_model if settings.llm_configured else None,
                "effort": settings.llm_effort,
                "data_sent": "Derived analysis numbers and labels only. Audio is never sent."},
        "remote_audio_llm": {"configured": bool(settings.remote_audio_llm_url), "model": settings.remote_audio_llm_model},
        "evaluated_not_shipped": EVALUATED_NOT_SHIPPED,
        "methodology": _methodology(),
        "public": settings.public_mode,
        "storage": _storage_info(),
        "privacy": _PUBLIC_PRIVACY() if settings.public_mode else [
            "Audio is decoded and analysed on this machine; the server listens on localhost only by default.",
            "Uploaded files are stored under the data folder shown here and are never published.",
            "With history off, analyses (audio included) are deleted automatically after the retention window.",
            f"AI explanations and Ask SONORA send only derived numbers (never audio) to {settings.llm_recipient}; switch them off per analysis or with SONORA_LLM_PROVIDER=none.",
        ],
    }


def _storage_info() -> dict:
    if settings.public_mode:
        return {"analyses": 0, "bytes": 0, "location": "your browser", "ephemeral_ttl_minutes": settings.ephemeral_ttl_minutes,
                "audio_retention_minutes": settings.audio_retention_minutes, "history_enabled": False}
    return {**state.store.usage(), "ephemeral_ttl_minutes": settings.ephemeral_ttl_minutes,
            "history_enabled": state.store.get_setting("history_enabled", settings.history_enabled_default)}


def _PUBLIC_PRIVACY() -> list[str]:
    hours = max(1, round(settings.ephemeral_ttl_minutes / 60))
    return [
        "Your library (audio, results and visuals) is stored only in this browser. Clearing this site's data removes it.",
        f"Uploaded audio is analysed on the SONORA server and deleted from it about {settings.audio_retention_minutes} minutes after the analysis finishes.",
        f"Results stay on the server for up to {hours} h so Ask SONORA and exports work, then are deleted; your browser sends them back when needed.",
        "Each browser has its own random key; nobody else can list or open your analyses.",
        f"AI explanations and Ask SONORA send only derived numbers (never audio) to {settings.llm_recipient}.",
    ]


def _methodology() -> dict:
    """The live scoring recipe, read from the same code that scores (cannot drift from it)."""
    from .analysis.scores import COMPONENT_BUILDERS, DIMENSION_INFO, NORMS
    from .analysis.taxonomy import MOODS, OPEN_VOCABULARY

    empty = {"dsp": {}, "raw": {}, "heads": {}, "mtg": {}, "va": {}}
    dims = {}
    for key, builder in COMPONENT_BUILDERS.items():
        comps = builder(empty, False)
        total = sum(c.weight for c in comps) or 1
        dims[key] = {
            "label": DIMENSION_INFO[key]["label"],
            "description": DIMENSION_INFO[key]["short"],
            "nature": DIMENSION_INFO[key]["nature"],
            "bands": [label for _, label in DIMENSION_INFO[key]["bands"]],
            "components": [{"label": c.label, "source": c.source, "weight": round(c.weight / total, 3), "reliability": c.reliability}
                           for c in comps],
        }
    return {
        "dimensions": dims,
        "moods": [{"id": m["id"], "name": m["name"], "group": m["group"], "description": m["description"],
                   "evidence": m["evidence"], "prompts": m["prompts"]} for m in MOODS],
        "open_vocabulary": OPEN_VOCABULARY,
        "norms": {k: list(v) for k, v in NORMS.items()},
    }


class SettingsIn(BaseModel):
    history_enabled: bool | None = None


@app.put("/api/settings")
def put_settings(request: Request, body: SettingsIn):
    if settings.public_mode:
        raise HTTPException(403, "History lives in your browser on this server.")
    if body.history_enabled is not None:
        state.store.set_setting("history_enabled", body.history_enabled)
    return {"history_enabled": state.store.get_setting("history_enabled", settings.history_enabled_default)}


@app.post("/api/maintenance/cleanup")
def run_cleanup():
    if settings.public_mode:
        raise HTTPException(403, "Not available on a public server.")
    return state.store.cleanup()


# ---------------------------------------------------------------------------
# analyses
# ---------------------------------------------------------------------------

@app.post("/api/analyses")
async def create_analysis(request: Request, file: UploadFile = File(...), mode: str = Form("quick"),
                          retain: str | None = Form(None), use_llm: str = Form("true"), reuse: str = Form("true"),
                          use_remote_audio_llm: str = Form("false")):
    _limit(request, "upload", settings.uploads_per_hour)
    owner = _owner(request)
    if mode not in ("quick", "deep"):
        raise HTTPException(400, "mode must be 'quick' or 'deep'")
    _check_active(owner)
    max_bytes = settings.max_upload_mb * 1024 * 1024
    length = request.headers.get("content-length")
    if length and length.isdigit() and int(length) > max_bytes + 1024 * 1024:
        raise HTTPException(413, f"File is larger than the {settings.max_upload_mb} MB limit.")
    name = Path(file.filename or "upload").name[:200]
    ext = Path(name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(415, f"Unsupported file type '{ext or 'none'}'. Supported: MP3, WAV, FLAC, M4A, AAC, OGG/Opus.")
    tmp = settings.tmp_dir / f"{Store.new_id()}{ext}"
    sha = hashlib.sha256()
    size = 0
    try:
        with open(tmp, "wb") as fh:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > max_bytes:
                    raise HTTPException(413, f"File is larger than the {settings.max_upload_mb} MB limit.")
                sha.update(chunk)
                fh.write(chunk)
        if size == 0:
            raise HTTPException(400, "The uploaded file is empty.")
        try:
            check_extension_and_magic(tmp, name)
            info = await run_in_threadpool(probe, tmp)
        except AudioError as exc:
            raise HTTPException(415, str(exc)) from exc
        if info.duration and info.duration > settings.max_duration_s:
            raise HTTPException(413, f"Recording is {info.duration / 60:.1f} min long; the limit is {settings.max_duration_s / 60:.0f} min "
                                     "(configurable with SONORA_MAX_DURATION_S).")
        if info.duration and info.duration < settings.min_duration_s:
            raise HTTPException(400, f"Recording is too short ({info.duration:.1f} s).")
        digest = sha.hexdigest()
        if reuse.lower() == "true" and use_remote_audio_llm.lower() != "true":
            cached = state.store.find_cached(digest, mode, ENGINE_VERSION, owner=owner)
            if cached:
                return {"analysis_id": cached["id"], "job_id": None, "cached": True}
        analysis_id = Store.new_id()
        out = state.store.dir_for(analysis_id)
        out.mkdir(parents=True)
        audio_file = f"original{ext}"
        shutil.move(str(tmp), out / audio_file)
        try:
            playback = await run_in_threadpool(make_playback_copy, out / audio_file, out, info)
        except AudioError as exc:
            shutil.rmtree(out, ignore_errors=True)
            raise HTTPException(415, str(exc)) from exc
        retained = (retain.lower() == "true") if retain is not None else bool(
            state.store.get_setting("history_enabled", settings.history_enabled_default))
        if owner is not None:
            retained = False  # public mode: the server copy is temporary; the browser keeps the library
        state.store.create(
            id=analysis_id, status="queued", mode=mode, title=info.tags.get("title") or Path(name).stem,
            artist=info.tags.get("artist"), filename=name, duration=info.duration, format=ext.lstrip("."),
            size_bytes=size, sha256=digest, retained=int(retained), engine_version=ENGINE_VERSION,
            audio_file=audio_file, playback_file=playback.name, probe_json=json.dumps(info.to_dict()), owner=owner,
        )
        job = state.jobs.submit(analysis_id, mode, {"display_name": name, "sha256": digest, "use_llm": use_llm.lower() == "true",
                                                    "use_remote_audio_llm": use_remote_audio_llm.lower() == "true"})
        return {"analysis_id": analysis_id, "job_id": job.id, "cached": False}
    finally:
        tmp.unlink(missing_ok=True)
        await file.close()


@app.get("/api/analyses")
def list_analyses(request: Request, all: bool = False):
    owner = _owner(request)
    rows = state.store.list(include_ephemeral=all or owner is not None, owner=owner)
    return {"analyses": [_public(r) for r in rows]}


@app.get("/api/analyses/{analysis_id}")
def get_analysis(request: Request, analysis_id: str):
    rec = _record(request, analysis_id)
    out = _public(rec)
    job = state.jobs.active_for(analysis_id)
    out["job"] = state.jobs.get(job.id) if job else None
    return out


@app.get("/api/analyses/{analysis_id}/result")
def get_result(request: Request, analysis_id: str):
    _record(request, analysis_id)
    path = result_path(state.store, analysis_id)
    if not path.exists():
        raise HTTPException(409, "Analysis is not complete yet")
    return _gzip(request, path.read_bytes(), "application/json")


class PatchIn(BaseModel):
    retained: bool | None = None
    title: str | None = Field(default=None, max_length=200)


@app.patch("/api/analyses/{analysis_id}")
def patch_analysis(request: Request, analysis_id: str, body: PatchIn):
    _record(request, analysis_id)
    fields = {}
    if body.retained is not None:
        fields["retained"] = int(body.retained)
    if body.title:
        fields["title"] = body.title.strip()
    if fields:
        state.store.update(analysis_id, **fields)
    return _public(_record(request, analysis_id))


@app.delete("/api/analyses/{analysis_id}")
def delete_analysis(request: Request, analysis_id: str):
    _record(request, analysis_id)
    job = state.jobs.active_for(analysis_id)
    if job:
        state.jobs.cancel(job.id)
    state.store.delete(analysis_id)
    return {"deleted": analysis_id}


@app.delete("/api/analyses")
def delete_all(request: Request, confirm: str = ""):
    if confirm != "delete-all":
        raise HTTPException(400, "Pass confirm=delete-all to delete every analysis.")
    n = 0
    for rec in state.store.list(include_ephemeral=True, limit=10000, owner=_owner(request)):
        job = state.jobs.active_for(rec["id"])
        if job:
            state.jobs.cancel(job.id)
        state.store.delete(rec["id"])
        n += 1
    return {"deleted": n}


class ReanalyseIn(BaseModel):
    mode: str = "deep"
    use_llm: bool = True
    use_remote_audio_llm: bool = False


@app.post("/api/analyses/{analysis_id}/reanalyse")
def reanalyse(request: Request, analysis_id: str, body: ReanalyseIn):
    _limit(request, "upload", settings.uploads_per_hour)
    rec = _record(request, analysis_id)
    if body.mode not in ("quick", "deep"):
        raise HTTPException(400, "mode must be 'quick' or 'deep'")
    if state.jobs.active_for(analysis_id):
        raise HTTPException(409, "This recording is already being analysed")
    if not rec.get("audio_file") or not (state.store.dir_for(analysis_id) / rec["audio_file"]).exists():
        raise HTTPException(410, "The server no longer has this audio. Restore it first.")
    _check_active(_owner(request))
    job = state.jobs.submit(analysis_id, body.mode, {"display_name": rec["filename"], "sha256": rec["sha256"], "use_llm": body.use_llm,
                                                     "use_remote_audio_llm": body.use_remote_audio_llm})
    return {"analysis_id": analysis_id, "job_id": job.id}


@app.get("/api/analyses/{analysis_id}/audio")
def get_audio(request: Request, analysis_id: str):
    rec = _record(request, analysis_id)
    path = state.store.dir_for(analysis_id) / rec["playback_file"]
    if not path.exists():
        raise HTTPException(404, "Audio no longer available")
    return FileResponse(path, media_type=MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream"),
                        headers={"Cache-Control": "private, max-age=3600"})


@app.get("/api/analyses/{analysis_id}/visual/{kind}")
def get_visual(request: Request, analysis_id: str, kind: str):
    _record(request, analysis_id)
    if kind not in VISUAL_KINDS:
        raise HTTPException(404, "Unknown visual")
    path = state.store.dir_for(analysis_id) / "visuals" / f"{kind}.u8"
    if not path.exists():
        raise HTTPException(404, "Visual not available for this analysis mode")
    return _gzip(request, path.read_bytes(), "application/octet-stream")


@app.get("/api/analyses/{analysis_id}/clap")
def get_clap(request: Request, analysis_id: str):
    """CLAP embeddings (Deep mode), so a browser-held library can restore the descriptor probe."""
    _record(request, analysis_id)
    path = state.store.dir_for(analysis_id) / "clap.npz"
    if not path.exists():
        raise HTTPException(404, "No CLAP embeddings for this analysis")
    return Response(path.read_bytes(), media_type="application/octet-stream", headers={"Cache-Control": "private, no-cache"})


MAX_RESTORE_JSON = 16 * 1024 * 1024
MAX_RESTORE_CLAP = 8 * 1024 * 1024


def _summary_of(result: dict) -> dict:
    return {
        "scores": {k: v["value"] for k, v in result["scores"].items()},
        "moods": [m["name"] for m in result["moods"][:3]],
        "bpm": result["fingerprint"].get("bpm"),
        "key": result["fingerprint"].get("key"),
    }


async def _read_capped(upload: UploadFile, cap: int, what: str) -> bytes:
    raw = await upload.read(cap + 1)
    if len(raw) > cap:
        raise HTTPException(413, f"{what} is too large.")
    return raw


@app.post("/api/analyses/{analysis_id}/restore")
async def restore_analysis(request: Request, analysis_id: str, result: UploadFile | None = File(None),
                           clap: UploadFile | None = File(None), audio: UploadFile | None = File(None)):
    """Give the server back a copy of an analysis this browser keeps, after the server's copy expired.

    Only what is missing is written: the result (needed by Ask SONORA, exports and comparisons),
    CLAP embeddings (the descriptor probe) and the audio (re-analysis). Restored copies are
    temporary like any other analysis on a public server.
    """
    _limit(request, "restore", settings.asks_per_hour)
    if not Store.valid_id(analysis_id):
        raise HTTPException(404, "Analysis not found")
    owner = _owner(request)
    rec = state.store.get(analysis_id)
    if rec is not None and owner is not None and rec.get("owner") != owner:
        raise HTTPException(409, "This analysis id is in use.")
    if rec is not None and state.jobs.active_for(analysis_id):
        return {"restored": [], "status": rec["status"]}
    out = state.store.dir_for(analysis_id)
    out.mkdir(parents=True, exist_ok=True)
    restored: list[str] = []

    rpath = result_path(state.store, analysis_id)
    if not rpath.exists():
        if result is None:
            raise HTTPException(400, "Send the analysis result to restore it.")
        try:
            data = json.loads(await _read_capped(result, MAX_RESTORE_JSON, "The result"))
            assert isinstance(data, dict) and data.get("id") == analysis_id
            track, mode = data["track"], data["analysis"]["mode"]
            assert mode in ("quick", "deep") and isinstance(data["scores"], dict) and isinstance(data["moods"], list)
            summary = _summary_of(data)
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(400, "That is not a SONORA analysis result.") from exc
        rpath.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        fields = dict(status="complete", mode=mode, title=str(track.get("title") or "")[:200] or None,
                      artist=(str(track["artist"])[:200] if track.get("artist") else None),
                      filename=(str(track["filename"])[:200] if track.get("filename") else None),
                      duration=float(track.get("duration") or 0), format=str(track.get("container") or "")[:16] or None,
                      size_bytes=int(track.get("size_bytes") or 0), sha256=track.get("sha256"),
                      engine_version=str((data.get("engine") or {}).get("version") or "")[:40] or None,
                      summary_json=json.dumps(summary), error=None)
        if rec is None:
            state.store.create(id=analysis_id, retained=0 if owner is not None else 1, owner=owner, **fields)
        else:
            state.store.update(analysis_id, **fields)
        restored.append("result")

    cpath = out / "clap.npz"
    if clap is not None and not cpath.exists():
        raw = await _read_capped(clap, MAX_RESTORE_CLAP, "The CLAP data")
        try:
            with np.load(io.BytesIO(raw), allow_pickle=False) as z:
                assert {"global_emb", "window_embs", "centres"} <= set(z.files)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(400, "Invalid CLAP data.") from exc
        cpath.write_bytes(raw)
        restored.append("clap")

    rec = state.store.get(analysis_id)
    has_audio = bool(rec and rec.get("audio_file") and (out / rec["audio_file"]).exists())
    if audio is not None and not has_audio:
        name = Path(audio.filename or "upload").name[:200]
        ext = Path(name).suffix.lower()
        if ext not in ALLOWED_EXTENSIONS:
            raise HTTPException(415, f"Unsupported file type '{ext or 'none'}'.")
        max_bytes = settings.max_upload_mb * 1024 * 1024
        dest = out / f"original{ext}"
        size = 0
        with open(dest, "wb") as fh:
            while chunk := await audio.read(1024 * 1024):
                size += len(chunk)
                if size > max_bytes:
                    dest.unlink(missing_ok=True)
                    raise HTTPException(413, f"File is larger than the {settings.max_upload_mb} MB limit.")
                fh.write(chunk)
        try:
            check_extension_and_magic(dest, name)
            info = await run_in_threadpool(probe, dest)
            playback = await run_in_threadpool(make_playback_copy, dest, out, info)
        except AudioError as exc:
            dest.unlink(missing_ok=True)
            raise HTTPException(415, str(exc)) from exc
        state.store.update(analysis_id, audio_file=dest.name, playback_file=playback.name, probe_json=json.dumps(info.to_dict()))
        restored.append("audio")
    return {"restored": restored, "status": state.store.get(analysis_id)["status"]}


# ---------------------------------------------------------------------------
# exports
# ---------------------------------------------------------------------------

def _safe_name(result: dict) -> str:
    title = "".join(c if c.isalnum() or c in "-_ " else "_" for c in (result["track"]["title"] or "sonora"))[:60].strip() or "sonora"
    return title.replace(" ", "_")


@app.get("/api/analyses/{analysis_id}/export/json")
def export_json(request: Request, analysis_id: str):
    result = _load_result(request, analysis_id)
    body = json.dumps(result, ensure_ascii=False, indent=1).encode("utf-8")
    return _gzip(request, body, "application/json",
                 {"Content-Disposition": f'attachment; filename="{_safe_name(result)}.sonora.json"'})


@app.get("/api/analyses/{analysis_id}/export/{kind}.csv")
def export_csv(request: Request, analysis_id: str, kind: str):
    if kind not in CSV_KINDS:
        raise HTTPException(404, f"Unknown table; choose one of {', '.join(CSV_KINDS)}")
    result = _load_result(request, analysis_id)
    return Response(to_csv(result, kind), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{_safe_name(result)}.{kind}.csv"'})


@app.get("/api/analyses/{analysis_id}/report.html")
def export_report(request: Request, analysis_id: str, download: bool = False):
    result = _load_result(request, analysis_id)
    headers = {"Content-Disposition": f'attachment; filename="{_safe_name(result)}.report.html"'} if download else {}
    headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:"
    return Response(to_html_report(result), media_type="text/html; charset=utf-8", headers=headers)


# ---------------------------------------------------------------------------
# Ask SONORA, CLAP probe, comparison
# ---------------------------------------------------------------------------

_summary_locks: dict[str, threading.Lock] = defaultdict(threading.Lock)


def _write_summary(analysis_id: str) -> dict:
    """Generate the AI summary once and save it into result.json (later calls return it)."""
    path = result_path(state.store, analysis_id)
    with _summary_locks[analysis_id]:
        result = json.loads(path.read_text(encoding="utf-8"))
        if result.get("llm_explanation"):
            return result["llm_explanation"]
        from .llm.provider import write_explanation

        explanation = write_explanation(result, settings)
        result["llm_explanation"] = explanation
        llm = result.setdefault("engine", {}).setdefault("models", {}).setdefault("llm", {})
        llm.update({"used": True, "provider": settings.llm_provider, "model": explanation.get("model")})
        result.setdefault("analysis", {}).setdefault("config", {})["llm_used"] = True
        disclosure = f"Only derived numerical analysis results (never audio) were sent to {settings.llm_recipient} to write the summary."
        result["disclosures"] = [disclosure if d.startswith("No data was sent to any external AI") else d for d in result.get("disclosures", [])]
        path.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        return explanation


@app.post("/api/analyses/{analysis_id}/summary")
async def ai_summary(request: Request, analysis_id: str):
    """The AI-written summary, requested by the page after the measured results are on screen."""
    _limit(request, "ask", settings.asks_per_hour)
    _load_result(request, analysis_id)
    if not settings.llm_configured:
        raise HTTPException(400, "No AI provider is configured on this server (SONORA_LLM_PROVIDER).")
    try:
        return await run_in_threadpool(_write_summary, analysis_id)
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001 - provider errors become a retryable message
        status = getattr(getattr(exc, "response", None), "status_code", None)
        log.warning("summary failed for %s: %s", analysis_id, exc)
        raise HTTPException(502, f"The AI summary could not be written ({type(exc).__name__}{f' {status}' if status else ''}). Try again.") from exc


class AskIn(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    history: list[dict] = Field(default_factory=list, max_length=20)
    engine: str = "auto"  # auto | local | claude


def _sse(event: dict) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"


@app.post("/api/analyses/{analysis_id}/ask")
def ask(request: Request, analysis_id: str, body: AskIn):
    _limit(request, "ask", settings.asks_per_hour)
    result = _load_result(request, analysis_id)
    use_claude = body.engine in ("claude", "ai") or (body.engine == "auto" and settings.llm_configured)
    if use_claude and not settings.llm_configured:
        raise HTTPException(400, "No AI provider is configured on this server (SONORA_LLM_PROVIDER).")

    def stream():
        if use_claude:
            from .llm.provider import ask_stream

            failed = False
            for event in ask_stream(result, body.question, body.history, settings):
                if event["type"] == "error":
                    failed = True
                    yield _sse({"type": "notice", "text": event["error"] + " Falling back to SONORA's local engine."})
                    break
                yield _sse(event)
            if not failed:
                return
        ans = local_ask.answer(result, body.question)
        yield _sse({"type": "text", "text": ans["answer"]})
        yield _sse({"type": "done", "source": "local", "intent": ans["intent"]})

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


class ProbeIn(BaseModel):
    text: str = Field(min_length=2, max_length=120)


@app.post("/api/analyses/{analysis_id}/probe")
def clap_probe(request: Request, analysis_id: str, body: ProbeIn):
    """Zero-shot: how well does an arbitrary phrase describe this recording (CLAP)?"""
    _record(request, analysis_id)
    clap: ClapEngine | None = state.engines.get("clap")
    emb = load_embeddings(state.store.dir_for(analysis_id) / "clap.npz")
    if clap is None or not clap.installed():
        raise HTTPException(400, "CLAP is not installed on this server.")
    if emb is None:
        raise HTTPException(409, "Run a Deep analysis first — CLAP embeddings are only computed in Deep mode.")
    from .analysis.taxonomy import mood_prompts, open_vocab_prompts

    phrase = body.text.strip()
    prompts = [phrase, f"{phrase} music", f"this music sounds {phrase}"]
    concept = clap.prompt_embeddings({"__probe__": prompts})["__probe__"]
    refs = clap.prompt_embeddings({**mood_prompts(), **open_vocab_prompts()})
    g = emb["global_emb"] / (np.linalg.norm(emb["global_emb"]) + 1e-9)
    sim = float(concept @ g)
    ref_sims = np.array([v @ g for v in refs.values()])
    percentile = float((ref_sims < sim).mean() * 100)
    windows = emb["window_embs"] / (np.linalg.norm(emb["window_embs"], axis=1, keepdims=True) + 1e-9)
    curve = windows @ concept
    return {
        "text": phrase, "cosine": round(sim, 4),
        "relative_affinity": round(float(1 / (1 + np.exp(-(sim - ref_sims.mean()) / (ref_sims.std() + 1e-6)))) * 100, 1),
        "percentile_among_descriptors": round(percentile, 1),
        "timeline": {"times": [round(float(t), 2) for t in emb["centres"]], "cosine": [round(float(c), 4) for c in curve]},
        "semantics": "CLAP cosine similarity compared with SONORA's 86 built-in descriptors for this same recording. Not a probability.",
    }


class CompareIn(BaseModel):
    ids: list[str] = Field(min_length=2, max_length=4)
    llm: bool = False


@app.post("/api/compare")
async def compare_tracks(request: Request, body: CompareIn):
    results = [_load_result(request, i) for i in dict.fromkeys(body.ids)]
    if len(results) < 2:
        raise HTTPException(400, "Choose at least two different analyses")
    out = compare(results)
    out["llm_summary"] = None
    if body.llm and settings.llm_configured:
        from .llm.provider import compare_summary

        try:
            out["llm_summary"] = await run_in_threadpool(compare_summary, results, [d["text"] for d in out["differences"]], settings)
            out["llm_model"] = f"{settings.llm_label} · {settings.llm_model}"
        except Exception as exc:  # noqa: BLE001
            status = getattr(getattr(exc, "response", None), "status_code", None)
            out["llm_error"] = f"{type(exc).__name__}{f' ({status})' if status else ''}"
    return out


@app.get("/api/jobs/{job_id}")
def get_job(request: Request, job_id: str):
    snap = state.jobs.get(job_id)
    if snap is None:
        raise HTTPException(404, "Job not found")
    _record(request, snap["analysis_id"])
    return snap


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(request: Request, job_id: str):
    snap = state.jobs.get(job_id)
    if snap is None:
        raise HTTPException(404, "Job not found")
    _record(request, snap["analysis_id"])
    if not state.jobs.cancel(job_id):
        raise HTTPException(409, "Job is not running")
    return {"cancelled": job_id}


# Geometry Dash levels: endpoints that start the separate gd-maker project for an analysis (see gdlevels.py).
gdlevels.install(app, state, _record)


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):  # pragma: no cover - last-resort handler
    log.exception("unhandled error on %s", request.url.path)
    return JSONResponse({"detail": "Internal error"}, status_code=500)


def run() -> None:  # entry point: python -m sonora.main
    import uvicorn

    uvicorn.run("sonora.main:app", host=settings.host, port=settings.port, log_level="info")


if __name__ == "__main__":
    run()
