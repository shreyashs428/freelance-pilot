"""Model providers and the factory that builds the fallback chain from settings."""

from __future__ import annotations

from ..config import Settings
from .base import LABELS, ChatMessage, Provider, TextDelta, ToolCall, ToolResult, ToolSpec, TurnComplete, Usage


def build_providers(settings: Settings) -> list[Provider]:
    """Instantiate every configured provider, in fallback order."""
    providers: list[Provider] = []
    for name in settings.configured_providers():
        if name == "claude":
            from .claude import ClaudeProvider

            providers.append(
                ClaudeProvider(
                    settings.anthropic_api_key,
                    settings.claude_model,
                    timeout=settings.provider_timeout_seconds,
                    server_fallback=settings.claude_server_fallback,
                )
            )
        elif name == "groq":
            from .groq import GroqProvider

            providers.append(GroqProvider(settings.groq_api_key, settings.groq_model, timeout=settings.provider_timeout_seconds))
        elif name == "gemini":
            from .gemini import GeminiProvider

            providers.append(GeminiProvider(settings.gemini_api_key, settings.gemini_model, timeout=settings.provider_timeout_seconds))
    return providers


__all__ = [
    "LABELS",
    "ChatMessage",
    "Provider",
    "TextDelta",
    "ToolCall",
    "ToolResult",
    "ToolSpec",
    "TurnComplete",
    "Usage",
    "build_providers",
]
