"""Public (hosted) mode: every visitor only sees their own analyses, and a browser-held
library can be restored to the server."""

import importlib
import json
import os
import uuid

import pytest

A = {"X-Sonora-Client": "a" * 32}
B = {"X-Sonora-Client": "b" * 32}


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    os.environ["SONORA_DATA_DIR"] = str(tmp_path_factory.mktemp("public-data"))
    os.environ["SONORA_PUBLIC"] = "true"
    import sonora.config as config

    importlib.reload(config)
    import sonora.main as main

    importlib.reload(main)
    from fastapi.testclient import TestClient

    try:
        with TestClient(main.app) as c:
            yield c
    finally:
        os.environ.pop("SONORA_PUBLIC", None)
        importlib.reload(config)
        importlib.reload(main)


def _fake_result(analysis_id: str) -> dict:
    return {
        "schema": "sonora.analysis/test",
        "id": analysis_id,
        "track": {"title": "Restored", "artist": None, "duration": 12.0, "container": "wav", "size_bytes": 1000},
        "analysis": {"mode": "quick", "warnings": []},
        "engine": {"version": "test"},
        "scores": {"energy": {"value": 50}},
        "moods": [{"name": "Calm"}],
        "fingerprint": {"bpm": 100, "key": "C major"},
    }


def test_requires_client_key(client):
    assert client.get("/api/analyses").status_code == 401
    assert client.get("/api/analyses", headers={"X-Sonora-Client": "short"}).status_code == 401
    assert client.get("/api/analyses", headers=A).json() == {"analyses": []}


def test_visitors_are_isolated(client, groove_wav):
    r = client.post("/api/analyses", headers=A, files={"file": ("groove.wav", groove_wav.read_bytes())}, data={"mode": "quick"})
    assert r.status_code == 200, r.text
    aid, job = r.json()["analysis_id"], r.json()["job_id"]
    assert client.get(f"/api/analyses/{aid}", headers=A).json()["retained"] is False
    for path in (f"/api/analyses/{aid}", f"/api/analyses/{aid}/audio", f"/api/jobs/{job}"):
        assert client.get(path, headers=B).status_code == 404, path
    assert client.get("/api/analyses", headers=B).json() == {"analyses": []}
    assert [x["id"] for x in client.get("/api/analyses", headers=A).json()["analyses"]] == [aid]
    assert client.delete(f"/api/analyses/{aid}", headers=B).status_code == 404
    assert client.post(f"/api/jobs/{job}/cancel", headers=B).status_code == 404
    client.post(f"/api/jobs/{job}/cancel", headers=A)
    assert client.delete(f"/api/analyses/{aid}", headers=A).status_code == 200


def test_restore_from_browser(client):
    aid = uuid.uuid4().hex
    body = json.dumps(_fake_result(aid)).encode()
    r = client.post(f"/api/analyses/{aid}/restore", headers=A, files={"result": ("result.json", body, "application/json")})
    assert r.status_code == 200, r.text
    assert r.json()["restored"] == ["result"]
    assert client.get(f"/api/analyses/{aid}/result", headers=A).json()["id"] == aid
    rec = client.get(f"/api/analyses/{aid}", headers=A).json()
    assert rec["status"] == "complete" and rec["summary"]["bpm"] == 100
    # Idempotent for the owner, refused for anyone else.
    assert client.post(f"/api/analyses/{aid}/restore", headers=A, files={"result": ("r.json", body)}).json()["restored"] == []
    assert client.post(f"/api/analyses/{aid}/restore", headers=B, files={"result": ("r.json", body)}).status_code == 409
    assert client.get(f"/api/analyses/{aid}/result", headers=B).status_code == 404
    # No audio on the server, so re-analysis asks for a restore first.
    assert client.post(f"/api/analyses/{aid}/reanalyse", headers=A, json={"mode": "quick"}).status_code == 410


def test_restore_rejects_foreign_payloads(client):
    aid = uuid.uuid4().hex
    wrong = json.dumps(_fake_result(uuid.uuid4().hex)).encode()
    assert client.post(f"/api/analyses/{aid}/restore", headers=A, files={"result": ("r.json", wrong)}).status_code == 400
    assert client.post(f"/api/analyses/{aid}/restore", headers=A, files={"result": ("r.json", b"{not json")}).status_code == 400


def test_shared_settings_are_locked(client):
    assert client.put("/api/settings", headers=A, json={"history_enabled": True}).status_code == 403
    assert client.post("/api/maintenance/cleanup", headers=A).status_code == 403
    sysinfo = client.get("/api/system").json()
    assert sysinfo["public"] is True and sysinfo["storage"]["location"] == "your browser"


def test_ai_summary_is_written_once_after_results(client, monkeypatch):
    import sonora.llm.provider as provider

    calls = []

    def fake(result, settings):
        calls.append(result["id"])
        return {"source": "test", "model": "fake", "markdown": "**Summary**", "created_at": "now", "data_sent": "Derived values only."}

    monkeypatch.setattr(provider, "write_explanation", fake)
    aid = uuid.uuid4().hex
    body = _fake_result(aid)
    body["disclosures"] = ["No data was sent to any external AI provider for this analysis."]
    client.post(f"/api/analyses/{aid}/restore", headers=A, files={"result": ("r.json", json.dumps(body).encode())})
    assert client.post(f"/api/analyses/{aid}/summary", headers=B).status_code == 404
    first = client.post(f"/api/analyses/{aid}/summary", headers=A)
    assert first.status_code == 200 and first.json()["markdown"] == "**Summary**"
    again = client.post(f"/api/analyses/{aid}/summary", headers=A).json()
    assert again["model"] == "fake" and calls == [aid]
    saved = client.get(f"/api/analyses/{aid}/result", headers=A).json()
    assert saved["llm_explanation"]["markdown"] == "**Summary**"
    assert saved["disclosures"][0].startswith("Only derived numerical")
