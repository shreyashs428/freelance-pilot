from __future__ import annotations

import asyncio

import respx
from fastapi.testclient import TestClient

from app.main import create_app, sse_stream
from tests.conftest import BASE, FakeProvider, collect, make_settings, parse_sse, text_turn, tool_turn

H = {"X-Internal-Key": "secret-key"}


def test_chat_endpoint_streams_contract_events() -> None:
    p = FakeProvider("claude", [tool_turn(("c1", "list_prospects", {"stage": "proposal"})), text_turn("You have one deal in proposal.")])
    client = TestClient(create_app(make_settings(anthropic_api_key="a"), provider_factory=lambda s: [p]))
    with respx.mock(base_url=BASE, assert_all_called=False) as backend:
        backend.get("/prospects").respond(200, json=[{"id": "p1", "name": "Jane", "stage": "proposal", "value": 4000}])
        backend.get("/prospects/p1").respond(200, json={"id": "p1", "name": "Jane", "stage": "proposal"})
        backend.get("/ai/memories").respond(200, json=[{"id": "m1", "content": "Jane prefers proposals as a one-page PDF", "category": "client", "pinned": False}])
        res = client.post("/v1/agent/chat", headers=H, json={
            "userToken": "tok",
            "messages": [{"role": "user", "content": "what's in proposal?"}],
            "context": {"page": "/prospects/p1", "entityType": "prospect", "entityId": "p1"},
            "user": {"name": "Ada", "timezone": "Europe/Berlin", "currency": "EUR", "hourlyRate": 80},
        })
        assert backend.routes[0].calls[0].request.headers["Authorization"] == "Bearer tok"
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/event-stream")
    assert res.headers["cache-control"] == "no-cache" and res.headers["x-accel-buffering"] == "no"
    events = parse_sse(res.text)
    assert [e["type"] for e in events] == ["start", "status", "tool_call", "tool_result", "text", "text", "title", "run", "done"]
    assert "Europe/Berlin" in p.systems[0] and "Jane" in p.systems[0]
    assert '<memory id="m1"' in p.systems[0] and "one-page PDF" in p.systems[0]
    assert events[-3]["title"]  # heuristic title (the fake provider has no JSON reply)
    run = events[-2]
    assert run["provider"] == "claude" and run["steps"] == 2 and run["memory"]["used"] == 1 and run["outcome"] == "ok"
    assert run["tools"][0]["name"] == "list_prospects" and run["tools"][0]["ok"] is True
    assert isinstance(events[3]["durationMs"], int)
    assert "tok" not in res.text  # the user token never leaks into events


def test_chat_needs_messages_or_decision() -> None:
    client = TestClient(create_app(make_settings(groq_api_key="g"), provider_factory=lambda s: [FakeProvider()]))
    res = client.post("/v1/agent/chat", headers=H, json={"userToken": "tok", "messages": []})
    assert res.status_code == 422


async def test_heartbeat_is_sent_while_waiting() -> None:
    async def slow_events():
        await asyncio.sleep(0.25)
        yield {"type": "text", "delta": "late"}
        yield {"type": "done"}

    frames = await collect(sse_stream(slow_events(), heartbeat=0.05, timeout=5))
    assert ": ping\n\n" in frames
    assert frames[-1] == 'data: {"type": "done"}\n\n'


async def test_deadline_emits_error_and_done() -> None:
    async def never():
        await asyncio.sleep(10)
        yield {"type": "done"}

    frames = await collect(sse_stream(never(), heartbeat=0.05, timeout=0.15))
    assert '"type": "error"' in frames[-2] and frames[-1] == 'data: {"type": "done"}\n\n'


async def test_done_is_added_if_producer_crashes() -> None:
    async def broken():
        yield {"type": "text", "delta": "hi"}
        raise RuntimeError("boom")

    frames = await collect(sse_stream(broken(), heartbeat=1, timeout=5))
    assert [f.split('"type": "')[1].split('"')[0] for f in frames] == ["text", "error", "done"]
