"""Claude integration for written explanations, Ask SONORA and comparisons.

Only derived analysis data is sent (see ``context.py``); audio never leaves the machine.
The API key is read server-side from the environment by the Anthropic SDK.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Iterator

import anthropic

from .context import build_context
from .prompts import EXPLAIN_TASK, GROUNDING_RULES

log = logging.getLogger("sonora.llm")

FALLBACK_BETA = "server-side-fallback-2026-07-01"

def _client() -> anthropic.Anthropic:
    from ..config import settings

    # Explicit key and base URL: never inherit ambient credentials or proxies from the host.
    return anthropic.Anthropic(api_key=settings.anthropic_api_key, base_url=settings.anthropic_base_url,
                               max_retries=2, timeout=180.0)


def _system(result: dict, task: str | None = None) -> list[dict]:
    blocks = [
        {"type": "text", "text": GROUNDING_RULES},
        # The analysis context is stable across a conversation, so it is cached.
        {"type": "text", "text": build_context(result), "cache_control": {"type": "ephemeral"}},
    ]
    if task:
        blocks.append({"type": "text", "text": task})
    return blocks


def _text_of(message) -> str:
    return "".join(getattr(b, "text", "") for b in message.content if getattr(b, "type", "") == "text").strip()


def write_explanation(result: dict, settings) -> dict:
    client = _client()
    with client.beta.messages.stream(
        model=settings.anthropic_model,
        max_tokens=4000,
        betas=[FALLBACK_BETA],
        fallbacks="default",
        output_config={"effort": settings.llm_effort},
        system=_system(result),
        messages=[{"role": "user", "content": EXPLAIN_TASK}],
    ) as stream:
        message = stream.get_final_message()
    if message.stop_reason == "refusal":
        raise RuntimeError("The model declined to write an explanation")
    text = _text_of(message)
    if not text:
        raise RuntimeError("Empty explanation")
    return {
        "source": "claude",
        "model": getattr(message, "model", settings.anthropic_model),
        "markdown": text,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "data_sent": "Derived analysis values only (no audio).",
    }


def ask_stream(result: dict, question: str, history: list[dict], settings) -> Iterator[dict]:
    """Yield {'type': 'text', 'text': ...} chunks, then {'type': 'done', ...}."""
    messages = []
    for turn in history[-8:]:
        role = "assistant" if turn.get("role") == "assistant" else "user"
        content = str(turn.get("content", ""))[:4000]
        if content:
            messages.append({"role": role, "content": content})
    # The API requires the conversation to start with a user turn.
    while messages and messages[0]["role"] != "user":
        messages.pop(0)
    messages.append({"role": "user", "content": question[:2000]})
    client = _client()
    try:
        with client.beta.messages.stream(
            model=settings.anthropic_model,
            max_tokens=2000,
            betas=[FALLBACK_BETA],
            fallbacks="default",
            output_config={"effort": settings.llm_effort},
            system=_system(result, "Answer the listener's question about this recording. Default to under 180 words."),
            messages=messages,
        ) as stream:
            for text in stream.text_stream:
                yield {"type": "text", "text": text}
            message = stream.get_final_message()
        if message.stop_reason == "refusal":
            yield {"type": "error", "error": "The model declined to answer this question."}
            return
        yield {"type": "done", "source": "claude", "model": getattr(message, "model", settings.anthropic_model)}
    except anthropic.AuthenticationError:
        yield {"type": "error", "error": "The Anthropic API key was rejected."}
    except anthropic.RateLimitError:
        yield {"type": "error", "error": "Rate limited by the Anthropic API; try again shortly."}
    except anthropic.APIStatusError as exc:
        yield {"type": "error", "error": f"Anthropic API error ({exc.status_code})."}
    except anthropic.APIConnectionError:
        yield {"type": "error", "error": "Could not reach the Anthropic API."}


def compare_summary(results: list[dict], local_points: list[str], settings) -> str:
    """Optional LLM prose for the comparison view, grounded in each track's context."""
    client = _client()
    parts = [{"type": "text", "text": GROUNDING_RULES}]
    for i, r in enumerate(results):
        parts.append({"type": "text", "text": f"TRACK {chr(65 + i)} — {r['track']['title']}\n" + build_context(r)})
    with client.beta.messages.stream(
        model=settings.anthropic_model,
        max_tokens=2500,
        betas=[FALLBACK_BETA],
        fallbacks="default",
        output_config={"effort": settings.llm_effort},
        system=parts,
        messages=[{"role": "user", "content": "Explain, in under 250 words of Markdown, how these tracks differ and why. "
                   "Lead with the most important contrasts, refer to tracks by letter and title, and ground every claim in the data. "
                   "SONORA's computed differences for reference:\n- " + "\n- ".join(local_points)}],
    ) as stream:
        message = stream.get_final_message()
    if message.stop_reason == "refusal":
        raise RuntimeError("declined")
    return _text_of(message)
