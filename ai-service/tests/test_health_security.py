from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.security import check_internal_key
from tests.conftest import FakeProvider, make_settings, text_turn


def client(**overrides) -> TestClient:
    settings = make_settings(**overrides)
    return TestClient(create_app(settings, provider_factory=lambda s: [FakeProvider("claude", [text_turn("hi")])]))


def test_health_without_keys_reports_ai_disabled() -> None:
    body = client().get("/health").json()
    assert body == {"status": "ok", "aiEnabled": False, "providers": [], "primary": None,
                    "rag": {"enabled": True, "ready": True, "embedder": "local-hash-1024-v2", "lexical": "fts5"}}


def test_health_auto_order_is_claude_groq_gemini() -> None:
    body = client(anthropic_api_key="a", groq_api_key="g", gemini_api_key="m").get("/health").json()
    assert body["aiEnabled"] is True
    assert body["providers"] == ["claude", "groq", "gemini"]
    assert body["primary"] == "claude"


def test_health_named_provider_goes_first_and_skips_missing_keys() -> None:
    body = client(ai_provider="gemini", groq_api_key="g", gemini_api_key="m").get("/health").json()
    assert body["providers"] == ["gemini", "groq"]
    assert body["primary"] == "gemini"


def test_health_needs_no_internal_key() -> None:
    assert client(ai_service_key="k").get("/health").status_code == 200


@pytest.mark.parametrize("path,body", [
    ("/v1/agent/chat", {"userToken": "t", "messages": [{"role": "user", "content": "hi"}]}),
    ("/v1/insights/prospect", {"userToken": "t", "prospectId": "p"}),
    ("/v1/briefing", {"userToken": "t"}),
    ("/v1/tasks/breakdown", {"userToken": "t", "taskId": "x", "create": False}),
    ("/v1/draft-email", {"userToken": "t", "prospectId": "p", "purpose": "intro"}),
    ("/v1/proposals/generate", {"userToken": "t", "prospectId": "p"}),
])
def test_v1_routes_return_503_when_ai_disabled(path: str, body: dict) -> None:
    res = client().post(path, json=body, headers={"X-Internal-Key": "secret-key"})
    assert res.status_code == 503
    assert res.json() == {"detail": {"error": "AI_DISABLED", "message": "AI is not configured"}}


def test_missing_internal_key_is_rejected() -> None:
    res = client(groq_api_key="g").post("/v1/briefing", json={"userToken": "t"})
    assert res.status_code == 401
    assert res.json()["detail"]["error"] == "UNAUTHORIZED"


def test_wrong_internal_key_is_rejected() -> None:
    res = client(groq_api_key="g").post("/v1/briefing", json={"userToken": "t"}, headers={"X-Internal-Key": "nope"})
    assert res.status_code == 401


def test_key_check_happens_before_ai_disabled_check() -> None:
    assert client().post("/v1/briefing", json={"userToken": "t"}, headers={"X-Internal-Key": "bad"}).status_code == 401


def test_empty_service_key_allowed_only_in_development() -> None:
    assert check_internal_key(make_settings(ai_service_key="", app_env="development"), None) is True
    assert check_internal_key(make_settings(ai_service_key="", app_env="production"), None) is False
    assert check_internal_key(make_settings(ai_service_key="s3cret"), "s3cret") is True
    assert check_internal_key(make_settings(ai_service_key="s3cret"), "s3cre") is False


def test_chat_requires_user_token() -> None:
    res = client(groq_api_key="g").post("/v1/agent/chat", json={"messages": []}, headers={"X-Internal-Key": "secret-key"})
    assert res.status_code == 422
