"""Background analysis jobs, run in a dedicated worker *process*.

Analysis is CPU-heavy (NumPy, numba, ONNX Runtime, PyTorch). Running it in the API
process would starve the async event loop through GIL contention — uploads would time
out and audio streaming would stutter while a track is being analysed. So the API process
only dispatches: one long-lived worker process (spawned once, models loaded once) runs
jobs sequentially and streams progress snapshots back over a multiprocessing queue.

* Real progress: the worker forwards the pipeline's stage snapshots.
* Cancellation: queued jobs are dropped by the dispatcher; the running job sees a shared
  ``multiprocessing.Event`` at its next cooperative check (between and inside stages).
* Recovery: if the worker dies (crash, out of memory), the running job is marked failed
  and a fresh worker is started.
"""

from __future__ import annotations

import json
import logging
import multiprocessing as mp
import os
import queue
import threading
import time
import traceback
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from . import ENGINE_VERSION
from .analysis.pipeline import stages_for
from .storage import Store

log = logging.getLogger("sonora.jobs")


# ---------------------------------------------------------------------------
# Worker process
# ---------------------------------------------------------------------------

def _build_engines():
    from .config import settings
    from .models.clap import ClapEngine
    from .models.essentia_onnx import EssentiaModels

    return {
        "settings": settings,
        "essentia": EssentiaModels(settings.model_dir, settings.compute_threads) if settings.enable_essentia else None,
        "clap": ClapEngine(settings.clap_model_id, settings.model_dir, settings.compute_threads) if settings.enable_clap else None,
    }


