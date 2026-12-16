"""RAG proposal generator: retrieval grounding, deterministic totals, citation checks, warnings."""

from __future__ import annotations

import httpx
import respx
from fastapi.testclient import TestClient

from app.main import create_app
from app.proposals import ProposalOut, build_markdown, retrieval_plan, strip_unknown_citations
from tests.conftest import BASE, FakeProvider, make_settings
from tests.rag_helpers import eval_corpus

H = {"X-Internal-Key": "secret-key"}
ME = {"id": "eval-user", "name": "Ada Lovelace", "timezone": "UTC", "currency": "EUR", "hourlyRate": 90}
ACME = {"id": "p-acme", "name": "Jane Doe", "company": "Acme Corp", "stage": "proposal", "value": 8000, "probability": 60, "score": 60,
        "tags": ["branding"], "lastContactedAt": "2026-12-01T10:00:00.000Z", "activities": [], "followUps": [], "tasks": [], "projects": []}
REPLY = {
    "title": "Acme Corp rebrand proposal",
    "summary": "A focused rebrand for Acme [1], delivered in phases [42].",
    "sections": [{"heading": "Understanding your goals", "body": "You want a modern identity [2]."},
                 {"heading": "Approach", "body": "Discovery, concepts, rollout [99]."}],
    "pricing": [{"description": "Discovery workshop", "amount": "1,500", "hours": None},
                {"description": "Brand identity", "amount": 6000},
                {"description": "Guidelines", "amount": 900, "hours": 10}],
    "timelineWeeks": "6",
    "assumptions": ["Two revision rounds", ""],
    "nextStep": "Reply to book the kickoff.",
}


def client(provider: FakeProvider) -> TestClient:
    return TestClient(create_app(make_settings(groq_api_key="g"), provider_factory=lambda s: [provider]))


def post(provider: FakeProvider, corpus=None, prospect=ACME, body=None) -> httpx.Response:
    with respx.mock(base_url=BASE, assert_all_called=False) as mock:
        mock.get("/auth/me").respond(200, json=ME)
        if corpus is None:
            mock.get("/knowledge/corpus").mock(side_effect=httpx.ConnectError("down"))
        else:
            mock.get("/knowledge/corpus").respond(200, json=corpus)
        mock.get(f"/prospects/{prospect['id']}").respond(200, json=prospect)
        return client(provider).post("/v1/proposals/generate", json=body or {"userToken": "t", "prospectId": prospect["id"], "brief": "rebrand, 6 weeks"}, headers=H)


def test_generates_a_grounded_proposal_with_sources_and_computed_total() -> None:
    p = FakeProvider("groq", json_replies=[REPLY])
    res = post(p, corpus=eval_corpus())
    assert res.status_code == 200, res.text
    body = res.json()
    prompt = p.json_prompts[0]
    # multi-query retrieval reached the rate card and this client's own proposal/notes
    assert "Rate card 2026" in prompt
    assert "Proposal: Acme rebrand" in prompt or "Acme discovery call notes" in prompt
    assert "Nova Fintech intro meeting notes" not in prompt  # another client's private notes stay out
    assert "rebrand, 6 weeks" in prompt and "EUR 90/h" in prompt
    # totals are computed, not trusted from the model
    assert body["pricing"] == {"items": [{"description": "Discovery workshop", "amount": 1500.0, "hours": None},
                                         {"description": "Brand identity", "amount": 6000.0, "hours": None},
                                         {"description": "Guidelines", "amount": 900.0, "hours": 10.0}],
                               "total": 8400.0, "currency": "EUR"}
    assert body["timelineWeeks"] == 6 and body["assumptions"] == ["Two revision rounds"]
    # hallucinated citations removed, real ones kept
    assert "[1]" in body["summary"] and "[42]" not in body["summary"] and "[99]" not in body["sections"][1]["body"]
    assert any("Removed 2 citation markers" in w for w in body["warnings"])
    assert body["sources"] and body["sources"][0]["ref"] == 1
    md = body["markdown"]
    assert md.startswith("# Acme Corp rebrand proposal") and "## Investment" in md and "| **Total** | **EUR 8,400** |" in md
    assert "## Timeline" in md and "About 6 weeks" in md


def test_warns_when_total_strays_from_deal_value_and_rate() -> None:
    reply = {**REPLY, "pricing": [{"description": "Build", "amount": 20000, "hours": 100}]}
    body = post(FakeProvider("groq", json_replies=[reply]), corpus=eval_corpus()).json()
    assert any("differs from the deal value" in w for w in body["warnings"])
    assert any("200/h" in w for w in body["warnings"])  # 20000 / 100 h vs 90/h


def test_works_without_knowledge_base_and_says_so() -> None:
    p = FakeProvider("groq", json_replies=[{**REPLY, "pricing": []}])
    body = post(p).json()
    assert body["sources"] == []
    assert "(none found)" in p.json_prompts[0]
    assert any("No past proposals or rate card" in w for w in body["warnings"])
    assert any("No priced line items" in w for w in body["warnings"])
    assert "## Investment" not in body["markdown"]


def test_unknown_prospect_maps_to_404() -> None:
    with respx.mock(base_url=BASE, assert_all_called=False) as mock:
        mock.get("/auth/me").respond(200, json=ME)
        mock.get("/knowledge/corpus").respond(200, json=eval_corpus())
        mock.get("/prospects/nope").respond(404, json={"error": "NOT_FOUND", "message": "Prospect not found"})
        res = client(FakeProvider("groq")).post("/v1/proposals/generate", json={"userToken": "t", "prospectId": "nope"}, headers=H)
    assert res.status_code == 404


def test_brief_is_length_limited() -> None:
    res = client(FakeProvider("groq")).post("/v1/proposals/generate", json={"userToken": "t", "prospectId": "p", "brief": "x" * 4001}, headers=H)
    assert res.status_code == 422


def test_retrieval_plan_covers_each_evidence_type() -> None:
    plan = retrieval_plan(ACME, "mobile app")
    assert plan[0][1] == {"prospect_id": "p-acme", "k": 4} and "Acme Corp" in plan[0][0]
    assert "rate card" in plan[2][0] and plan[2][1]["source_types"] == ["doc"]
    assert "branding" in plan[3][0]
    assert all("mobile app" in q for q, _ in plan[:2])


def test_strip_unknown_citations() -> None:
    assert strip_unknown_citations("a [1] b [3] c [12]", {1, 2, 3}) == ("a [1] b [3] c ", 1)


def test_markdown_escapes_table_cells_and_singular_week() -> None:
    out = ProposalOut.model_validate({"title": "T", "summary": "S", "sections": [{"heading": "H", "body": "B"}],
                                      "pricing": [{"description": "Design | build", "amount": 10.5}], "timelineWeeks": 1})
    md = build_markdown(out, 10.5, "USD")
    assert "Design \\| build" in md and "USD 10.50" in md and "About 1 week from kickoff." in md


def test_bad_timeline_is_dropped() -> None:
    out = ProposalOut.model_validate({"title": "T", "summary": "S", "sections": [{"heading": "H", "body": "B"}], "timelineWeeks": "soon"})
    assert out.timelineWeeks is None
