from __future__ import annotations

import json
import math

import httpx
import pytest
import respx

from app.rag.embeddings import (
    EmbedderRegistry,
    EmbeddingError,
    GeminiEmbedder,
    IdfTable,
    LocalHashEmbedder,
    QueryEmbeddingCache,
    VoyageEmbedder,
    dot,
)

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents"
VOYAGE_URL = "https://api.voyageai.com/v1/embeddings"


async def test_local_embedder_is_deterministic_and_normalised() -> None:
    e = LocalHashEmbedder()
    a = await e.embed_query("Logo design package price")
    b = (await e.embed_documents(["Logo design package price"]))[0]
    assert list(a) == list(b) and len(a) == 1024
    assert math.isclose(math.sqrt(dot(a, a)), 1.0, rel_tol=1e-5)
    assert e.id == "local-hash-1024-v2"


async def test_local_embedder_similarity_sanity() -> None:
    e = LocalHashEmbedder()
    docs = ["Maintenance retainer: 600 USD per month for 8 hours of updates.",
            "Shopify store setup with pickup scheduling for the bakery.",
            "Mutual NDA sent to the client's legal team."]
    idf = IdfTable.fit(docs)
    vecs = await e.embed_documents(docs, idf=idf)
    q = await e.embed_query("how much is the monthly maintenance retainer", idf=idf)
    sims = [dot(q, v) for v in vecs]
    assert sims[0] == max(sims) and sims[0] > 0.2
    # typo / morphology robustness through character n-grams
    typo = await e.embed_query("maintenence retainers", idf=idf)
    assert dot(typo, vecs[0]) > dot(typo, vecs[1])


def test_idf_downweights_common_features() -> None:
    from app.rag.embeddings import IDF_BUCKETS, _h64

    idf = IdfTable.fit(["acme logo", "acme website", "acme invoice", "bluebird menu"])
    common, rare = _h64("w:acme") % IDF_BUCKETS, _h64("w:bluebird") % IDF_BUCKETS
    assert idf.idf(common) < idf.idf(rare)


@respx.mock
async def test_gemini_request_shape_task_types_and_normalisation() -> None:
    route = respx.post(GEMINI_URL).mock(side_effect=lambda req: httpx.Response(200, json={
        "embeddings": [{"values": [3.0, 4.0] + [0.0] * 766} for _ in json.loads(req.content)["requests"]]}))
    async with httpx.AsyncClient() as http:
        e = GeminiEmbedder("g-key", http=http)
        docs = await e.embed_documents(["a", "b"])
        q = await e.embed_query("c")
    body = json.loads(route.calls[0].request.content)
    assert route.calls[0].request.headers["x-goog-api-key"] == "g-key"
    assert body["requests"][0] == {"model": "models/gemini-embedding-001", "content": {"parts": [{"text": "a"}]},
                                   "taskType": "RETRIEVAL_DOCUMENT", "outputDimensionality": 768}
    assert json.loads(route.calls[1].request.content)["requests"][0]["taskType"] == "RETRIEVAL_QUERY"
    assert len(docs) == 2 and math.isclose(docs[0][0], 0.6, rel_tol=1e-5) and math.isclose(q[1], 0.8, rel_tol=1e-5)
    assert e.id == "gemini:gemini-embedding-001:768"


@respx.mock
async def test_gemini_batches_and_retries_on_429() -> None:
    calls = {"n": 0}

    def handler(req: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(429, json={"error": "slow down"})
        n = len(json.loads(req.content)["requests"])
        return httpx.Response(200, json={"embeddings": [{"values": [1.0, 0.0]} for _ in range(n)]})

    respx.post(GEMINI_URL).mock(side_effect=handler)
    async with httpx.AsyncClient() as http:
        e = GeminiEmbedder("k", dim=2, http=http)
        e._retries = 2
        out = await e.embed_documents([f"t{i}" for i in range(150)])  # 100 + 50
    assert len(out) == 150 and calls["n"] == 3


@respx.mock
async def test_remote_client_errors_fail_fast_and_open_the_breaker() -> None:
    route = respx.post(GEMINI_URL).respond(400, json={"error": {"message": "bad"}})
    async with httpx.AsyncClient() as http:
        e = GeminiEmbedder("k", http=http)
        for _ in range(3):
            with pytest.raises(EmbeddingError):
                await e.embed_query("x")
        assert route.call_count == 3 and e.breaker.is_open
        with pytest.raises(EmbeddingError, match="temporarily disabled"):
            await e.embed_query("x")
        assert route.call_count == 3


@respx.mock
async def test_voyage_request_shape() -> None:
    route = respx.post(VOYAGE_URL).mock(side_effect=lambda req: httpx.Response(200, json={
        "data": [{"embedding": [0.0, 2.0], "index": i} for i in reversed(range(len(json.loads(req.content)["input"])))]}))
    async with httpx.AsyncClient() as http:
        e = VoyageEmbedder("v-key", http=http)
        await e.embed_documents(["x", "y"])
        await e.embed_query("z")
    first, second = (json.loads(c.request.content) for c in route.calls)
    assert route.calls[0].request.headers["authorization"] == "Bearer v-key"
    assert first == {"input": ["x", "y"], "model": "voyage-3.5", "input_type": "document"}
    assert second["input_type"] == "query"


def test_registry_selection() -> None:
    assert EmbedderRegistry("auto").preferred.id.startswith("local-hash")
    assert EmbedderRegistry("auto", gemini_key="g", voyage_key="v").preferred.id.startswith("gemini:")
    assert EmbedderRegistry("voyage", gemini_key="g", voyage_key="v").preferred.id == "voyage:voyage-3.5"
    assert EmbedderRegistry("local", gemini_key="g").preferred.is_local
    assert EmbedderRegistry("gemini").preferred.is_local  # key missing -> local fallback


def test_query_cache_is_lru() -> None:
    from array import array

    cache = QueryEmbeddingCache(size=2)
    cache.put(("a",), array("f", [1]))
    cache.put(("b",), array("f", [2]))
    assert cache.get(("a",)) is not None  # a is now most recent
    cache.put(("c",), array("f", [3]))
    assert cache.get(("b",)) is None and cache.get(("c",)) is not None and cache.hits == 2
