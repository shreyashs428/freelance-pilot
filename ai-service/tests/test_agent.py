from __future__ import annotations

import asyncio
import json

import httpx

from app.agent import ActionDecision, Agent, HistoryItem, PendingAction, normalize_history
from app.errors import ProviderError
from app.providers.base import TextDelta
from tests.conftest import FakeProvider, collect, text_turn, tool_turn, types

TASK = {"id": "t1", "title": "Draft proposal", "status": "todo", "priority": "high", "dueDate": "2026-12-18", "subtaskCount": 0}


def agent(ctx, *providers, **kw) -> Agent:
    return Agent(providers=list(providers), ctx=ctx, **kw)


def user(text: str) -> list[HistoryItem]:
    return [HistoryItem("user", text)]


async def test_plain_answer_streams_text_and_ends_with_done(ctx) -> None:
    p = FakeProvider("claude", [text_turn("Hello Ada!")])
    events = await collect(agent(ctx, p).run(user("hi")))
    assert types(events) == ["start", "text", "text", "run", "done"]
    assert events[0] == {"type": "start", "provider": "claude", "model": "claude-model"}
    assert "".join(e["delta"] for e in events if e["type"] == "text") == "Hello Ada!"


async def test_system_prompt_has_user_date_and_context(ctx) -> None:
    p = FakeProvider("claude", [text_turn("ok")])
    a = agent(ctx, p, context={"page": "/prospects/p1", "entityType": "prospect", "entityId": "p1"}, context_entity={"id": "p1", "name": "Jane"})
    await collect(a.run(user("summarise this prospect")))
    system = p.systems[0]
    assert "Ada" in system and "2026-12-16" in system and "Wednesday" in system and "EUR" in system
    assert "p1" in system and "This prospect" in system and "Jane" in system


async def test_tool_round_trip(ctx, backend_mock) -> None:
    backend_mock.post("/tasks").respond(200, json=TASK)
    p = FakeProvider("claude", [
        tool_turn(("c1", "create_task", {"title": "Draft proposal", "dueDate": "2026-12-18"}), text="On it."),
        text_turn("Created **Draft proposal** for Friday."),
    ])
    events = await collect(agent(ctx, p).run(user("add a task")))
    assert types(events) == ["start", "text", "status", "tool_call", "tool_result", "text", "text", "run", "done"]
    status = next(e for e in events if e["type"] == "status")
    assert status["text"] == "Creating the task…"
    result = next(e for e in events if e["type"] == "tool_result")
    assert result["ok"] is True and result["id"] == "c1" and result["summary"] == "Created task “Draft proposal” due 2026-12-18"
    assert result["data"]["id"] == "t1"
    # second turn got the tool result as compact JSON
    tool_msg = p.calls[1][-1]
    assert tool_msg.role == "tool" and json.loads(tool_msg.tool_results[0].content)["ok"] is True
    # text from the second step is separated from the first
    second_text = [e["delta"] for e in events if e["type"] == "text"][1]
    assert second_text.startswith("\n\n")


async def test_parallel_tool_calls_run_concurrently(ctx, backend_mock) -> None:
    async def slow(payload):
        async def handler(request):
            await asyncio.sleep(0.2)
            return httpx.Response(200, json=payload)
        return handler

    backend_mock.get("/tasks").mock(side_effect=await slow([TASK]))
    backend_mock.get("/prospects").mock(side_effect=await slow([]))
    backend_mock.get("/follow-ups").mock(side_effect=await slow([]))
    p = FakeProvider("claude", [
        tool_turn(("a", "list_tasks", {}), ("b", "list_prospects", {}), ("c", "list_follow_ups", {})),
        text_turn("Here's your overview."),
    ])
    loop = asyncio.get_running_loop()
    t0 = loop.time()
    events = await collect(agent(ctx, p).run(user("overview")))
    assert loop.time() - t0 < 0.5  # three 0.2s calls in parallel, not 0.6s
    assert [e["id"] for e in events if e["type"] == "tool_call"] == ["a", "b", "c"]
    assert sorted(e["id"] for e in events if e["type"] == "tool_result") == ["a", "b", "c"]
    assert len(p.calls[1][-1].tool_results) == 3  # all results in one message


