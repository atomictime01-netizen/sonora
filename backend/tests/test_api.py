"""HTTP API: validation, limits and privacy defaults (uses a throwaway data directory)."""

import os

import pytest


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    os.environ["SONORA_DATA_DIR"] = str(tmp_path_factory.mktemp("data"))
    import importlib

    import sonora.config as config

    importlib.reload(config)
    import sonora.main as main

    importlib.reload(main)
    from fastapi.testclient import TestClient

    with TestClient(main.app) as c:
        yield c


def test_health_and_system(client):
    h = client.get("/api/health").json()
    assert h["status"] == "ok"
    s = client.get("/api/system").json()
    assert "methodology" in s and s["methodology"]["dimensions"]["energy"]["components"]
    assert s["llm"]["data_sent"].startswith("Derived")


def test_rejects_bad_uploads(client, tmp_path):
    fake = tmp_path / "fake.mp3"
    fake.write_bytes(b"not audio" * 20)
    r = client.post("/api/analyses", files={"file": ("fake.mp3", fake.read_bytes())}, data={"mode": "quick"})
    assert r.status_code == 415
    r = client.post("/api/analyses", files={"file": ("x.exe", b"MZ" * 50)}, data={"mode": "quick"})
    assert r.status_code == 415
    r = client.post("/api/analyses", files={"file": ("x.wav", b"")}, data={"mode": "nope"})
    assert r.status_code == 400


def test_unknown_ids_are_404(client):
    assert client.get("/api/analyses/../../etc/passwd").status_code == 404
    assert client.get("/api/analyses/" + "0" * 32).status_code == 404
    assert client.get("/api/analyses/" + "0" * 32 + "/audio").status_code == 404


def test_upload_queues_job(client, groove_wav):
    r = client.post("/api/analyses", files={"file": ("groove.wav", groove_wav.read_bytes())},
                    data={"mode": "quick", "retain": "false"})
    assert r.status_code == 200, r.text
    body = r.json()
    rec = client.get(f"/api/analyses/{body['analysis_id']}").json()
    assert rec["status"] in ("queued", "running", "complete") and rec["retained"] is False
    audio = client.get(f"/api/analyses/{body['analysis_id']}/audio", headers={"Range": "bytes=0-99"})
    assert audio.status_code == 206 and len(audio.content) == 100
    assert client.post(f"/api/jobs/{body['job_id']}/cancel").status_code in (200, 409)
    assert client.delete(f"/api/analyses/{body['analysis_id']}").status_code == 200
