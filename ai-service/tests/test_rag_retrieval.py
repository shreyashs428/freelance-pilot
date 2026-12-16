from __future__ import annotations

import json
from datetime import datetime
from zoneinfo import ZoneInfo

from app.rag.embeddings import QueryEmbeddingCache
from app.rag.fusion import mmr, rrf
from app.rag.llm import LLMHelper
from app.rag.query import analyze_query, condense_followup, synonym_expansion
from app.rag.rerank import Candidate, heuristic_rerank
from app.rag.retriever import RetrievalConfig, Retriever, _join_chunks
from app.rag.router import route
from app.rag.store import ChunkRow
from tests.conftest import FakeProvider
from tests.rag_helpers import NOW, UTC, item, synced


# ------------------------------------------------------------------ fusion
def test_rrf_rewards_agreement_between_retrievers() -> None:
    scores = rrf([(["a", "b", "c"], 1.0), (["b", "c", "d"], 1.0)], k=60)
    assert max(scores, key=scores.get) == "b"
    assert scores["a"] == 1 / 61 and abs(scores["b"] - (1 / 62 + 1 / 61)) < 1e-12
    weighted = rrf([(["a"], 1.0), (["b"], 0.5)])
    assert weighted["a"] == 2 * weighted["b"]


def test_mmr_diversifies_and_caps_per_entity() -> None:
    sim = {frozenset({"a1", "a2"}): 0.99, frozenset({"a1", "b"}): 0.1, frozenset({"a2", "b"}): 0.1}
    pick = mmr([("a1", 1.0), ("a2", 0.95), ("b", 0.7)], lambda x, y: sim.get(frozenset({x, y}), 0.0), 2, lambda_=0.7)
    assert pick == ["a1", "b"]  # a2 is a near-duplicate of a1
    capped = mmr([("x1", 1.0), ("x2", 0.9), ("x3", 0.8), ("y", 0.1)], lambda a, b: 0.0, 4, group_of=lambda c: c[0], max_per_group=2)
    assert capped == ["x1", "x2", "y"]


# ------------------------------------------------------------------ query understanding
def test_date_ranges_resolve_in_user_timezone() -> None:
    tz = ZoneInfo("America/New_York")
    now = datetime(2026, 12, 16, 3, 0, tzinfo=ZoneInfo("UTC"))  # still Tue 15 Dec in New York
    a = analyze_query("notes from last week about Acme", now=now, tz=tz)
    # last week in New York = Mon 7 Dec 00:00 EST .. Mon 14 Dec 00:00 EST
    assert (a.filters.date_from, a.filters.date_to) == ("2026-12-07T05:00:00Z", "2026-12-14T05:00:00Z")
    assert a.date_label == "last week" and "last week" not in a.text and a.terms == ["notes", "acme"]
    assert analyze_query("calls in the past 3 days", now=NOW, tz=UTC).filters.date_from == "2026-12-13T00:00:00Z"
    nov = analyze_query("proposals in November", now=NOW, tz=UTC).filters
    assert (nov.date_from, nov.date_to) == ("2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z")
    assert analyze_query("since 2026-12-01 calls", now=NOW, tz=UTC).filters.date_from == "2026-12-01T00:00:00Z"


def test_self_query_hard_filters_and_soft_priors() -> None:
    a = analyze_query("what did the contract say in my documents", now=NOW, tz=UTC, prospect_id="p1")
    assert a.filters.source_types == ["doc"] and a.filters.prospect_id == "p1"
    assert "contract" in a.soft_kinds
    b = analyze_query("latest proposal for deals in negotiation", now=NOW, tz=UTC)
    assert b.filters.is_empty() and b.recency_intent
    assert {"proposal"} <= b.soft_kinds and "negotiation" in b.soft_stages and "prospect" in b.soft_source_types
    explicit = analyze_query("logo", now=NOW, tz=UTC, source_types=["task", "bogus"])
    assert explicit.filters.source_types == ["task"] and explicit.keywordish


