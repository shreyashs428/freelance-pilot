"""Round 4: pipeline analytics, stale deals, duplicates/merge, templates and proposals in the agent's tools."""

from __future__ import annotations

import json
from types import SimpleNamespace
from typing import Any

from app.rag.citations import RefRegistry
from app.tools import REGISTRY, execute_tool
from app.tools.registry import validate_input
from app.tools.selector import ToolSelector

PROSPECT = {"id": "p1", "name": "Sarah Chen", "company": "Acme", "stage": "proposal", "value": 8000, "probability": 60, "score": 70,
            "tags": ["web"], "expectedCloseDate": "2027-01-10", "daysInStage": 12, "stale": {"reason": "no_contact", "days": 15, "label": "No contact for 15 days"},
            "activities": [], "followUps": [], "tasks": [], "projects": []}
ANALYTICS = {
    "generatedAt": "x", "months": 6, "from": "2026-07-01", "today": "2026-12-16",
    "summary": {"openDeals": 7, "pipelineValue": 52000, "weightedValue": 21000, "won": 3, "lost": 2, "winRate": 60, "wonValue": 15000,
                "avgDealSize": 5000, "avgCycleDays": 41.5, "staleCount": 2, "staleValue": 12000, "weightedNext90Days": 18000},
    "funnel": [{"stage": "lead", "reached": 12, "value": 60000, "current": 3, "conversion": 75}],
    "velocity": [{"stage": "proposal", "avgDays": 14.2, "medianDays": 12, "samples": 5, "openDeals": 2, "openAvgDays": 20}],
    "bySource": [{"source": "referral", "deals": 5, "open": 2, "won": 2, "lost": 1, "winRate": 66.7, "wonValue": 9000, "pipelineValue": 14000, "avgDealSize": 4500}],
    "forecast": {"months": [{"month": "2026-12", "won": 3000, "weighted": 4800, "bestCase": 8000, "deals": 1, "overdueDeals": 1}],
                 "unscheduled": {"deals": 1, "value": 3000, "weighted": 300}},
    "lostReasons": [{"reason": "Budget cut", "count": 1, "value": 6000}],
    "staleDeals": [{"id": "p1", "name": "Sarah Chen", "company": "Acme", "stage": "proposal", "value": 8000, "probability": 60,
                    "reason": "no_contact", "days": 15, "label": "No contact for 15 days"}],
}


def body_of(route: Any, i: int = -1) -> dict[str, Any]:
    return json.loads(route.calls[i].request.content)


async def test_pipeline_analytics_summarises_and_passes_window(ctx, backend_mock) -> None:
    route = backend_mock.get("/prospects/analytics").respond(200, json=ANALYTICS)
    out = await execute_tool(ctx, "get_pipeline_analytics", {"months": 3})
    assert dict(route.calls[-1].request.url.params) == {"months": "3"}
    assert out.ok and out.summary == "Pipeline: 7 open deals, 52,000 EUR (21,000 EUR weighted), win rate 60%, 2 stale deals"
    assert out.model["staleDeals"] == [{"id": "p1", "name": "Sarah Chen", "company": "Acme", "stage": "proposal", "value": 8000, "label": "No contact for 15 days"}]
    assert out.model["funnel"][0]["conversion"] == 75 and "percentages" in out.model["note"]


async def test_list_prospects_stale_filter_and_compact_fields(ctx, backend_mock) -> None:
    route = backend_mock.get("/prospects").respond(200, json=[PROSPECT])
    out = await execute_tool(ctx, "list_prospects", {"stale": True})
    assert dict(route.calls[-1].request.url.params) == {"stale": "true"}
    item = out.model["items"][0] if isinstance(out.model, dict) else out.model[0]
    assert item["expectedCloseDate"] == "2027-01-10" and item["daysInStage"] == 12 and item["stale"] == "No contact for 15 days"


async def test_update_prospect_accepts_expected_close_date(ctx, backend_mock) -> None:
    route = backend_mock.patch("/prospects/p1").respond(200, json=PROSPECT)
    out = await execute_tool(ctx, "update_prospect", {"prospectId": "p1", "expectedCloseDate": "2027-01-10"})
    assert out.ok and body_of(route) == {"expectedCloseDate": "2027-01-10"}


async def test_duplicates_and_merge(ctx, backend_mock) -> None:
    backend_mock.get("/prospects/duplicates").respond(200, json=[
        {"reason": "same_email", "label": "Same email", "prospects": [PROSPECT, {**PROSPECT, "id": "p2", "company": "Acme Inc"}]}])
    dup = await execute_tool(ctx, "find_duplicate_prospects", {})
    assert dup.summary == "Found 1 possible duplicate group" and dup.model["groups"][0]["reason"] == "Same email"
    assert set(dup.model["groups"][0]["prospects"][0]) == {"id", "name", "company", "email", "stage", "value", "createdAt"}

    backend_mock.get("/prospects/p1").respond(200, json=PROSPECT)
    backend_mock.get("/prospects/p2").respond(200, json={**PROSPECT, "id": "p2", "company": "Acme Inc"})
    tool = REGISTRY["merge_prospects"]
    assert tool.requires_confirmation
    question = await tool.confirm_summary(ctx, {"targetId": "p1", "sourceId": "p2"})
    assert "“Sarah Chen (Acme Inc)” into “Sarah Chen (Acme)”" in question
    route = backend_mock.post("/prospects/p1/merge").respond(200, json=PROSPECT)
    merged = await execute_tool(ctx, "merge_prospects", {"targetId": "p1", "sourceId": "p2", "fields": {"email": "source"}})
    assert merged.ok and body_of(route) == {"sourceId": "p2", "fields": {"email": "source"}}
    same = await execute_tool(ctx, "merge_prospects", {"targetId": "p1", "sourceId": "p1"})
    assert same.ok is False


