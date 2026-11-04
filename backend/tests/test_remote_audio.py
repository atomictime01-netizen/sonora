"""The optional remote audio-language provider, against a mocked OpenAI-compatible server."""

import base64
import json

import httpx
import numpy as np

from sonora.models.remote_audio import describe, pick_excerpt


def test_excerpt_is_the_loudest_30s():
    sr = 16000
    y = np.zeros(sr * 90, dtype=np.float32)
    y[sr * 50: sr * 80] = 0.5
    ex, start = pick_excerpt(y, sr)
    assert len(ex) == sr * 30 and 45 <= start <= 52


def test_describe_sends_one_wav_excerpt():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        seen["url"] = str(request.url)
        seen["auth"] = request.headers.get("authorization")
        part = body["messages"][0]["content"][1]
        seen["wav"] = base64.b64decode(part["input_audio"]["data"])[:4]
        return httpx.Response(200, json={"model": "moss-audio-8b", "choices": [{"message": {"content": "Warm acoustic folk."}}]})

    y = (0.1 * np.sin(np.arange(16000 * 40) / 10)).astype(np.float32)
    out = describe(y, "http://gpu-box:30000/v1", "moss-audio-8b", "k123", transport=httpx.MockTransport(handler))
    assert seen["url"] == "http://gpu-box:30000/v1/chat/completions"
    assert seen["auth"] == "Bearer k123" and seen["wav"] == b"RIFF"
    assert out["text"] == "Warm acoustic folk." and out["excerpt"]["duration_s"] == 30.0
    assert out["endpoint_host"] == "gpu-box"
