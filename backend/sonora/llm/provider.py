"""Route language-model calls to the configured provider (SONORA_LLM_PROVIDER)."""

from __future__ import annotations

from typing import Iterator


def _impl(settings):
    if settings.llm_provider == "anthropic":
        from . import claude

        return claude
    if settings.llm_provider == "pollinations":
        from . import pollinations

        return pollinations
    raise RuntimeError("No language-model provider is configured")


def write_explanation(result: dict, settings) -> dict:
    return _impl(settings).write_explanation(result, settings)


def ask_stream(result: dict, question: str, history: list[dict], settings) -> Iterator[dict]:
    return _impl(settings).ask_stream(result, question, history, settings)


def compare_summary(results: list[dict], local_points: list[str], settings) -> str:
    return _impl(settings).compare_summary(results, local_points, settings)
