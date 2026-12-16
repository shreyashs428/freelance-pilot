"""HTTP routes for the knowledge base: auth, AI-disabled operation, response shapes, error mapping."""

from __future__ import annotations

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from app.main import create_app
from tests.conftest import BASE, FakeProvider, make_settings
from tests.rag_helpers import eval_corpus

KEY = {"X-Internal-Key": "secret-key"}
ME = {"id": "eval-user", "name": "Ada", "timezone": "UTC"}


def app_client(**overrides) -> TestClient:
    # No provider keys -> aiEnabled is false: retrieval must still work (local embeddings + heuristic rerank).
    return TestClient(create_app(make_settings(**overrides), provider_factory=lambda s: []))


@pytest.fixture
def backend():
    corpus = eval_corpus()
    with respx.mock(base_url=BASE, assert_all_called=False) as mock:
        mock.get("/auth/me").respond(200, json=ME)
        mock.get("/knowledge/corpus").respond(200, json=corpus)
        yield mock


@pytest.mark.parametrize("method,path,body", [
    ("post", "/v1/rag/sync", {"userToken": "t"}),
    ("post", "/v1/rag/reindex", {"userToken": "t"}),
    ("post", "/v1/rag/stats", {"userToken": "t"}),
    ("get", "/v1/rag/stats", None),
    ("post", "/v1/rag/search", {"userToken": "t", "query": "rate"}),
])
def test_rag_routes_require_internal_key(method: str, path: str, body: dict | None) -> None:
    c = app_client()
    res = c.request(method.upper(), path, json=body, headers={"X-User-Token": "t"})
    assert res.status_code == 401
    assert res.json()["detail"]["error"] == "UNAUTHORIZED"


def test_search_works_with_ai_disabled(backend) -> None:
    c = app_client()
    assert c.get("/health").json()["aiEnabled"] is False
    res = c.post("/v1/rag/search", json={"userToken": "t", "query": "what's my rate for logo design"}, headers=KEY)
    assert res.status_code == 200, res.text
    body = res.json()
    assert set(body) >= {"query", "rewrittenQueries", "results", "timingsMs"}
    assert body["query"] == "what's my rate for logo design"
    assert body["results"], body
    top = body["results"][0]
    assert top["corpusId"] == "doc:rate-card"
    assert {"chunkId", "sourceType", "entityId", "title", "text", "score", "scores"} <= set(top)
    assert {"rrf"} <= set(top["scores"]) and "total" in body["timingsMs"]
    assert body["reranker"] == "heuristic"  # no LLM available


def test_search_filters_and_no_match(backend) -> None:
    c = app_client()
    res = c.post("/v1/rag/search", json={"userToken": "t", "query": "Acme", "sourceTypes": ["task"]}, headers=KEY).json()
    assert res["results"] and all(r["sourceType"] == "task" for r in res["results"])
    miss = c.post("/v1/rag/search", json={"userToken": "t", "query": "best lasagna recipe"}, headers=KEY).json()
    assert miss["results"] == [] and miss["noMatch"] is True


def test_search_validates_body(backend) -> None:
    c = app_client()
    assert c.post("/v1/rag/search", json={"userToken": "t", "query": ""}, headers=KEY).status_code == 422
    assert c.post("/v1/rag/search", json={"userToken": "t", "query": "x", "k": 99}, headers=KEY).status_code == 422


def test_sync_wait_returns_report_then_incremental(backend) -> None:
    c = app_client()
    first = c.post("/v1/rag/sync", json={"userToken": "t", "wait": True}, headers=KEY)
    assert first.status_code == 200
    rep = first.json()
    assert rep["status"] == "synced" and rep["userId"] == "eval-user" and rep["changed"] == 30 and rep["full"] is True
    second = c.post("/v1/rag/sync", json={"userToken": "t", "wait": True}, headers=KEY).json()
    assert second["full"] is False and second["changed"] == 0 and second["unchanged"] == 30 and second["embedded"] == 0
    since = backend.calls[-1].request.url.params.get("since")
    assert since == eval_corpus()["generatedAt"]