def test_merge_field_choices_are_validated() -> None:
    assert validate_input(REGISTRY["merge_prospects"], {"targetId": "a", "sourceId": "b", "fields": {"email": "both"}}) == ["input.fields.email must be one of: target, source"]
    assert validate_input(REGISTRY["merge_prospects"], {"targetId": "a", "sourceId": "b", "fields": {"email": "source"}}) == []


async def test_templates_list_and_render(ctx, backend_mock) -> None:
    backend_mock.get("/templates").respond(200, json={
        "variables": [{"name": "prospect.firstName", "description": "First name", "example": "Sarah"}],
        "templates": [{"id": "d1", "title": "Kickoff welcome", "tags": [], "excerpt": "Hi {{prospect.firstName}}", "variables": ["prospect.firstName"],
                       "hasSubject": True, "updatedAt": "x"}]})
    listed = await execute_tool(ctx, "list_templates", {})
    assert listed.summary == "1 template in your library" and listed.model["availableVariables"] == ["prospect.firstName"]
    route = backend_mock.post("/templates/render").respond(200, json={
        "templateId": "d1", "title": "Kickoff welcome", "prospectId": "p1", "subject": "Welcome aboard", "body": "Hi Sarah, [prospect.phone]",
        "variables": ["prospect.firstName", "prospect.phone"], "missing": ["prospect.phone"], "unknown": []})
    rendered = await execute_tool(ctx, "render_template", {"templateId": "d1", "prospectId": "p1"})
    assert body_of(route) == {"templateId": "d1", "prospectId": "p1"}
    assert rendered.summary == "Filled in “Kickoff welcome” (1 missing value)"
    assert rendered.model["body"] == "Hi Sarah, [prospect.phone]" and "Nothing has been sent" in rendered.model["note"]


class StubRag:
    def __init__(self) -> None:
        self.refs = RefRegistry()
        self.calls: list[tuple[str, dict[str, Any]]] = []

    async def search(self, query: str, **kwargs: Any) -> Any:
        self.calls.append((query, kwargs))
        n = len(self.calls)
        results = [{"chunkId": f"c{n}", "title": f"Doc {n}", "text": f"Rate {n * 100} EUR per day", "sourceType": "doc", "metadata": {"kind": "proposal"}},
                   {"chunkId": "shared", "title": "Shared", "text": "Same chunk from several searches", "sourceType": "doc", "metadata": {}}]
        return SimpleNamespace(results=results)


async def test_generate_proposal_gathers_numbered_passages_from_each_search(ctx, backend_mock) -> None:
    backend_mock.get("/prospects/p1").respond(200, json=PROSPECT)
    ctx.rag = StubRag()
    out = await execute_tool(ctx, "generate_proposal", {"prospectId": "p1", "brief": "new marketing site"})
    assert out.ok and out.summary == "Gathered 5 sources for a proposal to “Sarah Chen (Acme)”"
    assert len(ctx.rag.calls) == 4 and ctx.rag.calls[0][1]["prospect_id"] == "p1"
    assert all(kw.get("rerank") == "heuristic" for _, kw in ctx.rag.calls)
    refs = [p["ref"] for p in out.model["passages"]]
    assert refs == [1, 2, 3, 4, 5]  # 4 unique chunks + 1 shared, de-duplicated
    assert out.sources and len(out.sources) == 5
    assert out.model["brief"] == "new marketing site" and out.model["sender"]["hourlyRate"] == 90


async def test_generate_proposal_without_knowledge_base(ctx, backend_mock) -> None:
    backend_mock.get("/prospects/p1").respond(200, json=PROSPECT)
    out = await execute_tool(ctx, "generate_proposal", {"prospectId": "p1"})
    assert out.ok and out.model["passages"] == [] and "hourly rate" in out.model["note"]
    assert out.sources is None


def test_selector_routes_crm_requests() -> None:
    sel = ToolSelector(REGISTRY.values())
    assert "get_pipeline_analytics" in sel.select("what's my win rate by lead source?").names
    assert "merge_prospects" in sel.select("merge these duplicate prospects").names
    picked = sel.select("write a proposal for Acme").names
    assert "generate_proposal" in picked and "log_activity" in picked
    assert {"generate_proposal", "render_template"} <= set(sel.select("hi there, what's up", entity_type="prospect").names)