def _warm_up(engines: dict) -> None:
    """Compile numba kernels and load CLAP once, so the first analysis is not slow."""
    import numpy as np

    from .analysis import features as F
    from .analysis.taxonomy import mood_prompts, open_vocab_prompts

    t = np.arange(int(F.SR * 8)) / F.SR
    y = (0.3 * np.sin(2 * np.pi * 220 * t) + 0.05 * np.random.default_rng(0).standard_normal(t.size)).astype(np.float32)
    y[:: F.SR // 2] += 0.8
    ff = F.frame_features(y)
    F.rhythm_analysis(ff, 8.0)
    F.tonal_analysis(y, ff, np.arange(0, ff.n_frames, 20), use_cqt=True)
    clap = engines.get("clap")
    if clap is not None and clap.installed():
        clap.load()
        clap.prompt_embeddings({**mood_prompts(), **open_vocab_prompts()})


def worker_main(task_q, event_q, cancel_ev) -> None:  # runs in the child process
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s worker: %(message)s")
    from .analysis.context import AnalysisContext, Cancelled
    from .analysis.pipeline import run_analysis
    from .audio.io import AudioError, ProbeInfo

    engines = _build_engines()
    try:
        if os.environ.get("SONORA_WORKER_WARMUP", "1") == "1":
            _warm_up(engines)
        event_q.put(("ready", None, None))
    except Exception as exc:  # noqa: BLE001 - warm-up is an optimisation only
        event_q.put(("ready", None, f"{type(exc).__name__}: {exc}"))

    while True:
        task = task_q.get()
        if task is None:
            return
        job_id = task["job_id"]
        cancel_ev.clear()
        settings = engines["settings"]
        llm = bool(task["options"].get("use_llm", True)) and settings.llm_configured
        remote = bool(task["options"].get("use_remote_audio_llm")) and bool(settings.remote_audio_llm_url)
        ctx = AnalysisContext(stages=stages_for(task["mode"], llm, remote), cancel_event=cancel_ev)
        ctx.on_update = lambda c: event_q.put(("progress", job_id, {**c.snapshot(), "warnings": list(c.warnings)}))
        try:
            result = run_analysis(task["analysis_id"], Path(task["audio_path"]), Path(task["out_dir"]),
                                  ProbeInfo(**task["probe"]), task["mode"], task["options"], engines, ctx)
            summary = {
                "scores": {k: v["value"] for k, v in result["scores"].items()},
                "moods": [m["name"] for m in result["moods"][:3]],
                "bpm": result["fingerprint"].get("bpm"),
                "key": result["fingerprint"].get("key"),
            }
            event_q.put(("progress", job_id, {**ctx.snapshot(), "warnings": list(ctx.warnings)}))
            event_q.put(("complete", job_id, {"summary": summary, "title": result["track"]["title"],
                                               "duration": result["track"]["duration"]}))
        except Cancelled:
            event_q.put(("cancelled", job_id, None))
        except (AudioError, ValueError) as exc:
            event_q.put(("failed", job_id, str(exc)))
        except MemoryError:
            event_q.put(("failed", job_id, "Ran out of memory analysing this file."))
        except Exception as exc:  # noqa: BLE001 - every failure is reported to the user
            logging.error("analysis failed: %s", traceback.format_exc())
            event_q.put(("failed", job_id, f"Analysis failed: {type(exc).__name__}: {str(exc)[:300]}"))


# ---------------------------------------------------------------------------
# API-process side
# ---------------------------------------------------------------------------

@dataclass
class Job:
    id: str
    analysis_id: str
    mode: str
    options: dict
    status: str = "queued"   # queued | running | complete | failed | cancelled
    error: str | None = None
    progress: dict = field(default_factory=dict)
    created_at: float = field(default_factory=time.time)
    started_at: float | None = None
    finished_at: float | None = None

    def snapshot(self, position: int | None = None) -> dict:
        elapsed = None
        if self.started_at:
            elapsed = (self.finished_at or time.time()) - self.started_at
        prog = self.progress or {}
        return {
            "job_id": self.id, "analysis_id": self.analysis_id, "mode": self.mode, "status": self.status,
            "error": self.error, "queue_position": position, "elapsed_s": None if elapsed is None else round(elapsed, 1),
            "warnings": prog.get("warnings", []),
            "overall": 1.0 if self.status == "complete" else prog.get("overall", 0.0),
            "current_stage": prog.get("current_stage"),
            "stages": prog.get("stages", []),
        }


class JobManager:
    def __init__(self, store: Store, settings):
        self.store = store
        self.settings = settings
        self.jobs: dict[str, Job] = {}
        self.worker_ready = False
        self.worker_warm_error: str | None = None
        self._pending: "queue.Queue[str]" = queue.Queue()
        self._lock = threading.Lock()
        self._ctx = mp.get_context("spawn")
        self._cancel = self._ctx.Event()
        self._start_worker()
        threading.Thread(target=self._dispatch, name="sonora-dispatch", daemon=True).start()

    # ---------- worker lifecycle ----------
    def _start_worker(self) -> None:
        self._tasks = self._ctx.Queue()
        self._events = self._ctx.Queue()
        self.worker_ready = False
        self._proc = self._ctx.Process(target=worker_main, args=(self._tasks, self._events, self._cancel),
                                       name="sonora-analysis-worker", daemon=True)
        self._proc.start()
        log.info("analysis worker started (pid %s)", self._proc.pid)

    def shutdown(self) -> None:
        try:
            self._tasks.put(None)
            self._proc.join(timeout=5)
        finally:
            if self._proc.is_alive():
                self._proc.terminate()

    # ---------- public API ----------
    def submit(self, analysis_id: str, mode: str, options: dict) -> Job:
        llm = bool(options.get("use_llm", True)) and self.settings.llm_configured
        remote = bool(options.get("use_remote_audio_llm")) and bool(self.settings.remote_audio_llm_url)
        job = Job(id=uuid.uuid4().hex, analysis_id=analysis_id, mode=mode, options=options)
        job.progress = {"overall": 0.0, "current_stage": None,
                        "stages": [s.to_dict() for s in stages_for(mode, llm, remote)], "warnings": []}
        with self._lock:
            self.jobs[job.id] = job
        self.store.update(analysis_id, status="queued", job_id=job.id, mode=mode, error=None)
        self._pending.put(job.id)
        return job

    def cancel(self, job_id: str) -> bool:
        job = self.jobs.get(job_id)
        if not job or job.status in ("complete", "failed", "cancelled"):
            return False
        if job.status == "queued":
            job.status = "cancelled"
            job.finished_at = time.time()
            self.store.update(job.analysis_id, status="cancelled")
        else:
            self._cancel.set()
        return True

    def get(self, job_id: str) -> dict | None:
        job = self.jobs.get(job_id)
        if not job:
            return None
        position = None
        if job.status == "queued":
            queued = sorted((j for j in self.jobs.values() if j.status == "queued"), key=lambda j: j.created_at)
            position = next((i for i, j in enumerate(queued) if j.id == job_id), None)
        return job.snapshot(position)

    def active_for(self, analysis_id: str) -> Job | None:
        for job in self.jobs.values():
            if job.analysis_id == analysis_id and job.status in ("queued", "running"):
                return job
        return None

    # ---------- dispatcher ----------
    def _drain_ready(self, timeout: float) -> tuple | None:
        try:
            ev = self._events.get(timeout=timeout)
        except queue.Empty:
            return None
        if ev[0] == "ready":
            self.worker_ready = True
            self.worker_warm_error = ev[2]
            return None
        return ev

    def _dispatch(self) -> None:
        while True:
            try:
                job_id = self._pending.get(timeout=1.0)
            except queue.Empty:
                self._drain_ready(0.0)
                continue
            job = self.jobs.get(job_id)
            if job is None or job.status == "cancelled":
                continue
            self._run(job)
            cutoff = time.time() - 3600
            with self._lock:
                for jid in [j.id for j in self.jobs.values() if j.finished_at and j.finished_at < cutoff]:
                    self.jobs.pop(jid, None)

    def _run(self, job: Job) -> None:
        rec = self.store.get(job.analysis_id)
        if rec is None:
            job.status, job.error, job.finished_at = "failed", "Analysis record disappeared", time.time()
            return
        out_dir = self.store.dir_for(job.analysis_id)
        if not self._proc.is_alive():
            self._start_worker()
        job.status = "running"
        job.started_at = time.time()
        self.store.update(job.analysis_id, status="running")
        self._cancel.clear()
        self._tasks.put({
            "job_id": job.id, "analysis_id": job.analysis_id, "mode": job.mode, "options": job.options,
            "audio_path": str(out_dir / rec["audio_file"]), "out_dir": str(out_dir), "probe": rec["probe"],
        })
        while True:
            ev = self._drain_ready(1.0)
            if ev is None:
                if not self._proc.is_alive():
                    job.status = "failed"
                    job.error = "The analysis worker stopped unexpectedly (possibly out of memory). It has been restarted."
                    self.store.update(job.analysis_id, status="failed", error=job.error)
                    job.finished_at = time.time()
                    self._start_worker()
                    return
                continue
            kind, ev_job, payload = ev
            if ev_job != job.id:
                continue
            if kind == "progress":
                job.progress = payload
                continue
            job.finished_at = time.time()
            if kind == "complete":
                job.status = "complete"
                self.store.update(job.analysis_id, status="complete", summary_json=json.dumps(payload["summary"]),
                                  engine_version=ENGINE_VERSION, title=payload["title"], duration=payload["duration"])
            elif kind == "cancelled":
                job.status = "cancelled"
                self.store.update(job.analysis_id, status="cancelled")
            else:
                job.status, job.error = "failed", payload
                self.store.update(job.analysis_id, status="failed", error=payload)
            current = next((s for s in job.progress.get("stages", []) if s["status"] == "running"), None)
            if current is not None and job.status != "complete":
                current["status"] = "failed" if job.status == "failed" else "skipped"
            return


def result_path(store: Store, analysis_id: str) -> Path:
    return store.dir_for(analysis_id) / "result.json"
