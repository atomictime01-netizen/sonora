"""Geometry Dash levels for an analysed track, made by the separate gd-maker project.

SONORA does not generate levels itself. gd-maker (a sibling repository, its own Python environment, a physics
simulator and a library of sections from real levels) does; this module only starts it as a separate process for
one analysis, reports its progress and serves the files it writes. Nothing here changes how analyses work.

Availability: gd-maker must be on this machine (``SONORA_GDMAKER_DIR``, default: a folder ``gd-maker`` next to
the SONORA repository). Where it is not (for example the hosted site), ``/api/gd/capabilities`` says so and the
frontend tab explains it instead of offering the form.

Decoration "ai": the look is designed from the track's measurements and moods. gd-maker writes the task
(``scripts/decoration_brief.py messages``: numbers and mood labels only, no audio, title, artist or file name),
this module sends it once per job to the language model SONORA is configured with, and gd-maker checks the answer
(colours, contrast, known names) before using it. Without a model, or if the answer cannot be used, gd-maker
designs the look by rules; the job says which happened.

Decoration "copied" (the default where it is allowed): every section keeps its source level's own blocks,
decoration and colours. Such a level is other creators' work put together, so it is only offered when SONORA runs
on the user's own machine (never in public mode), and the page lists the levels it was built from.

One generation runs at a time: a level takes minutes of CPU, and gd-maker's validator uses wall-clock limits.
A job's files stay under ``<data_dir>/gd_levels/<job id>/`` until the server's data is cleaned; ``job.json`` in
that folder is the job's state, so finished levels are still listed after the page is reloaded or the server is
restarted. A job that was running when the server stopped is shown as failed.
"""

from __future__ import annotations

import io
import json
import os
import re
import subprocess
import threading
import time
import uuid
import zipfile
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

DIFFICULTIES = ["easy", "normal", "hard", "harder", "insane", "demon"]
MODES = ["ship", "ufo", "wave", "ball", "robot"]
DECORATIONS = ["copied", "bare", "ai"]                     # the order the form shows them in
DOWNLOADABLE = re.compile(r"^[A-Za-z0-9_\-]+\.(gdlvl|png|json)$")
SAC_BLOCK = "Application Control policy has blocked"      # Windows Smart App Control refusing a DLL on first load


def gdmaker_dir() -> Path:
    env = os.environ.get("SONORA_GDMAKER_DIR")
    return Path(env) if env else Path(__file__).resolve().parents[3] / "gd-maker"


def _python(root: Path) -> Path:
    win = root / ".venv" / "Scripts" / "python.exe"
    return win if win.exists() else root / ".venv" / "bin" / "python"


def availability() -> tuple[bool, str]:
    root = gdmaker_dir()
    if not root.is_dir():
        return False, "gd-maker is not installed next to this SONORA server."
    if not _python(root).exists():
        return False, "gd-maker has no Python environment (.venv) yet."
    if not (root / "configs" / "generate_copy_c1.json").exists():
        return False, "gd-maker's copy-mode config is missing."
    if not (root / "data" / "sections" / "s1" / "copy_index.json.gz").exists():
        return False, "gd-maker's section library has not been built on this machine."
    return True, ""


class LevelRequest(BaseModel):
    difficulty: str = "hard"
    modes: list[str] = Field(default_factory=lambda: list(MODES))
    decoration: str = "copied"
    count: int = Field(1, ge=1, le=5)
    seed: int = Field(0, ge=0, le=10_000)
    song_id: int = Field(1600001, ge=1, le=99_999_999)
    name: str = Field("", max_length=24)
    length_s: int = 0                       # 0 = the whole song
    presses: str = "normal"
    other_modes: str = "normal"
    style: str = "auto"                     # decoration "ai": the look, or "auto"
    amount: str = "balanced"
    pulses: bool = True