def test_synonym_expansion_and_followup_condensation() -> None:
    assert {"price", "pricing", "fee"} <= set(synonym_expansion(["rate", "logo"]))
    assert "brand" in synonym_expansion(["logo"])
    assert condense_followup("and what about Bob?", "what did I promise Acme") == "what did I promise Acme and what about Bob?"
    assert condense_followup("create a task for the invoice", "what did I promise Acme") == "create a task for the invoice"


def test_router_decisions() -> None:
    for q in ["what did I promise Acme?", "what's my rate for logo design", "summarise the call with Bob",
              "what are the terms in the Bluebird contract?", "write a follow-up to Jane based on our last call"]:
        assert route(q).retrieve, q
    for q in ["create a task to call Bob tomorrow", "move Acme to won", "what's in proposal?", "how many tasks are overdue?",
              "thanks!", "start a timer for the Acme logo", "send the proposal task to done"]:
        assert not route(q).retrieve, q


# ------------------------------------------------------------------ reranking
def _row(i: int, text: str, title: str = "t", **kw) -> ChunkRow:
    base = dict(id=i, corpus_id=f"doc:{i}", chunk_index=0, text=text, context_text=f"[{title}] {text}", heading=None, source_type="doc",
                entity_id=str(i), title=title, prospect_id=None, project_id=None, kind=None, stage=None, ts="2026-12-01T00:00:00Z")
    base.update(kw)
    return ChunkRow(**base)


def test_heuristic_rerank_prefers_coverage_title_recency_and_entities() -> None:
    a = analyze_query("logo package price", now=NOW, tz=UTC)
    full = Candidate(_row(1, "Logo package price is 1,800 USD."), rrf=0.01)
    partial = Candidate(_row(2, "We discussed the logo briefly."), rrf=0.02)
    heuristic_rerank([full, partial], a, now=NOW)
    assert full.heuristic > partial.heuristic and full.features["coverage"] == 1.0 and full.strong
    old = Candidate(_row(3, "logo package price", ts="2024-01-01T00:00:00Z"), rrf=0.01)
    new = Candidate(_row(4, "logo package price", ts="2026-12-15T00:00:00Z"), rrf=0.01)
    linked = Candidate(_row(5, "logo package price", ts="2024-01-01T00:00:00Z", prospect_id="p1"), rrf=0.01)
    heuristic_rerank([old, new, linked], analyze_query("latest logo package price", now=NOW, tz=UTC), now=NOW, boost_entities={"p1"})
    assert new.heuristic > old.heuristic and linked.heuristic > old.heuristic
    junk = Candidate(_row(6, "Best regards"), rrf=0.03, dense=0.05)
    heuristic_rerank([junk], analyze_query("best lasagna recipe", now=NOW, tz=UTC), now=NOW, dense_floor=0.16)
    assert not junk.strong  # one generic word out of three is not evidence


def test_join_chunks_removes_sentence_overlap() -> None:
    assert _join_chunks(["A.\n\nB.\n\nC.", "C.\n\nD."]) == "A.\n\nB.\n\nC.\n\nD."
    assert _join_chunks(["A.", "B."]) == "A.\n\nB."


# ------------------------------------------------------------------ end-to-end retrieval (local embedder)
def _retriever(store, reg, **cfg) -> Retriever:
    return Retriever(store, reg, QueryEmbeddingCache(), RetrievalConfig(**{"rerank": "heuristic", **cfg}))


async def test_end_to_end_hybrid_retrieval_with_breakdown_and_timings() -> None:
    store, reg, _, _ = await synced()
    res = await _retriever(store, reg).retrieve("u1", "what did I promise Acme?", now=NOW, tz=UTC)
    assert res.results[0]["corpusId"] == "doc:acme-call-notes"
    top = res.results[0]
    assert {"bm25", "dense", "rrf", "heuristic"} <= set(top["scores"]) and 0 < top["score"] <= 1
    assert top["metadata"]["prospectId"] == "p-acme" and top["metadata"]["prospectName"] == "Jane Doe (Acme Corp)"
    assert {"understand", "lexical", "embed", "dense", "fuse", "rerank", "select", "assemble", "total"} <= set(res.timings)
    assert "p-acme" in res.analysis["linkedEntities"] and res.reranker == "heuristic" and not res.no_match
    per_entity = {}
    for r in res.results:
        per_entity[r["corpusId"]] = per_entity.get(r["corpusId"], 0) + 1
    assert max(per_entity.values()) <= 2


