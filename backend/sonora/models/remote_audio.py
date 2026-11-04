"""Optional remote audio-language model (e.g. MOSS-Audio served on a GPU machine).

MOSS-Audio (4.6B-8.6B parameters) cannot run on CPU-class hardware, but it can be served
elsewhere — for example with SGLang, which exposes an OpenAI-compatible chat API. When
``SONORA_REMOTE_AUDIO_LLM_URL`` is set *and* the user ticks the per-analysis consent box,
Deep analysis sends one 30-second, 16 kHz mono WAV excerpt (the most energetic part of the
track) to that endpoint and shows the model's description as a clearly labelled, separate
"audio-language model" caption. It never feeds the six dimensions or mood scores.

Request format: ``POST {url}/chat/completions`` with an OpenAI-style ``input_audio`` content
part (base64 WAV). Servers that use a different audio message format need an adapter here.
"""

from __future__ import annotations

import base64
import io
import wave

import httpx
import numpy as np

PROMPT = ("Describe this music excerpt for a music producer: genre and style, instrumentation, vocals, "
          "tempo feel, production character, and its emotional quality. Be concise (under 120 words) "
          "and only describe what you can hear.")


def _wav_bytes(y16: np.ndarray, sr: int = 16000) -> bytes:
    pcm = (np.clip(y16, -1, 1) * 32767).astype("<i2").tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm)
    return buf.getvalue()


def pick_excerpt(y16: np.ndarray, sr: int = 16000, seconds: float = 30.0) -> tuple[np.ndarray, float]:
    """The 30 s span with the highest RMS (falls back to the whole clip if shorter)."""
    n = int(seconds * sr)
    if len(y16) <= n:
        return y16, 0.0
    # Energy per 1 s block via a cumulative sum (O(N)), then the best run of 30 blocks.
    blocks = len(y16) // sr
    sq = np.cumsum(np.concatenate([[0.0], y16[: blocks * sr].astype(np.float64) ** 2]))
    energy = sq[sr::sr] - sq[:-sr:sr]
    win = int(seconds)
    csum = np.concatenate([[0.0], np.cumsum(energy)])
    sums = csum[win:] - csum[:-win]
    start = int(np.argmax(sums)) * sr
    return y16[start:start + n], start / sr


def describe(y16: np.ndarray, url: str, model: str | None, api_key: str | None, timeout: float = 120.0,
             transport: httpx.BaseTransport | None = None) -> dict:
    excerpt, start = pick_excerpt(y16)
    payload = {
        "model": model or "moss-audio",
        "max_tokens": 400,
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": PROMPT},
            {"type": "input_audio", "input_audio": {"data": base64.b64encode(_wav_bytes(excerpt)).decode(), "format": "wav"}},
        ]}],
    }
    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
    with httpx.Client(timeout=timeout, transport=transport) as client:
        r = client.post(url.rstrip("/") + "/chat/completions", json=payload, headers=headers)
        r.raise_for_status()
        data = r.json()
    text = (data.get("choices") or [{}])[0].get("message", {}).get("content", "")
    if isinstance(text, list):
        text = " ".join(part.get("text", "") for part in text if isinstance(part, dict))
    return {
        "source": "remote-audio-llm",
        "model": data.get("model") or model,
        "endpoint_host": httpx.URL(url).host,
        "excerpt": {"start_s": round(start, 2), "duration_s": round(len(excerpt) / 16000, 2)},
        "text": str(text).strip(),
        "disclosure": "A 30-second excerpt of this recording was sent to the configured remote model at the user's request.",
    }
