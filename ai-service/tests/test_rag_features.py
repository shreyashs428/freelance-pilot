"""The feature endpoints ground their prompts in the knowledge base (best effort)."""

from __future__ import annotations

import httpx
import respx
from fastapi.testclient import TestClient

from app.main import create_app
from tests.conftest import BASE, FakeProvider, make_settings
from tests.rag_helpers import eval_corpus

H = {"X-Internal-Key": "secret-key"}
ME = {"id": "eval-user", "name": "Ada Lovelace", "timezone": "UTC", "currency": "EUR", "hourlyRate": 90}
ACME = {"id": "p-acme", "name": "Jane Doe", "company": "Acme Corp", "stage": "proposal", "value": 8000, "probability": 60, "score": 60,
        "lastContactedAt": "2026-12-01T10:00:00.000Z", "activities": [], "followUps": [], "tasks": [], "projects": []}
DRAFT = {"subject": "Next steps", "body": "Hi Jane,\n\nThanks.\n\nAda"}
INSIGHTS = {"summary": "Warm.", "score": 70, "nextSteps": ["Call"], "risks": [], "emailDraft": {"subject": "s", "body": "b"}}


def client(provider: FakeProvider) -> TestClient:
    return TestClient(create_app(make_settings(groq_api_key="g"), provider_factory=lambda s: [provider]))


def test_draft_email_prompt_includes_this_prospects_documents() -> None:
    with respx.mock(base_url=BASE, assert_all_called=False) as mock:
        mock.get("/auth/me").respond(200, json=ME)
        mock.get("/knowledge/corpus").respond(200, json=eval_corpus())
        mock.get("/prospects/p-acme").respond(200, json=ACME)
        p = FakeProvider("groq", json_replies=[DRAFT])
        res = client(p).post("/v1/draft-email", json={"userToken": "t", "prospectId": "p-acme", "purpose": "proposal"}, headers=H)
    assert res.status_code == 200, res.text
    prompt = p.json_prompts[0]
    assert "RELATED KNOWLEDGE" in prompt
    assert "Proposal: Acme rebrand" in prompt or "Acme discovery call notes" in prompt
    # other prospects' private documents must not leak into this prospect's draft
    assert "Nova Fintech intro meeting notes" not in prompt


def test_insights_prompt_includes_related_knowledge() -> None:
    with respx.mock(base_url=BASE, assert_all_called=False) as mock:
        mock.get("/auth/me").respond(200, json=ME)
        mock.get("/knowledge/corpus").respond(200, json=eval_corpus())
        mock.get("/prospects/p-acme").respond(200, json=ACME)
        p = FakeProvider("groq", json_replies=[INSIGHTS])
        res = client(p).post("/v1/insights/prospect", json={"userToken": "t", "prospectId": "p-acme"}, headers=H)
    assert res.status_code == 200, res.text
    assert "RELATED KNOWLEDGE" in p.json_prompts[0] and "Acme" in p.json_prompts[0]


def test_features_still_work_when_the_knowledge_base_is_unreachable() -> None:
    with respx.mock(base_url=BASE, assert_all_called=False) as mock:
        mock.get("/auth/me").respond(200, json=ME)
        mock.get("/knowledge/corpus").mock(side_effect=httpx.ConnectError("down"))
        mock.get("/prospects/p-acme").respond(200, json=ACME)
        p = FakeProvider("groq", json_replies=[DRAFT])
        res = client(p).post("/v1/draft-email", json={"userToken": "t", "prospectId": "p-acme", "purpose": "follow_up"}, headers=H)
    assert res.status_code == 200
    assert "RELATED KNOWLEDGE" not in p.json_prompts[0]
