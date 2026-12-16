from __future__ import annotations

import json

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from app.errors import ProviderError
from app.main import create_app
from tests.conftest import BASE, FakeProvider, make_settings

H = {"X-Internal-Key": "secret-key"}
ME = {"id": "u1", "name": "Ada Lovelace", "timezone": "UTC", "currency": "EUR", "hourlyRate": 90}
PROSPECT = {"id": "p1", "name": "Jane Doe", "company": "Acme", "stage": "proposal", "value": 5000, "probability": 60, "score": 60,
            "lastContactedAt": "2026-12-01T10:00:00.000Z", "activities": [], "followUps": [], "tasks": [], "projects": []}
TASK = {"id": "t1", "title": "Build landing page", "status": "todo", "priority": "high", "projectId": "pr1", "prospectId": None, "dueDate": None, "subtasks": []}


def app_with(*providers: FakeProvider) -> TestClient:
    return TestClient(create_app(make_settings(groq_api_key="g"), provider_factory=lambda s: list(providers)))


@pytest.fixture
def backend():
    with respx.mock(base_url=BASE, assert_all_called=False) as mock:
        mock.get("/auth/me").respond(200, json=ME)
        yield mock


INSIGHTS = {"summary": "Warm lead at proposal stage.", "score": 80, "nextSteps": ["Call Jane on Thursday", "Send revised quote", "Book kickoff", "a", "b", "c"],
            "risks": ["No contact for 2 weeks"], "emailDraft": {"subject": "Quick check-in", "body": "Hi Jane,..."}}


def test_insights_blends_score_and_caps_next_steps(backend) -> None:
    backend.get("/prospects/p1").respond(200, json=PROSPECT)
    p = FakeProvider("groq", json_replies=["Here you go:\n```json\n" + json.dumps(INSIGHTS) + "\n```"])
    res = app_with(p).post("/v1/insights/prospect", json={"userToken": "tok", "prospectId": "p1"}, headers=H)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["score"] == 70  # (60 backend + 80 model) / 2
    assert len(body["nextSteps"]) == 5 and body["risks"] == ["No contact for 2 weeks"]
    assert body["emailDraft"] == {"subject": "Quick check-in", "body": "Hi Jane,..."}
    assert "Jane Doe" in p.json_prompts[0]


def test_invalid_json_is_retried_once_then_next_provider(backend) -> None:
    backend.get("/prospects/p1").respond(200, json=PROSPECT)
    first = FakeProvider("claude", json_replies=["not json at all", '{"summary": ""}'])
    second = FakeProvider("groq", json_replies=[{**INSIGHTS, "emailDraft": None}])
    body = app_with(first, second).post("/v1/insights/prospect", json={"userToken": "tok", "prospectId": "p1"}, headers=H).json()
    assert len(first.json_prompts) == 2 and "previous answer was not valid JSON" in first.json_prompts[1]
    assert len(second.json_prompts) == 1
    assert "emailDraft" not in body


def test_total_ai_failure_returns_502(backend) -> None:
    backend.get("/prospects/p1").respond(200, json=PROSPECT)
    p = FakeProvider("groq", json_replies=[ProviderError("groq", "HTTP 500", status=500)])
    res = app_with(p).post("/v1/insights/prospect", json={"userToken": "tok", "prospectId": "p1"}, headers=H)
    assert res.status_code == 502 and res.json()["detail"]["error"] == "AI_FAILED"


def test_backend_404_and_401_are_mapped(backend) -> None:
    backend.get("/prospects/nope").respond(404, json={"statusCode": 404, "message": "Prospect not found"})
    client = app_with(FakeProvider("groq"))
    res = client.post("/v1/insights/prospect", json={"userToken": "tok", "prospectId": "nope"}, headers=H)
    assert res.status_code == 404 and res.json()["detail"] == {"error": "NOT_FOUND", "message": "Prospect not found"}
    backend.get("/tasks/x").respond(401, json={"statusCode": 401, "message": "Unauthorized"})
    res = client.post("/v1/tasks/breakdown", json={"userToken": "tok", "taskId": "x"}, headers=H)
    assert res.status_code == 401 and res.json()["detail"]["error"] == "SESSION_EXPIRED"


