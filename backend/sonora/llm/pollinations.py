"""Pollinations.ai text generation for explanations, Ask SONORA and comparisons.

Pollinations exposes an OpenAI-compatible chat endpoint (default
``https://text.pollinations.ai/openai``) that works without an API key; an optional
``POLLINATIONS_TOKEN`` raises rate limits. Only derived analysis numbers and labels are
sent (``context.py``) — never audio. The same grounding rules as the Claude path apply.
"""

from __future__ import annotations

import json
import logging
import time
from datetime import datetime, timezone
from typing import Iterator

import httpx

from .context import build_context
from .prompts import EXPLAIN_TASK, GROUNDING_RULES

log = logging.getLogger("sonora.llm.pollinations")


def _headers(settings) -> dict:
    h = {"Content-Type": "application/json", "User-Agent": "SONORA/1.0"}
    if settings.pollinations_token:
        h["Authorization"] = f"Bearer {settings.pollinations_token}"
    return h


def _messages(result: dict, user: str, history: list[dict] | None = None, task: str | None = None) -> list[dict]:
    system = GROUNDING_RULES + "\n\n" + build_context(result)
    if task:
        system += "\n\n" + task
    msgs = [{"role": "system", "content": system}]
    for turn in (history or [])[-8:]:
        role = "assistant" if turn.get("role") == "assistant" else "user"
        content = str(turn.get("content", ""))[:4000]
        if content:
            msgs.append({"role": role, "content": content})
    msgs.append({"role": "user", "content": user})
    return msgs


RETRIES = 4


def _backoff(attempt: int, response: httpx.Response | None) -> float:
    retry_after = response.headers.get("retry-after") if response is not None else None
    try:
        return min(30.0, float(retry_after)) if retry_after else min(30.0, 3.0 * 2 ** attempt)
    except ValueError:
        return min(30.0, 3.0 * 2 ** attempt)


def _complete(settings, messages: list[dict], timeout: float = 180.0) -> tuple[str, str]:
    """Non-streaming call. The anonymous tier serves one request at a time, so 429 and
    transient 5xx responses are retried with backoff (honouring Retry-After)."""
    payload = {"model": settings.pollinations_model, "messages": messages, "private": True}
    with httpx.Client(timeout=timeout) as client:
        for attempt in range(RETRIES + 1):
            r = client.post(settings.pollinations_url, headers=_headers(settings), json=payload)
            if r.status_code in (429, 500, 502, 503, 504) and attempt < RETRIES:
                time.sleep(_backoff(attempt, r))
                continue
            r.raise_for_status()
            data = r.json()
            break
    text = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
    return text.strip(), data.get("model") or settings.pollinations_model


def write_explanation(result: dict, settings) -> dict:
    text, model = _complete(settings, _messages(result, EXPLAIN_TASK))
    if not text:
        raise RuntimeError("Empty explanation")
    return {
        "source": "pollinations",
        "model": model,
        "markdown": text,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "data_sent": "Derived analysis values only (no audio) were sent to Pollinations.ai.",
    }


def ask_stream(result: dict, question: str, history: list[dict], settings) -> Iterator[dict]:
    payload = {
        "model": settings.pollinations_model,
        "stream": True,
        "private": True,
        "messages": _messages(result, question[:2000], history,
                              "Answer the listener's question about this recording. Default to under 180 words."),
    }
    model = settings.pollinations_model
    got_text = False
    try:
        with httpx.Client(timeout=httpx.Timeout(180.0, connect=15.0)) as client:
            for attempt in range(RETRIES + 1):
                with client.stream("POST", settings.pollinations_url, headers=_headers(settings), json=payload) as r:
                    if r.status_code in (429, 500, 502, 503, 504) and attempt < RETRIES:
                        wait = _backoff(attempt, r)
                        r.read()
                        if attempt == 0:
                            yield {"type": "notice", "text": "Pollinations is busy; retrying…", "retrying": True}
                        time.sleep(wait)
                        continue
                    if r.status_code == 429:
                        yield {"type": "error", "error": "Pollinations is rate-limiting requests; try again in a moment."}
                        return
                    if r.status_code >= 400:
                        yield {"type": "error", "error": f"Pollinations API error ({r.status_code})."}
                        return
                    for line in r.iter_lines():
                        if not line.startswith("data:"):
                            continue
                        data = line[5:].strip()
                        if data == "[DONE]":
                            break
                        try:
                            chunk = json.loads(data)
                        except json.JSONDecodeError:
                            continue
                        model = chunk.get("model") or model
                        delta = ((chunk.get("choices") or [{}])[0].get("delta") or {}).get("content")
                        if delta:
                            got_text = True
                            yield {"type": "text", "text": delta}
                    break
        if not got_text:
            yield {"type": "error", "error": "Pollinations returned an empty answer."}
            return
        yield {"type": "done", "source": "pollinations", "model": model}
    except httpx.TimeoutException:
        yield {"type": "error", "error": "Pollinations took too long to answer."}
    except httpx.HTTPError:
        yield {"type": "error", "error": "Could not reach Pollinations.ai."}


def compare_summary(results: list[dict], local_points: list[str], settings) -> str:
    parts = [GROUNDING_RULES]
    for i, r in enumerate(results):
        parts.append(f"TRACK {chr(65 + i)} — {r['track']['title']}\n" + build_context(r))
    messages = [
        {"role": "system", "content": "\n\n".join(parts)},
        {"role": "user", "content": "Explain, in under 250 words of Markdown, how these tracks differ and why. "
                                    "Lead with the most important contrasts, refer to tracks by letter and title, and ground every claim "
                                    "in the data. SONORA's computed differences for reference:\n- " + "\n- ".join(local_points)},
    ]
    text, _ = _complete(settings, messages, timeout=240.0)
    if not text:
        raise RuntimeError("Empty summary")
    return text