async def test_out_of_domain_query_abstains() -> None:
    store, reg, _, _ = await synced()
    res = await _retriever(store, reg).retrieve("u1", "best lasagna recipe", now=NOW, tz=UTC)
    assert res.no_match and res.results == []


async def test_filters_and_relaxation() -> None:
    store, reg, _, _ = await synced()
    r = _retriever(store, reg)
    only_tasks = await r.retrieve("u1", "Acme moodboard", now=NOW, tz=UTC, source_types=["task"])
    assert only_tasks.results and {x["sourceType"] for x in only_tasks.results} == {"task"}
    nova = await r.retrieve("u1", "requirements", now=NOW, tz=UTC, prospect_id="p-nova")
    assert nova.results and all(x["metadata"].get("prospectId") == "p-nova" or x["entityId"] == "p-nova" for x in nova.results)
    # nothing in the corpus happened "today": the date filter is relaxed instead of returning nothing
    relaxed = await r.retrieve("u1", "Bluebird discount today", now=NOW, tz=UTC)
    assert "date_filter_relaxed" in relaxed.degraded and relaxed.results[0]["corpusId"] == "activity:a3"


async def test_small_to_big_merges_adjacent_chunks_and_adds_neighbours() -> None:
    sections = "\n\n".join(f"## Part {i}\n\n" + " ".join(f"Part {i} sentence {j} covers topic {i} of the Zephyr handbook." for j in range(18))
                           for i in range(4))
    store, reg, _, _ = await synced([item("doc:hb", sections, title="Zephyr handbook", kind="other")])
    res = await _retriever(store, reg, context_tokens=5000).retrieve("u1", "zephyr handbook topic 2", now=NOW, tz=UTC, k=3)
    top = res.results[0]
    assert len(top["expandedText"]) > len(top["text"])  # neighbours were added for the model
    assert len({r["corpusId"] for r in res.results}) == 1 and len(res.results) <= 2  # per-entity cap / merge


async def test_llm_expansion_hyde_and_listwise_rerank() -> None:
    store, reg, _, _ = await synced()
    p = FakeProvider("claude", json_replies=[
        {"rewrites": ["Acme payment schedule agreed", "milestone payments Acme"], "hypothetical": "Tom asked to pay in three milestones."},
        {"grades": [{"id": i, "relevance": 3 if i == 2 else 0} for i in range(1, 21)]},
    ])
    res = await _retriever(store, reg, rerank="auto").retrieve("u1", "how will Acme pay us?", now=NOW, tz=UTC, llm=LLMHelper([p]))
    assert res.rewritten == ["Acme payment schedule agreed", "milestone payments Acme"] and res.hyde
    assert res.reranker == "llm" and len(res.results) == 1 and res.results[0]["scores"]["rerank"] == 1.0
    assert "PASSAGES" in p.json_prompts[1] and "how will Acme pay us?" in p.json_prompts[1]


async def test_llm_failures_fall_back_to_rules_and_heuristics() -> None:
    store, reg, _, _ = await synced()
    p = FakeProvider("claude", json_replies=["not json", "still not json"])
    res = await _retriever(store, reg, rerank="auto").retrieve("u1", "what's my rate for logo design", now=NOW, tz=UTC, llm=LLMHelper([p]))
    assert res.analysis["expansion"] == "rules" and res.reranker == "heuristic" and "llm_rerank_failed" in res.degraded
    assert res.results[0]["corpusId"] == "doc:rate-card"


async def test_dense_failure_degrades_to_lexical() -> None:
    from tests.rag_helpers import FakeRemoteEmbedder

    remote = FakeRemoteEmbedder()
    store, reg, _, _ = await synced(embedder=remote)
    remote.fail = True
    res = await _retriever(store, reg).retrieve("u1", "Shopify pickup scheduling", now=NOW, tz=UTC)
    assert "dense_unavailable" in res.degraded and res.results[0]["corpusId"] == "doc:bluebird-sow"
    assert all("dense" not in r["scores"] for r in res.results)
