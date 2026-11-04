"""Local storage: one folder per analysis + a small SQLite index.

Nothing leaves the machine. Analyses are either *retained* (shown in the library until
deleted) or *ephemeral* (deleted automatically after ``ephemeral_ttl_minutes``).
Whether new analyses are retained by default is a user setting ("history").
"""

from __future__ import annotations

import json
import shutil
import sqlite3
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .config import Settings

SCHEMA = """
CREATE TABLE IF NOT EXISTS analyses (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    status TEXT NOT NULL,
    mode TEXT NOT NULL,
    title TEXT,
    artist TEXT,
    filename TEXT,
    duration REAL,
    format TEXT,
    size_bytes INTEGER,
    sha256 TEXT,
    retained INTEGER NOT NULL DEFAULT 1,
    engine_version TEXT,
    audio_file TEXT,
    playback_file TEXT,
    probe_json TEXT,
    summary_json TEXT,
    error TEXT,
    job_id TEXT,
    owner TEXT
);
CREATE INDEX IF NOT EXISTS idx_analyses_sha ON analyses(sha256, mode, engine_version);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Store:
    def __init__(self, settings: Settings):
        self.settings = settings
        settings.analyses_dir.mkdir(parents=True, exist_ok=True)
        settings.tmp_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._db = sqlite3.connect(settings.db_path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._db.executescript(SCHEMA)
        cols = {r["name"] for r in self._db.execute("PRAGMA table_info(analyses)").fetchall()}
        if "owner" not in cols:  # databases created before public mode existed
            self._db.execute("ALTER TABLE analyses ADD COLUMN owner TEXT")
        self._db.commit()

    # ---------- paths ----------
    def dir_for(self, analysis_id: str) -> Path:
        # ids are uuid4 hex generated server-side; validated before use in URLs.
        return self.settings.analyses_dir / analysis_id

    @staticmethod
    def new_id() -> str:
        return uuid.uuid4().hex

    @staticmethod
    def valid_id(analysis_id: str) -> bool:
        return len(analysis_id) == 32 and all(c in "0123456789abcdef" for c in analysis_id)

    # ---------- rows ----------
    def create(self, **fields) -> dict:
        fields.setdefault("created_at", now())
        fields.setdefault("updated_at", fields["created_at"])
        cols = ",".join(fields)
        qs = ",".join("?" for _ in fields)
        with self._lock:
            self._db.execute(f"INSERT INTO analyses ({cols}) VALUES ({qs})", list(fields.values()))
            self._db.commit()
        return self.get(fields["id"])  # type: ignore[return-value]

    def update(self, analysis_id: str, **fields) -> None:
        fields["updated_at"] = now()
        sets = ",".join(f"{k}=?" for k in fields)
        with self._lock:
            self._db.execute(f"UPDATE analyses SET {sets} WHERE id=?", [*fields.values(), analysis_id])
            self._db.commit()

    def get(self, analysis_id: str) -> dict | None:
        with self._lock:
            row = self._db.execute("SELECT * FROM analyses WHERE id=?", (analysis_id,)).fetchone()
        return self._row(row) if row else None

    def list(self, include_ephemeral: bool = False, limit: int = 200, owner: str | None = None) -> list[dict]:
        where, args = [], []
        if not include_ephemeral:
            where.append("retained=1")
        if owner is not None:
            where.append("owner=?")
            args.append(owner)
        q = "SELECT * FROM analyses" + (" WHERE " + " AND ".join(where) if where else "") + " ORDER BY created_at DESC LIMIT ?"
        with self._lock:
            rows = self._db.execute(q, (*args, limit)).fetchall()
        return [self._row(r) for r in rows]

    def find_cached(self, sha256: str, mode: str, engine_version: str, owner: str | None = None) -> dict | None:
        owner_sql = " AND owner=?" if owner is not None else ""
        with self._lock:
            row = self._db.execute(
                "SELECT * FROM analyses WHERE sha256=? AND mode=? AND engine_version=? AND status='complete'" + owner_sql +
                " ORDER BY created_at DESC LIMIT 1", (sha256, mode, engine_version, *([owner] if owner is not None else []))).fetchone()
        if row is None:
            return None
        rec = self._row(row)
        return rec if (self.dir_for(rec["id"]) / "result.json").exists() else None

    def delete(self, analysis_id: str) -> bool:
        with self._lock:
            cur = self._db.execute("DELETE FROM analyses WHERE id=?", (analysis_id,))
            self._db.commit()
        shutil.rmtree(self.dir_for(analysis_id), ignore_errors=True)
        return cur.rowcount > 0

    @staticmethod
    def _row(row: sqlite3.Row) -> dict:
        d = dict(row)
        d["retained"] = bool(d["retained"])
        for key in ("summary_json", "probe_json"):
            raw = d.pop(key)
            d[key.replace("_json", "")] = json.loads(raw) if raw else None
        return d

    # ---------- settings ----------
    def get_setting(self, key: str, default):
        with self._lock:
            row = self._db.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
        return json.loads(row["value"]) if row else default

    def set_setting(self, key: str, value) -> None:
        with self._lock:
            self._db.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                             (key, json.dumps(value)))
            self._db.commit()

    # ---------- maintenance ----------
    def cleanup(self) -> dict:
        """Delete expired ephemeral analyses, orphaned folders and stale temp uploads."""
        cutoff = datetime.now(timezone.utc) - timedelta(minutes=self.settings.ephemeral_ttl_minutes)
        removed = 0
        with self._lock:
            rows = self._db.execute("SELECT id, created_at, status FROM analyses WHERE retained=0").fetchall()
        for r in rows:
            if r["status"] in ("queued", "running"):
                continue
            if datetime.fromisoformat(r["created_at"]) < cutoff:
                self.delete(r["id"])
                removed += 1
        audio_removed = self._drop_finished_audio() if self.settings.public_mode else 0
        with self._lock:
            known = {r["id"] for r in self._db.execute("SELECT id FROM analyses").fetchall()}
        orphans = 0
        for d in self.settings.analyses_dir.iterdir():
            if d.is_dir() and d.name not in known:
                shutil.rmtree(d, ignore_errors=True)
                orphans += 1
        tmp_removed = 0
        tmp_cutoff = datetime.now().timestamp() - 3600
        for f in self.settings.tmp_dir.iterdir():
            if f.stat().st_mtime < tmp_cutoff:
                if f.is_dir():
                    shutil.rmtree(f, ignore_errors=True)
                else:
                    f.unlink(missing_ok=True)
                tmp_removed += 1
        return {"ephemeral_removed": removed, "orphans_removed": orphans, "temp_removed": tmp_removed, "audio_removed": audio_removed}

    def _drop_finished_audio(self) -> int:
        """Public mode: the visitor's browser keeps the audio, so the server deletes its copy soon after
        the analysis finishes. The result stays until the ephemeral TTL for Ask SONORA, exports etc."""
        cutoff = datetime.now(timezone.utc) - timedelta(minutes=self.settings.audio_retention_minutes)
        with self._lock:
            rows = self._db.execute("SELECT id, updated_at, audio_file, playback_file FROM analyses "
                                    "WHERE status IN ('complete','failed','cancelled') AND audio_file IS NOT NULL").fetchall()
        removed = 0
        for r in rows:
            if datetime.fromisoformat(r["updated_at"]) >= cutoff:
                continue
            folder = self.dir_for(r["id"])
            for name in {r["audio_file"], r["playback_file"]}:
                if name:
                    (folder / name).unlink(missing_ok=True)
            with self._lock:
                self._db.execute("UPDATE analyses SET audio_file=NULL, playback_file=NULL WHERE id=?", (r["id"],))
                self._db.commit()
            removed += 1
        return removed

    def usage(self) -> dict:
        total = 0
        count = 0
        for d in self.settings.analyses_dir.iterdir():
            if d.is_dir():
                count += 1
                total += sum(f.stat().st_size for f in d.rglob("*") if f.is_file())
        return {"analyses": count, "bytes": total, "location": str(self.settings.data_dir)}
