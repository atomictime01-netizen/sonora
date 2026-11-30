"""The Geometry Dash tab's job runner (sonora.gdlevels), with a stand-in for gd-maker's generator.

gd-maker itself is a separate project and is not needed here: the stand-in script writes the files the two
projects agreed on (a level file, pictures, report.json) and prints the same PROGRESS lines.
"""
import json
import sys
import time
from pathlib import Path

import pytest

from sonora import gdlevels

FAKE_GENERATOR = r'''
import json, sys
from pathlib import Path
args = sys.argv[1:]
out = Path(args[args.index("--out") + 1])
opts = json.loads(Path(args[args.index("--options") + 1]).read_text(encoding="utf-8"))
out.mkdir(parents=True, exist_ok=True)
print("PROGRESS 0/1 analysing the music", flush=True)
(out / "song.gdlvl").write_bytes(b"level")
(out / "song_rectangles.gdlvl").write_bytes(b"rect")
(out / "preview.png").write_bytes(b"png")
report = {"playable": True, "synced": True, "sync": {"targets": 4, "hit": 4}, "seconds": 61.0,
          "playable_parts": {"modes": ["cube", "ship"], "pending_object_classes": [9, 61]},
          "music": {"duration": 30.0}, "song": {"custom_song_id": 1600001, "install": "install cmd"}}
if opts["decoration"] == "copied":
    (out / "look.png").write_bytes(b"png")
    report["look"] = "look.png"
    report["export"] = {"pieces": 3, "objects": 900, "decoration": 500, "colours": 12, "skeleton_pieces": [],
                        "check": {"replay_of_validated_path": "dies at x=10", "search": "pass",
                                  "pieces_back_to_rectangles": ["a"]}}
    report["credits"] = {"levels": [{"level_id": 11, "name": "One", "player_id": "7", "stars": 4, "pieces": 2,
                                     "seconds": 9.0, "modes": ["cube"]}],
                         "pieces": [{"t": 1.0, "seconds": 4.0, "mode": "cube", "level_id": 11, "stars": 4, "name": "One"}]}
(out / "report.json").write_text(json.dumps(report), encoding="utf-8")
'''


@pytest.fixture
def jobs(tmp_path, monkeypatch):
    fake = tmp_path / "gd-maker"
    (fake / "scripts").mkdir(parents=True)
    (fake / "scripts" / "generate_level.py").write_text(FAKE_GENERATOR, encoding="utf-8")
    monkeypatch.setattr(gdlevels, "gdmaker_dir", lambda: fake)
    monkeypatch.setattr(gdlevels, "_python", lambda root: Path(sys.executable))
    monkeypatch.setattr(gdlevels.Jobs, "_warm", staticmethod(lambda root: None))
    return gdlevels.Jobs(tmp_path / "data")


def _finish(manager, job, seconds=30.0):
    end = time.time() + seconds
    while job["status"] in ("queued", "running") and time.time() < end:
        time.sleep(0.05)
    return job


def test_a_copied_level_reports_its_picture_sources_and_how_it_was_checked(jobs, tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"x")
    job = _finish(jobs, jobs.start(audio, "My Song", "an1", gdlevels.LevelRequest(decoration="copied", count=2)))
    assert job["status"] == "done", job["log"]
    assert [lv["file"] for lv in job["levels"]] == ["song.gdlvl", "song.gdlvl"]
    rep = job["levels"][0]["report"]
    assert rep["playable"] and rep["look"] == "look.png" and rep["unchecked_object_classes"] == 2
    assert rep["copied"] == {"pieces": 3, "objects": 900, "decoration": 500, "colours": 12, "plain_pieces": 1,
                             "check": "search"}
    assert rep["credits"]["levels"][0]["name"] == "One" and rep["install"] == "install cmd"
    assert "look.png" in job["levels"][0]["files"]


def test_jobs_survive_a_restart_and_an_interrupted_one_is_marked_failed(jobs, tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"x")
    done = _finish(jobs, jobs.start(audio, "My Song", "an1", gdlevels.LevelRequest(decoration="bare")))
    assert done["status"] == "done" and done["levels"][0]["report"]["look"] is None
    assert "copied" not in done["levels"][0]["report"]
    # a job whose state file says "running": the server stopped in the middle of it
    stuck = tmp_path / "data" / "gd_levels" / "feedfeedfeed"
    stuck.mkdir()
    (stuck / "job.json").write_text(json.dumps({"id": "feedfeedfeed", "analysis_id": "an1", "status": "running",
                                                "created": time.time() + 5}), encoding="utf-8")
    again = gdlevels.Jobs(tmp_path / "data")
    mine = again.for_analysis("an1")
    assert [j["id"] for j in mine] == ["feedfeedfeed", done["id"]]              # newest first
    assert mine[0]["status"] == "failed" and "stopped" in mine[0]["error"]
    assert mine[1]["status"] == "done" and mine[1]["levels"][0]["file"] == "song.gdlvl"
    assert again.for_analysis("someone-else") == []
    assert "folder" not in again.public(mine[1]) and "process" not in again.public(mine[1])


def test_copied_is_the_first_and_the_default_decoration():
    assert gdlevels.DECORATIONS[0] == "copied"
    assert gdlevels.LevelRequest().decoration == "copied"


def test_the_level_name_has_single_spaces(jobs, tmp_path, monkeypatch):
    seen = []
    monkeypatch.setattr(gdlevels.Jobs, "_one", lambda self, job, cmd, root, i, count: seen.append(cmd[cmd.index("--name") + 1]) or 1)
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"x")
    _finish(jobs, jobs.start(audio, "RAIZHELL - Faster  Phonk (x)", "an1", gdlevels.LevelRequest()))
    assert seen == ["RAIZHELL Faster Phonk x"]