def test_breakdown_with_create_posts_subtasks(backend) -> None:
    backend.get("/tasks/t1").respond(200, json=TASK)
    counter = iter(range(100))
    post = backend.post("/tasks").mock(side_effect=lambda req: httpx.Response(200, json={**json.loads(req.content), "id": f"s{next(counter)}"}))
    reply = {"subtasks": [{"title": "Write copy", "estimateMinutes": 60}, {"title": "Design hero", "estimateMinutes": "90"}, {"title": "Ship", "estimateMinutes": 9999}]}
    body = app_with(FakeProvider("groq", json_replies=[reply])).post("/v1/tasks/breakdown", json={"userToken": "tok", "taskId": "t1", "create": True}, headers=H).json()
    assert [s["estimateMinutes"] for s in body["subtasks"]] == [60, 90, 480]
    assert post.call_count == 3 and [c["id"] for c in body["created"]] == ["s0", "s1", "s2"]
    sent = json.loads(post.calls[0].request.content)
    assert sent == {"projectId": "pr1", "priority": "high", "title": "Write copy", "estimateMinutes": 60, "parentId": "t1"}


def test_breakdown_without_create_does_not_write(backend) -> None:
    backend.get("/tasks/t1").respond(200, json=TASK)
    post = backend.post("/tasks").respond(200, json={})
    body = app_with(FakeProvider("groq", json_replies=[{"subtasks": [{"title": "Write copy", "estimateMinutes": 30}]}])).post(
        "/v1/tasks/breakdown", json={"userToken": "tok", "taskId": "t1"}, headers=H).json()
    assert body == {"subtasks": [{"title": "Write copy", "estimateMinutes": 30}], "created": []}
    assert not post.called


def test_briefing_drops_hallucinated_ids(backend) -> None:
    backend.get("/dashboard").respond(200, json={"tasks": {"open": 2}, "prospects": {}, "followUps": {}})
    backend.get("/tasks").respond(200, json=[{**TASK, "id": "t1"}])
    backend.get("/follow-ups").respond(200, json=[])
    backend.get("/prospects").respond(200, json=[PROSPECT])
    reply = {"greeting": "Good morning, Ada!", "summary": "Busy day.", "warnings": ["Jane is going cold"],
             "focus": [{"title": "Ship landing page", "reason": "High priority", "taskId": "t1"},
                       {"title": "Call Jane", "reason": "Deal stalling", "prospectId": "p1", "taskId": "invented-id"}]}
    p = FakeProvider("groq", json_replies=[reply])
    body = app_with(p).post("/v1/briefing", json={"userToken": "tok", "user": {"name": "Ada", "timezone": "UTC"}}, headers=H).json()
    assert body["greeting"] == "Good morning, Ada!" and body["warnings"] == ["Jane is going cold"]
    assert body["focus"][0] == {"title": "Ship landing page", "reason": "High priority", "taskId": "t1"}
    assert body["focus"][1] == {"title": "Call Jane", "reason": "Deal stalling", "prospectId": "p1"}
    assert "dealsWithoutRecentContact" in p.json_prompts[0]


def test_draft_email(backend) -> None:
    backend.get("/prospects/p1").respond(200, json=PROSPECT)
    p = FakeProvider("groq", json_replies=[{"subject": "  Next steps on your site ", "body": "Hi Jane,\n\nThanks...\n\nAda"}])
    res = app_with(p).post("/v1/draft-email", json={"userToken": "tok", "prospectId": "p1", "purpose": "proposal", "notes": "2 week timeline"}, headers=H)
    assert res.json() == {"subject": "Next steps on your site", "body": "Hi Jane,\n\nThanks...\n\nAda"}
    assert "2 week timeline" in p.json_prompts[0] and "Ada Lovelace" in p.json_prompts[0]


def test_draft_email_rejects_unknown_purpose(backend) -> None:
    res = app_with(FakeProvider("groq")).post("/v1/draft-email", json={"userToken": "tok", "prospectId": "p1", "purpose": "spam"}, headers=H)
    assert res.status_code == 422