def styles() -> list[dict]:
    """The looks gd-maker's decoration designer knows, for the form: the kits of its newest
    configs/decoration_d<n>.json (d2 since 2026-11-30; the file's number goes up with each version)."""
    try:
        files = sorted((gdmaker_dir() / "configs").glob("decoration_d*.json"),
                       key=lambda f: int(re.sub(r"\D", "", f.stem) or 0))
        cfg = json.loads(files[-1].read_text(encoding="utf-8"))
        return [{"id": name, "about": kit.get("about", "")} for name, kit in cfg["kits"].items()]
    except (OSError, ValueError, KeyError, IndexError):
        return []


def level_report(out: Path) -> dict:
    """What the page shows about one finished level, read from gd-maker's ``report.json`` in its output folder.
    Only fields of the contract between the two projects (gd-maker docs/ARCHITECTURE.md, "Web tab")."""
    try:
        r = json.loads((out / "report.json").read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return {}
    parts = r.get("playable_parts") or {}
    report = {"playable": r.get("playable"), "synced": r.get("synced"), "sync": r.get("sync"),
              "seconds": r.get("seconds"), "modes": parts.get("modes"),
              "unchecked_object_classes": len(parts.get("pending_object_classes") or []),
              "duration_s": (r.get("music") or {}).get("duration"),
              "install": (r.get("song") or {}).get("install")}
    deco = r.get("decoration")
    if deco:
        report["decoration"] = {"design": deco.get("design"), "look": deco.get("look"),
                                "brief_refused": deco.get("brief_refused"),
                                "added": (deco.get("placed") or {}).get("added_total"),
                                "kept": bool((deco.get("same_play") or {}).get("same"))}
    look = r.get("look") or (deco or {}).get("look")
    report["look"] = look if look and (out / look).is_file() else None
    exp = r.get("export")
    if exp:
        # copied decoration: the source levels' own objects. How the exported level was checked against the
        # validated one: the same presses replayed on it, or (when they fail there) a new search by the simulator.
        check = exp.get("check") or {}
        how = ("replay" if check.get("replay_of_validated_path") == "alive"
               else "search" if check.get("search") == "pass" else "failed")
        report["copied"] = {"pieces": exp.get("pieces"), "objects": exp.get("objects"),
                            "decoration": exp.get("decoration"), "colours": exp.get("colours"),
                            "plain_pieces": len(exp.get("skeleton_pieces") or [])
                            + len(check.get("pieces_back_to_rectangles") or []),
                            "check": how}
    credits = r.get("credits")
    if credits:
        report["credits"] = {"levels": (credits.get("levels") or [])[:80],
                             "pieces": (credits.get("pieces") or [])[:300]}
    return report


class Jobs:
    def __init__(self, data_dir: Path):
        self.root = data_dir / "gd_levels"
        self.jobs: dict[str, dict] = {}
        self.lock = threading.Lock()
        self.run_lock = threading.Lock()              # one generation at a time
        self._load()

    def _load(self) -> None:
        """Jobs of earlier server runs, from their ``job.json``. One that was still going is shown as failed."""
        if not self.root.is_dir():
            return
        for f in sorted(self.root.glob("*/job.json")):
            try:
                job = json.loads(f.read_text(encoding="utf-8"))
            except (ValueError, OSError):
                continue
            if not isinstance(job, dict) or job.get("id") != f.parent.name:
                continue
            if job.get("status") in ("queued", "running"):
                job.update(status="failed", message="Failed",
                           error="The server stopped while this level was being made.")
            for key, default in (("levels", []), ("log", []), ("error", None), ("design_note", None),
                                 ("progress", 0.0), ("message", ""), ("created", 0.0), ("options", {})):
                job.setdefault(key, default)
            job.update(cancel=False, process=None, folder=str(f.parent))
            self.jobs[job["id"]] = job

    def save(self, job: dict) -> None:
        try:
            tmp = Path(job["folder"]) / "job.json.tmp"
            tmp.write_text(json.dumps(self.public(job)), encoding="utf-8")
            tmp.replace(Path(job["folder"]) / "job.json")
        except OSError:
            pass                                       # the job still lives in memory for this server run

    def for_analysis(self, analysis_id: str) -> list[dict]:
        """An analysis's jobs, newest first."""
        with self.lock:
            mine = [j for j in self.jobs.values() if j.get("analysis_id") == analysis_id]
        return sorted(mine, key=lambda j: -float(j.get("created") or 0.0))

    def start(self, audio: Path, title: str, analysis_id: str, req: LevelRequest, result: Path | None = None,
              settings=None) -> dict:
        job_id = uuid.uuid4().hex[:12]
        folder = self.root / job_id
        folder.mkdir(parents=True, exist_ok=True)
        job = {"id": job_id, "analysis_id": analysis_id, "status": "queued", "message": "Waiting for the generator",
               "progress": 0.0, "options": req.model_dump(), "levels": [], "log": [], "error": None,
               "created": time.time(), "cancel": False, "process": None, "folder": str(folder), "title": title,
               "design_note": None}
        with self.lock:
            self.jobs[job_id] = job
        self.save(job)
        threading.Thread(target=self._run, args=(job, audio, req, result, settings), name=f"gd-level-{job_id}",
                         daemon=True).start()
        return job

    def public(self, job: dict) -> dict:
        return {k: v for k, v in job.items() if k not in ("process", "cancel", "folder")}

    def _brief(self, job: dict, root: Path, result: Path | None, settings, folder: Path) -> Path | None:
        """Ask SONORA's language model for the decoration design. Returns the file with its answer, or None (the
        generator then designs by rules). What was sent, and to whom, is put on the job for the page to show."""
        if settings is None or not getattr(settings, "llm_configured", False) or settings.llm_provider != "pollinations":
            job["design_note"] = "No language model was used: the look was designed by gd-maker's rules."
            return None
        if result is None or not result.is_file():
            job["design_note"] = "The analysis result is no longer on disk: the look was designed by gd-maker's rules."
            return None
        job["message"] = "Designing the look"
        try:
            proc = subprocess.run([str(_python(root)), "scripts/decoration_brief.py", "messages", str(result)],
                                  cwd=root, capture_output=True, text=True, encoding="utf-8", timeout=120)
            messages = json.loads(proc.stdout)
            from .llm import pollinations
            text, _model = pollinations._complete(settings, messages, timeout=120.0)
        except Exception as e:  # noqa: BLE001 - a model that cannot be reached must not stop the level
            job["design_note"] = (f"The language model could not be used ({type(e).__name__}): the look was designed "
                                  "by gd-maker's rules.")
            return None
        path = folder / "design_brief.txt"
        path.write_text(text, encoding="utf-8")
        job["design_note"] = (f"To design the look, the track's measurements and mood labels (no audio, title or file "
                              f"name) were sent to {settings.llm_recipient}.")
        return path

    def _run(self, job: dict, audio: Path, req: LevelRequest, result: Path | None = None, settings=None) -> None:
        try:
            self._run_locked(job, audio, req, result, settings)
        except Exception as e:  # noqa: BLE001 - a job must never stay "running" because of a bug here
            job.update(status="failed", message="Failed", error=f"{type(e).__name__}: {e}"[:300])
        finally:
            self.save(job)

    def _run_locked(self, job: dict, audio: Path, req: LevelRequest, result: Path | None = None, settings=None) -> None:
        with self.run_lock:
            if job["cancel"]:
                job.update(status="cancelled", message="Cancelled")
                return
            job["status"] = "running"
            root = gdmaker_dir()
            folder = Path(job["folder"])
            options = folder / "options.json"
            options.write_text(json.dumps({"difficulty": req.difficulty, "modes": req.modes, "decoration": req.decoration,
                                           "count": req.count, "seed": req.seed, "length_s": req.length_s,
                                           "presses": req.presses, "other_modes": req.other_modes, "style": req.style,
                                           "amount": req.amount, "pulses": req.pulses}), encoding="utf-8")
            # the game's level names: letters, digits and single spaces ("RAIZHELL - Faster" -> "RAIZHELL Faster")
            name = re.sub(r"[^A-Za-z0-9]+", " ", req.name or job["title"]).strip()[:24].strip() or "track"
            brief = self._brief(job, root, result, settings, folder) if req.decoration == "ai" else None
            for i in range(req.count):
                out = folder / f"level_{i + 1}"
                cmd = [str(_python(root)), "scripts/generate_level.py", str(audio), "--config",
                       "configs/generate_copy_c1.json", "--options", str(options), "--seed", str(req.seed + i),
                       "--name", f"{name} {i + 1}" if req.count > 1 else name, "--song-id", str(req.song_id),
                       "--out", str(out)]
                if brief is not None:
                    cmd += ["--design-brief", str(brief)]
                code = self._one(job, cmd, root, i, req.count)
                if job["cancel"]:
                    job.update(status="cancelled", message="Cancelled")
                    return
                files = sorted(p.name for p in out.glob("*") if p.is_file() and DOWNLOADABLE.match(p.name)) if out.is_dir() else []
                level = next((f for f in files if f.endswith(".gdlvl") and "_rectangles" not in f), None)
                job["levels"].append({"index": i + 1, "seed": req.seed + i, "file": level, "files": files,
                                      "exit_code": code, "report": level_report(out)})
                self.save(job)
                if level is None:
                    job.update(status="failed", error="The generator did not write a level. See the log.",
                               message="Failed")
                    return
            job.update(status="done", progress=1.0, message="Finished")

    @staticmethod
    def _warm(root: Path) -> None:
        """Windows Smart App Control can refuse a numerical library the first time it is loaded after a while, a
        different file on each try; loading succeeds once every file has been looked at. Import the libraries the
        generator needs until they all load (at most 15 quick tries), so the real run does not die in its first
        seconds."""
        probe = ("import scipy.signal, scipy.stats, scipy.ndimage, scipy.interpolate, scipy.integrate, "
                 "scipy.spatial, scipy.optimize, scipy.linalg, scipy.fft, scipy.sparse, librosa")
        for _ in range(15):
            try:
                if subprocess.run([str(_python(root)), "-I", "-c", probe], cwd=root, capture_output=True,
                                  timeout=120).returncode == 0:
                    return
            except (OSError, subprocess.TimeoutExpired):
                return

    def _one(self, job: dict, cmd: list[str], root: Path, i: int, count: int) -> int:
        """Run one generation; up to three tries when Windows still refuses a library."""
        code = 1
        job["message"] = "Starting the generator"
        self._warm(root)
        for attempt in range(3):
            blocked = False
            proc = subprocess.Popen(cmd, cwd=root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                    encoding="utf-8", errors="replace")
            job["process"] = proc
            assert proc.stdout is not None
            for line in proc.stdout:
                line = line.rstrip()
                if not line:
                    continue
                blocked = blocked or SAC_BLOCK in line
                m = re.match(r"^PROGRESS (\d+)/(\d+) (.*)$", line)
                if m:
                    a, b = int(m.group(1)), max(1, int(m.group(2)))
                    job["progress"] = round((i + min(0.97, 0.05 + 0.9 * a / b)) / count, 3)
                    job["message"] = (f"Level {i + 1} of {count}: " if count > 1 else "") + m.group(3)
                else:
                    job["log"] = (job["log"] + [line[:300]])[-60:]
                if job["cancel"]:
                    proc.kill()
            code = proc.wait()
            job["process"] = None
            if not blocked or job["cancel"]:
                break
            job["message"] = "Windows blocked a library on first load; trying again"
        return code


def install(app: FastAPI, state, record) -> None:
    """Add the endpoints to the app. ``state.store`` is SONORA's Store; ``record(request, id)`` returns an
    analysis record after the usual ownership checks."""
    jobs: dict[str, Jobs] = {}

    def manager() -> Jobs:
        if "m" not in jobs:
            jobs["m"] = Jobs(Path(state.store.settings.data_dir))
        return jobs["m"]

    @app.get("/api/gd/capabilities")
    def capabilities():
        ok, reason = availability()
        public = bool(getattr(state.store.settings, "public_mode", False))
        return {"available": ok, "reason": reason, "difficulties": DIFFICULTIES, "modes": MODES,
                "decorations": [  # copied decoration carries other creators' blocks and art: this machine only
                                {"id": "copied", "available": not public,
                                 "note": "Only on your own machine." if public else ""},
                                {"id": "bare", "available": True},
                                {"id": "ai", "available": bool(styles()),
                                 "note": "Experimental: its second version came out all black in the game "
                                         "(30 Nov 2026) and is being reworked."}],
                "max_count": 5, "styles": styles(), "lengths": [0, 30, 60, 90],
                "presses": ["relaxed", "normal", "busy"], "other_modes": ["normal", "fewer"],
                "amounts": ["light", "balanced", "rich"],
                "designer": ("language model" if state.store.settings.llm_configured
                             and state.store.settings.llm_provider == "pollinations" else "rules")}

    @app.post("/api/analyses/{analysis_id}/gd-levels")
    def create(request: Request, analysis_id: str, body: LevelRequest):
        ok, reason = availability()
        if not ok:
            raise HTTPException(503, reason)
        if body.difficulty not in DIFFICULTIES or body.decoration not in DECORATIONS:
            raise HTTPException(422, "Unknown difficulty or decoration")
        if (body.length_s not in (0, 30, 60, 90) or body.presses not in ("relaxed", "normal", "busy")
                or body.other_modes not in ("normal", "fewer") or body.amount not in ("light", "balanced", "rich")
                or body.style not in ["auto"] + [s["id"] for s in styles()]):
            raise HTTPException(422, "Unknown option value")
        if any(m not in MODES for m in body.modes):
            raise HTTPException(422, "Unknown mode")
        if body.decoration == "copied" and getattr(state.store.settings, "public_mode", False):
            raise HTTPException(403, "Copied decoration is only offered on your own machine")
        rec = record(request, analysis_id)
        audio = state.store.dir_for(analysis_id) / rec["playback_file"]
        if not audio.exists():
            raise HTTPException(404, "The audio of this analysis is no longer available")
        job = manager().start(audio, rec.get("title") or rec.get("filename") or "track", analysis_id, body,
                              result=state.store.dir_for(analysis_id) / "result.json", settings=state.store.settings)
        return manager().public(job)

    @app.get("/api/analyses/{analysis_id}/gd-levels")
    def listing(request: Request, analysis_id: str):
        """The levels made for this analysis so far, newest first (also after a reload or a server restart)."""
        record(request, analysis_id)
        return [manager().public(j) for j in manager().for_analysis(analysis_id)]

    def find(job_id: str) -> dict:
        job = manager().jobs.get(job_id)
        if job is None:
            raise HTTPException(404, "No such level job")
        return job

    @app.get("/api/gd-levels/{job_id}")
    def status(job_id: str):
        return manager().public(find(job_id))

    @app.post("/api/gd-levels/{job_id}/cancel")
    def cancel(job_id: str):
        job = find(job_id)
        job["cancel"] = True
        proc = job.get("process")
        if proc is not None:
            proc.kill()
        return {"ok": True}

    @app.get("/api/gd-levels/{job_id}/levels.zip")
    def bundle(job_id: str):
        """Every level of the job (the files to import into the game) in one zip."""
        job = find(job_id)
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            for lv in job["levels"]:
                path = Path(job["folder"]) / f"level_{lv['index']}" / str(lv.get("file") or "")
                if lv.get("file") and DOWNLOADABLE.match(lv["file"]) and path.is_file():
                    z.write(path, arcname=f"{lv['index']}_{lv['file']}" if len(job["levels"]) > 1 else lv["file"])
            if not z.namelist():
                raise HTTPException(404, "This job has no level files")
        return Response(buf.getvalue(), media_type="application/zip",
                        headers={"Content-Disposition": f'attachment; filename="gd_levels_{job_id}.zip"'})

    @app.get("/api/gd-levels/{job_id}/files/{index}/{name}")
    def file(job_id: str, index: int, name: str):
        job = find(job_id)
        if not DOWNLOADABLE.match(name):
            raise HTTPException(404, "No such file")
        path = Path(job["folder"]) / f"level_{index}" / name
        if not path.is_file():
            raise HTTPException(404, "No such file")
        media = {"png": "image/png", "json": "application/json"}.get(name.rsplit(".", 1)[-1], "application/octet-stream")
        headers = {"Content-Disposition": f'attachment; filename="{name}"'} if name.endswith(".gdlvl") else {}
        return FileResponse(path, media_type=media, headers=headers)
