from __future__ import annotations

import json
import os
from datetime import datetime
from typing import Any, AsyncIterator, Callable
from zoneinfo import ZoneInfo

import httpx
import pytest
import respx

from app.backend_client import BackendClient
from app.config import Settings
from app.errors import ProviderError
from app.providers.base import ChatMessage, Provider, StreamChunk, TextDelta, ToolCall, ToolSpec, TurnComplete, Usage
from app.tools.base import ToolContext, UserProfile

BASE = "http://backend.test/api"
TOKEN = "user-jwt-token"
NOW = datetime(2026, 12, 16, 10, 0, tzinfo=ZoneInfo("UTC"))  # a Wednesday


# The suite must not depend on the shell it runs in: a developer with ANTHROPIC_API_KEY (or APP_ENV,
# EMBEDDINGS_PROVIDER, RAG_*...) exported got failing tests, and tests that expect "no provider"
# would have called the real API with that key. Settings read the process environment, so every
# variable that maps to a setting is removed before any test (or `app.main`, which builds an app at
# import) reads it, and `make_settings` passes every field explicitly (init values beat the environment).
for _name in Settings.model_fields:
    os.environ.pop(_name.upper(), None)
_DEFAULTS: dict[str, Any] = {name: field.get_default(call_default_factory=True) for name, field in Settings.model_fields.items()}


def make_settings(**overrides: Any) -> Settings:
    base: dict[str, Any] = {**_DEFAULTS, "backend_url": BASE, "app_env": "development", "ai_service_key": "secret-key", "rag_db_path": ":memory:"}
    base.update(overrides)
    return Settings(_env_file=None, **base)


@pytest.fixture
def backend_mock() -> Any:
    with respx.mock(base_url=BASE, assert_all_called=False) as mock:
        yield mock


@pytest.fixture
async def ctx(backend_mock: Any) -> AsyncIterator[ToolContext]:
    async with httpx.AsyncClient() as http:
        client = BackendClient(BASE, TOKEN, http=http)
        yield ToolContext(backend=client, user=UserProfile(name="Ada", timezone="UTC", currency="EUR", hourly_rate=90), tz=ZoneInfo("UTC"), now=NOW)


def text_turn(text: str) -> list[StreamChunk]:
    """A model turn that streams `text` in two chunks and ends."""
    half = max(1, len(text) // 2)
    return [TextDelta(text[:half]), TextDelta(text[half:]), TurnComplete(ChatMessage("assistant", text), "end", Usage(10, 5))]


def tool_turn(*calls: tuple[str, str, dict[str, Any]], text: str = "") -> list[StreamChunk]:
    tcs = [ToolCall(cid, name, args) for cid, name, args in calls]
    chunks: list[StreamChunk] = [TextDelta(text)] if text else []
    chunks.append(TurnComplete(ChatMessage("assistant", text, tool_calls=tcs), "tool_use", Usage(10, 5)))
    return chunks


class FakeProvider(Provider):
    """Replays scripted turns; an Exception entry is raised (after any chunks before it)."""

    label = "Fake"

    def __init__(self, name: str = "claude", script: list[Any] | None = None, json_replies: list[Any] | None = None) -> None:
        self.name = name
        self.model = f"{name}-model"
        self.script = list(script or [])
        self.json_replies = list(json_replies or [])
        self.calls: list[list[ChatMessage]] = []
        self.systems: list[str] = []
        self.tools_seen: list[list[ToolSpec]] = []
        self.json_prompts: list[str] = []

    async def stream_turn(self, system: str, messages: list[ChatMessage], tools: list[ToolSpec]) -> AsyncIterator[StreamChunk]:
        self.systems.append(system)
        self.tools_seen.append(list(tools))
        self.calls.append([ChatMessage(m.role, m.content, list(m.tool_calls), list(m.tool_results)) for m in messages])
        if not self.script:
            raise ProviderError(self.name, "script exhausted")
        turn = self.script.pop(0)
        if isinstance(turn, Exception):
            raise turn
        for chunk in turn:
            if isinstance(chunk, Exception):
                raise chunk
            yield chunk

    async def complete_json(self, system: str, prompt: str) -> str:
        self.json_prompts.append(prompt)
        if not self.json_replies:
            raise ProviderError(self.name, "no reply")
        reply = self.json_replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply if isinstance(reply, str) else json.dumps(reply)


def parse_sse(body: str) -> list[dict[str, Any]]:
    events = []
    for frame in body.split("\n\n"):
        frame = frame.strip()
        if frame.startswith("data:"):
            events.append(json.loads(frame[5:].strip()))
    return events


async def collect(agen: AsyncIterator[dict[str, Any]]) -> list[dict[str, Any]]:
    return [e async for e in agen]


def types(events: list[dict[str, Any]]) -> list[str]:
    return [e["type"] for e in events]


@pytest.fixture
def settings_factory() -> Callable[..., Settings]:
    return make_settings
