"""Progress reporting and cooperative cancellation for analysis jobs.

Stages are declared up front with weights proportional to their typical cost, so the
overall percentage reflects work actually completed rather than a timer.
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from typing import Callable


class Cancelled(Exception):
    """Raised inside the pipeline when the user cancels the job."""


@dataclass
class Stage:
    key: str
    label: str
    weight: float
    status: str = "pending"  # pending | running | done | skipped | failed
    progress: float = 0.0
    detail: str | None = None
    started_at: float | None = None
    ended_at: float | None = None

    def to_dict(self) -> dict:
        return {
            "key": self.key,
            "label": self.label,
            "status": self.status,
            "progress": round(self.progress, 4),
            "detail": self.detail,
            "duration_s": round(self.ended_at - self.started_at, 3) if self.started_at and self.ended_at else None,
        }


@dataclass
class AnalysisContext:
    stages: list[Stage]
    cancel_event: threading.Event = field(default_factory=threading.Event)
    on_update: Callable[["AnalysisContext"], None] | None = None
    _lock: threading.Lock = field(default_factory=threading.Lock)
    _last_emit: float = 0.0
    timings: dict[str, float] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)

    def _stage(self, key: str) -> Stage:
        for stage in self.stages:
            if stage.key == key:
                return stage
        raise KeyError(key)

    def check(self) -> None:
        if self.cancel_event.is_set():
            raise Cancelled()

    def start(self, key: str, detail: str | None = None) -> None:
        self.check()
        with self._lock:
            stage = self._stage(key)
            stage.status = "running"
            stage.progress = 0.0
            stage.detail = detail
            stage.started_at = time.perf_counter()
        self._emit(force=True)

    def progress(self, key: str, fraction: float, detail: str | None = None) -> None:
        self.check()
        with self._lock:
            stage = self._stage(key)
            stage.progress = max(0.0, min(1.0, fraction))
            if detail is not None:
                stage.detail = detail
        self._emit()

    def done(self, key: str, detail: str | None = None) -> None:
        with self._lock:
            stage = self._stage(key)
            stage.status = "done"
            stage.progress = 1.0
            if detail is not None:
                stage.detail = detail
            stage.ended_at = time.perf_counter()
            if stage.started_at:
                self.timings[key] = round(stage.ended_at - stage.started_at, 3)
        self._emit(force=True)

    def skip(self, key: str, reason: str) -> None:
        with self._lock:
            stage = self._stage(key)
            stage.status = "skipped"
            stage.progress = 1.0
            stage.detail = reason
        self._emit(force=True)

    def fail(self, key: str, reason: str) -> None:
        with self._lock:
            stage = self._stage(key)
            stage.status = "failed"
            stage.detail = reason
        self._emit(force=True)

    def warn(self, message: str) -> None:
        if message not in self.warnings:
            self.warnings.append(message)

    @property
    def overall(self) -> float:
        total = sum(s.weight for s in self.stages) or 1.0
        done = sum(s.weight * (1.0 if s.status in {"done", "skipped"} else s.progress) for s in self.stages)
        return done / total

    def snapshot(self) -> dict:
        with self._lock:
            current = next((s for s in self.stages if s.status == "running"), None)
            return {
                "overall": round(self.overall, 4),
                "current_stage": current.key if current else None,
                "stages": [s.to_dict() for s in self.stages],
            }

    def _emit(self, force: bool = False) -> None:
        if self.on_update is None:
            return
        now = time.perf_counter()
        if not force and now - self._last_emit < 0.15:
            return
        self._last_emit = now
        self.on_update(self)