async def test_failed_tool_is_reported_and_loop_continues(ctx, backend_mock) -> None:
    backend_mock.get("/tasks/missing").respond(404, json={"statusCode": 404, "message": "Task not found"})
    p = FakeProvider("claude", [tool_turn(("c1", "get_task", {"taskId": "missing"})), text_turn("I couldn't find that task.")])
    events = await collect(agent(ctx, p).run(user("open task")))
    result = next(e for e in events if e["type"] == "tool_result")
    assert result["ok"] is False and result["summary"] == "Not found: Task not found"
    assert p.calls[1][-1].tool_results[0].is_error is True
    assert types(events)[-1] == "done"


async def test_destructive_tool_emits_confirm_and_does_not_delete(ctx, backend_mock) -> None:
    backend_mock.get("/tasks/t1").respond(200, json=TASK)
    delete = backend_mock.delete("/tasks/t1").respond(200, json={"ok": True})
    p = FakeProvider("claude", [tool_turn(("c1", "delete_task", {"taskId": "t1"}))])
    events = await collect(agent(ctx, p).run(user("delete the proposal task")))
    assert types(events)[-3:] == ["confirm", "run", "done"]
    confirm = events[-3]
    assert confirm["name"] == "delete_task" and confirm["input"] == {"taskId": "t1"}
    assert confirm["summary"] == "Delete task “Draft proposal”?"
    assert len(confirm["id"]) == 36
    assert not delete.called
    assert "tool_call" not in types(events)
    assert len(p.calls) == 1  # the stream stopped; no further model turn


async def test_confirm_for_missing_entity_is_fed_back_instead(ctx, backend_mock) -> None:
    backend_mock.get("/tasks/ghost").respond(404, json={"statusCode": 404, "message": "Task not found"})
    p = FakeProvider("claude", [tool_turn(("c1", "delete_task", {"taskId": "ghost"})), text_turn("That task doesn't exist.")])
    events = await collect(agent(ctx, p).run(user("delete it")))
    assert "confirm" not in types(events)
    assert p.calls[1][-1].tool_results[0].is_error is True


async def test_approved_action_executes_and_wraps_up(ctx, backend_mock) -> None:
    backend_mock.get("/tasks/t1").respond(200, json=TASK)
    delete = backend_mock.delete("/tasks/t1").respond(200, json={"ok": True})
    p = FakeProvider("claude", [text_turn("Deleted **Draft proposal**.")])
    history = [HistoryItem("user", "delete the proposal task"), HistoryItem("assistant", "I'll need your confirmation.")]
    events = await collect(agent(ctx, p).run(
        history,
        PendingAction("act-1", "delete_task", {"taskId": "t1"}),
        ActionDecision("act-1", True),
    ))
    assert delete.called
    assert types(events)[:2] == ["tool_call", "tool_result"]
    assert events[1]["ok"] is True and events[1]["summary"] == "Deleted task “Draft proposal”"
    assert types(events)[-1] == "done" and "text" in types(events)
    sent = p.calls[0]
    assert sent[-2].role == "assistant" and sent[-2].tool_calls[0].id == "act-1"
    assert sent[-1].role == "tool"
    assert "approved the pending action" in p.systems[0]


async def test_rejected_action_acknowledges_without_model_call(ctx, backend_mock) -> None:
    delete = backend_mock.delete("/tasks/t1").respond(200, json={"ok": True})
    p = FakeProvider("claude", [])
    events = await collect(agent(ctx, p).run(user("delete"), PendingAction("a", "delete_task", {"taskId": "t1"}), ActionDecision("a", False)))
    assert types(events) == ["text", "run", "done"] and "won't" in events[0]["delta"]
    assert not delete.called and p.calls == []


async def test_decision_for_unknown_action_errors(ctx) -> None:
    events = await collect(agent(ctx, FakeProvider()).run(user("x"), PendingAction("a", "delete_task", {"taskId": "t1"}), ActionDecision("b", True)))
    assert types(events) == ["error", "run", "done"]


async def test_cannot_approve_a_non_gated_tool(ctx) -> None:
    events = await collect(agent(ctx, FakeProvider()).run(user("x"), PendingAction("a", "create_task", {"title": "x"}), ActionDecision("a", True)))
    assert types(events) == ["error", "run", "done"]


async def test_fallback_to_next_provider_before_any_text(ctx) -> None:
    first = FakeProvider("claude", [ProviderError("claude", "HTTP 500", status=500)])
    second = FakeProvider("groq", [text_turn("From Groq.")])
    events = await collect(agent(ctx, first, second).run(user("hi")))
    assert types(events) == ["start", "status", "start", "text", "text", "run", "done"]
    assert events[1] == {"type": "status", "text": "Switching to Groq…"}
    assert events[2]["provider"] == "groq"


