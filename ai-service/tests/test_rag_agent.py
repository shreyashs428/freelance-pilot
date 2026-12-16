from __future__ import annotations

import json

from app.agent import Agent, HistoryItem
from app.rag.citations import CitationGuard, RefRegistry, check_citations
from app.rag.service import RagContext, RagService
from app.rag.store import RagStore
from app.tools.base import ToolContext
from tests.conftest import FakeProvider, collect, make_settings, text_turn, tool_turn, types
from tests.rag_helpers import NOW, UTC, FakeBackend, eval_corpus


def rag_ctx() -> RagContext:
    service = RagService(make_settings(), store=RagStore(":memory:"))
    return RagContext(service, FakeBackend("u1", eval_corpus()["items"]), providers=[], tz=UTC, now=NOW)  # type: ignore[arg-type]


def with_rag(ctx: ToolContext, rag: RagContext | None = None) -> ToolContext:
    return ToolContext(backend=ctx.backend, user=ctx.user, tz=ctx.tz, now=ctx.now, rag=rag or rag_ctx())


def user(text: str) -> list[HistoryItem]:
    return [HistoryItem("user", text)]


async def test_search_knowledge_tool_emits_sources_with_stable_refs_across_searches(ctx) -> None:
    rctx = with_rag(ctx)
    p = FakeProvider("claude", [
        tool_turn(("s1", "search_knowledge", {"query": "Acme payment milestones"})),
        tool_turn(("s2", "search_knowledge", {"query": "Acme moodboard deadline", "prospectId": "p-acme"})),
        text_turn("You agreed to three milestones [1] and the moodboard is due 18 Dec [2]."),
    ])
    events = await collect(Agent(providers=[p], ctx=rctx).run(user("create a summary of acme")))  # router: no pre-retrieval
    assert "status" in types(events) and types(events).count("sources") == 2
    first, second = [e for e in events if e["type"] == "sources"]
    refs1 = [i["ref"] for i in first["items"]]
    refs2 = [i["ref"] for i in second["items"]]
    assert refs1 == list(range(1, len(refs1) + 1))
    assert refs2 and min(refs2) == len(refs1) + 1  # numbering continues; repeated chunks are not re-emitted
    assert set(refs1).isdisjoint(refs2)
    item = first["items"][0]
    assert {"ref", "title", "sourceType", "entityId", "snippet", "score"} <= set(item)
    assert any(i.get("prospectId") == "p-acme" for i in first["items"])
    # the model got numbered passages; the second search re-used refs for chunks it had already seen
    second_payload = json.loads(p.calls[2][-1].tool_results[0].content)
    passage_refs = [x["ref"] for x in second_payload["result"]["passages"]]
    assert set(passage_refs) >= set(refs2) and any(r in refs1 for r in passage_refs)
    result = next(e for e in events if e["type"] == "tool_result")
    assert result["name"] == "search_knowledge" and result["data"]["refs"] == refs1


async def test_knowledge_question_triggers_preretrieval_and_grounded_prompt(ctx) -> None:
    p = FakeProvider("claude", [text_turn("You promised the revised proposal by 12 Dec [1].")])
    events = await collect(Agent(providers=[p], ctx=with_rag(ctx)).run(user("What did I promise Acme?")))
    assert types(events)[:5] == ["start", "status", "tool_call", "tool_result", "sources"]
    assert types(events)[-1] == "done" and "status" not in types(events)[5:]  # no invalid-citation status
    call = events[2]
    assert call["name"] == "search_knowledge" and call["input"] == {"query": "What did I promise Acme?"}
    system = p.systems[0]
    assert "## Retrieved context" in system and '<passage ref="1" title="Acme discovery call notes"' in system and "## Knowledge base and citations" in system
    assert "I promised to send the revised proposal" in system


async def test_crm_action_skips_retrieval(ctx, backend_mock) -> None:
    backend_mock.post("/tasks").respond(200, json={"id": "t9", "title": "Call Bob", "status": "todo"})
    p = FakeProvider("claude", [tool_turn(("c", "create_task", {"title": "Call Bob"})), text_turn("Done.")])
    events = await collect(Agent(providers=[p], ctx=with_rag(ctx)).run(user("create a task to call Bob tomorrow")))
    assert "sources" not in types(events) and all(e.get("name") != "search_knowledge" for e in events)
    assert "## Retrieved context" not in p.systems[0] and "## Knowledge base and citations" in p.systems[0]