def test_sync_background_is_accepted(backend) -> None:
    with app_client() as c:
        res = c.post("/v1/rag/sync", json={"userToken": "t"}, headers=KEY)
        assert res.status_code == 202
        assert res.json()["status"] in ("scheduled", "coalesced")


def test_reindex_and_stats(backend) -> None:
    c = app_client()
    res = c.post("/v1/rag/reindex", json={"userToken": "t"}, headers=KEY)
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "reindexed" and body["full"] is True and body["stats"]["documents"] == 30
    stats = c.get("/v1/rag/stats", headers={**KEY, "X-User-Token": "t"}).json()
    assert stats["documents"] == 30 and stats["chunks"] >= 30 and stats["vectors"] == stats["chunks"]
    assert stats["embedder"] == "local-hash-1024-v2" and stats["lexical"] == "fts5"
    assert stats["bySourceType"]["doc"] == 10
    assert c.post("/v1/rag/stats", json={"userToken": "t"}, headers=KEY).json()["documents"] == 30


def test_get_stats_needs_user_token() -> None:
    res = app_client().get("/v1/rag/stats", headers=KEY)
    assert res.status_code == 401
    assert res.json()["detail"]["error"] == "UNAUTHORIZED"


def test_backend_down_is_a_clean_502() -> None:
    with respx.mock(base_url=BASE, assert_all_called=False) as mock:
        mock.get("/auth/me").mock(side_effect=httpx.ConnectError("refused"))
        mock.get("/knowledge/corpus").mock(side_effect=httpx.ConnectError("refused"))
        res = app_client().post("/v1/rag/search", json={"userToken": "t", "query": "rate"}, headers=KEY)
    assert res.status_code == 502
    assert res.json()["detail"]["error"] == "BACKEND_ERROR"


def test_expired_session_is_401() -> None:
    with respx.mock(base_url=BASE, assert_all_called=False) as mock:
        mock.get("/auth/me").respond(401, json={"message": "Unauthorized"})
        mock.get("/knowledge/corpus").respond(401, json={"message": "Unauthorized"})
        res = app_client().post("/v1/rag/sync", json={"userToken": "t", "wait": True}, headers=KEY)
    assert res.status_code == 401
    assert res.json()["detail"]["error"] == "SESSION_EXPIRED"


def test_tenant_mismatch_is_refused() -> None:
    corpus = {**eval_corpus(), "userId": "someone-else"}
    with respx.mock(base_url=BASE, assert_all_called=False) as mock:
        mock.get("/auth/me").respond(200, json=ME)
        mock.get("/knowledge/corpus").respond(200, json=corpus)
        res = app_client().post("/v1/rag/sync", json={"userToken": "t", "wait": True}, headers=KEY)
    assert res.status_code == 502


def test_rag_disabled_returns_503() -> None:
    res = app_client(rag_enabled=False).post("/v1/rag/search", json={"userToken": "t", "query": "rate"}, headers=KEY)
    assert res.status_code == 503
    assert res.json()["detail"]["error"] == "RAG_DISABLED"
    assert app_client(rag_enabled=False).get("/health").json()["rag"]["enabled"] is False


def test_search_uses_llm_when_configured(backend) -> None:
    # One cheap JSON call for expansion/HyDE and one for listwise rerank, both served by the fake provider.
    expansion = {"rewrites": ["logo design pricing", "hourly rate card"], "hypothetical": "My logo design package costs..."}
    provider = FakeProvider("groq", json_replies=[expansion, {"grades": []}])
    c = TestClient(create_app(make_settings(groq_api_key="g"), provider_factory=lambda s: [provider]))
    res = c.post("/v1/rag/search", json={"userToken": "t", "query": "how much do I charge for a logo design package"}, headers=KEY)
    assert res.status_code == 200, res.text
    body = res.json()
    assert "logo design pricing" in body["rewrittenQueries"]
    assert body["results"][0]["corpusId"] == "doc:rate-card"