async def test_failed_provider_is_not_retried_on_later_steps(ctx, backend_mock) -> None:
    backend_mock.get("/dashboard").respond(200, json={"tasks": {}, "prospects": {}, "followUps": {}})
    first = FakeProvider("claude", [RuntimeError("boom")])
    second = FakeProvider("gemini", [tool_turn(("c", "get_dashboard", {})), text_turn("Done.")])
    events = await collect(agent(ctx, first, second).run(user("how am I doing")))
    assert len(first.calls) == 1 and len(second.calls) == 2
    assert types(events)[-1] == "done"


async def test_mid_stream_failure_emits_error_and_stops(ctx) -> None:
    first = FakeProvider("claude", [[TextDelta("Partial ans"), ProviderError("claude", "connection reset")]])
    second = FakeProvider("groq", [text_turn("never used")])
    events = await collect(agent(ctx, first, second).run(user("hi")))
    assert types(events) == ["start", "text", "error", "run", "done"]
    assert second.calls == []


async def test_all_providers_failing(ctx) -> None:
    a = FakeProvider("claude", [ProviderError("claude", "429", status=429)])
    b = FakeProvider("groq", [ProviderError("groq", "401", status=401)])
    events = await collect(agent(ctx, a, b).run(user("hi")))
    assert types(events) == ["start", "status", "start", "error", "run", "done"]
    assert "unavailable" in events[-3]["message"]


async def test_max_steps_stops_the_loop(ctx, backend_mock) -> None:
    backend_mock.get("/search").respond(200, json={"tasks": [], "prospects": [], "projects": []})
    p = FakeProvider("claude", [tool_turn((f"c{i}", "search", {"q": "x"})) for i in range(5)])
    events = await collect(agent(ctx, p, max_steps=3).run(user("loop forever")))
    assert len(p.calls) == 3
    assert types(events).count("tool_call") == 3
    assert events[-3]["type"] == "text" and "continue" in events[-3]["delta"]
    assert events[-1]["type"] == "done"


async def test_session_expired_stops_the_agent(ctx, backend_mock) -> None:
    backend_mock.get("/dashboard").respond(401, json={"statusCode": 401, "message": "Unauthorized"})
    p = FakeProvider("claude", [tool_turn(("c", "get_dashboard", {})), text_turn("unreachable")])
    events = await collect(agent(ctx, p).run(user("status")))
    assert types(events)[-4:] == ["tool_result", "error", "run", "done"]
    assert "session expired" in events[-3]["message"].lower()
    assert len(p.calls) == 1


async def test_invalid_tool_input_is_returned_to_model(ctx, backend_mock) -> None:
    route = backend_mock.post("/tasks").respond(200, json=TASK)
    p = FakeProvider("claude", [tool_turn(("c", "create_task", {"title": "x", "priority": "asap"})), text_turn("Fixed.")])
    events = await collect(agent(ctx, p).run(user("add")))
    result = next(e for e in events if e["type"] == "tool_result")
    assert result["ok"] is False and "priority must be one of" in result["summary"]
    assert not route.called


async def test_disconnect_stops_between_steps(ctx, backend_mock) -> None:
    backend_mock.get("/dashboard").respond(200, json={})
    state = {"n": 0}

    async def is_disconnected() -> bool:
        state["n"] += 1
        return state["n"] > 1

    p = FakeProvider("claude", [tool_turn(("c", "get_dashboard", {})), text_turn("never")])
    events = await collect(agent(ctx, p, is_disconnected=is_disconnected).run(user("hi")))
    assert len(p.calls) == 1 and types(events)[-1] == "done"


async def test_no_user_message_is_an_error(ctx) -> None:
    events = await collect(agent(ctx, FakeProvider()).run([HistoryItem("assistant", "hello")]))
    assert types(events) == ["error", "run", "done"]


def test_history_is_normalised() -> None:
    msgs = normalize_history([
        HistoryItem("assistant", "greeting"), HistoryItem("user", "a"), HistoryItem("user", "b"),
        HistoryItem("assistant", ""), HistoryItem("assistant", "c"),
    ])
    assert [(m.role, m.content) for m in msgs] == [("user", "a\n\nb"), ("assistant", "c")]