async def test_followup_question_is_condensed_before_retrieval(ctx) -> None:
    history = [HistoryItem("user", "what did I promise Acme?"), HistoryItem("assistant", "A proposal and a moodboard [1]."),
               HistoryItem("user", "and what about Bob?")]
    p = FakeProvider("claude", [text_turn("Bob asked for a discount [1].")])
    events = await collect(Agent(providers=[p], ctx=with_rag(ctx)).run(history))
    call = next(e for e in events if e["type"] == "tool_call")
    assert call["input"]["query"] == "what did I promise Acme? and what about Bob?"


async def test_invalid_citations_are_stripped_from_the_stream(ctx) -> None:
    p = FakeProvider("claude", [text_turn("Three milestones [1]. Launch is in March [7]. Both [1, 9].")])
    events = await collect(Agent(providers=[p], ctx=with_rag(ctx)).run(user("summarise the call notes with Acme")))
    text = "".join(e["delta"] for e in events if e["type"] == "text")
    assert text == "Three milestones [1]. Launch is in March. Both [1]."
    status = [e for e in events if e["type"] == "status"][-1]
    assert status["invalidCitations"] == [7, 9] and "Removed 2 citations" in status["text"]


async def test_out_of_domain_preretrieval_tells_the_model_to_abstain(ctx) -> None:
    p = FakeProvider("claude", [text_turn("Your knowledge base doesn't cover that.")])
    events = await collect(Agent(providers=[p], ctx=with_rag(ctx)).run(user("According to my notes, what is the best lasagna recipe?")))
    result = next(e for e in events if e["type"] == "tool_result")
    assert result["ok"] and result["data"]["count"] == 0 and "sources" not in types(events)
    assert "found nothing relevant" in p.systems[0]


async def test_search_knowledge_without_rag_fails_softly(ctx) -> None:
    p = FakeProvider("claude", [tool_turn(("s", "search_knowledge", {"query": "rates"})), text_turn("Unavailable.")])
    events = await collect(Agent(providers=[p], ctx=ctx).run(user("hello there")))
    result = next(e for e in events if e["type"] == "tool_result")
    assert result["ok"] is False and "not available" in result["summary"]


async def test_backend_failure_during_preretrieval_does_not_break_the_answer(ctx) -> None:
    rag = rag_ctx()

    async def boom(path, **params):
        from app.errors import BackendError

        raise BackendError(503, "down")

    rag.backend.get = boom  # type: ignore[method-assign]
    p = FakeProvider("claude", [text_turn("I couldn't reach your notes.")])
    events = await collect(Agent(providers=[p], ctx=with_rag(ctx, rag)).run(user("what did I promise Acme?")))
    result = next(e for e in events if e["type"] == "tool_result")
    assert result["ok"] is False and types(events)[-1] == "done" and "search for this message failed" in p.systems[0]


def test_ref_registry_and_post_check() -> None:
    reg = RefRegistry()
    numbered, new = reg.assign([{"chunkId": "a", "title": "A", "text": "x"}, {"chunkId": "b", "title": "B", "text": "y"}])
    assert [r for r, _ in numbered] == [1, 2] and len(new) == 2
    numbered, new = reg.assign([{"chunkId": "b", "title": "B", "text": "y"}, {"chunkId": "c", "title": "C", "text": "z"}])
    assert [r for r, _ in numbered] == [2, 3] and [i["ref"] for i in new] == [3]
    assert check_citations("a [1] b [2, 4] c [9]", reg.valid) == {"cited": [1, 2], "invalid": [4, 9]}


def test_citation_guard_leaves_links_code_and_checkboxes_alone() -> None:
    g = CitationGuard(lambda: {1})
    chunks = ["See [docs](https://x.y/[2]) and `arr[3]` and\n```\nx[4]\n```\n- [ ] todo [", "1][2] end [", "3"]
    out = "".join(g.feed(c) for c in chunks) + g.flush()
    assert out == "See [docs](https://x.y/[2]) and `arr[3]` and\n```\nx[4]\n```\n- [ ] todo [1] end [3"
    assert g.invalid == [2]
