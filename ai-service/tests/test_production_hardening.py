"""Round 5: account purge of the retrieval index, request-size limit and security headers."""

from __future__ import annotations

import pytest
import respx
from fastapi.testclient import TestClient

from app.main import create_app
from tests.conftest import BASE, make_settings
from tests.rag_helpers import eval_corpus

KEY = {"X-Internal-Key": "secret-key"}


def app_client(**overrides) -> TestClient:
    return TestClient(create_app(make_settings(**overrides), provider_factory=lambda s: []))


@pytest.fixture
def backend():
    with respx.mock(base_url=BASE, assert_all_called=False) as mock:
        mock.get("/auth/me").respond(200, json={"id": "eval-user", "name": "Ada", "timezone": "UTC"})
        mock.get("/knowledge/corpus").respond(200, json=eval_corpus())
        yield mock


def test_purge_requires_the_internal_key() -> None:
    res = app_client().post("/v1/rag/purge", json={"userToken": "t"})
    assert res.status_code == 401


def test_purge_drops_the_users_index_and_cached_results(backend) -> None:
    c = app_client()
    synced = c.post("/v1/rag/sync", json={"userToken": "t", "wait": True}, headers=KEY)
    assert synced.status_code == 200, synced.text
    stats = c.post("/v1/rag/stats", json={"userToken": "t"}, headers=KEY).json()
    assert stats["chunks"] > 0
    assert c.post("/v1/rag/search", json={"userToken": "t", "query": "rate card"}, headers=KEY).json()["results"]

    res = c.post("/v1/rag/purge", json={"userToken": "t"}, headers=KEY)
    assert res.status_code == 200, res.text
    assert res.json() == {"status": "purged", "chunks": stats["chunks"]}
    assert c.post("/v1/rag/stats", json={"userToken": "t"}, headers=KEY).json()["chunks"] == 0
    # Purging again is harmless.
    assert c.post("/v1/rag/purge", json={"userToken": "t"}, headers=KEY).json()["chunks"] == 0


def test_purge_maps_an_expired_session(backend) -> None:
    backend.get("/auth/me").respond(401, json={"message": "Invalid or expired token"})
    res = app_client().post("/v1/rag/purge", json={"userToken": "t"}, headers=KEY)
    assert res.status_code == 401
    assert res.json()["detail"]["error"] == "SESSION_EXPIRED"


def test_oversized_bodies_are_rejected_before_parsing() -> None:
    c = app_client(max_request_bytes=10_000)
    big = {"userToken": "t", "messages": [{"role": "user", "content": "x" * 20_000}]}
    res = c.post("/v1/agent/chat", json=big, headers=KEY)
    assert res.status_code == 413
    assert res.json() == {"detail": {"error": "PAYLOAD_TOO_LARGE", "message": "Request body is larger than 10000 bytes"}}
    assert res.headers["x-content-type-options"] == "nosniff"


def test_oversized_chunked_bodies_are_rejected_while_streaming() -> None:
    c = app_client(max_request_bytes=10_000)

    def chunks():
        for _ in range(30):
            yield b"x" * 1_000

    res = c.post("/v1/rag/search", content=chunks(), headers={**KEY, "Content-Type": "application/json"})
    assert res.status_code == 413


def test_security_headers_on_every_response() -> None:
    res = app_client().get("/health")
    assert res.status_code == 200
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["x-frame-options"] == "DENY"
    assert res.headers["referrer-policy"] == "no-referrer"
    assert res.headers["cache-control"] == "no-store"
