"""Pluggable embedders: Gemini, Voyage and a deterministic local feature-hashing embedder.

Every embedder returns L2-normalised float32 vectors, so cosine similarity is a dot product.
Document and query embeddings are asymmetric where the API supports it (Gemini `taskType`,
Voyage `input_type`). Remote embedders batch, cap concurrency and retry with exponential
backoff + jitter; a circuit breaker stops hammering an API that keeps failing.

The local embedder needs no key and no network: word unigrams + bigrams + character 3-5-grams,
sublinear TF x IDF (IDF learnt per user from their own corpus, kept in a hashed
document-frequency table), signed feature hashing into 1024 dims. It is weaker than a neural
model at paraphrase, but robust to typos/morphology and complements BM25 inside hybrid search.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import math
import operator
import random
import time
from array import array
from collections import Counter, OrderedDict
from typing import Any, Protocol, Sequence

import httpx

from .text import content_terms

log = logging.getLogger("ai.rag.embeddings")

Vector = array  # array('f'), L2-normalised


def l2_normalize(values: Sequence[float]) -> array:
    norm = math.sqrt(sum(v * v for v in values))
    if norm == 0:
        return array("f", values)
    return array("f", (v / norm for v in values))


def dot(a: Sequence[float], b: Sequence[float]) -> float:
    """Inner product; `sum(map(operator.mul, ...))` is the fastest pure-Python form."""
    return sum(map(operator.mul, a, b))


class EmbeddingError(Exception):
    pass


class Embedder(Protocol):
    id: str
    dim: int
    is_local: bool
    #: Cosine below which a dense hit alone is not evidence of relevance (used by the abstain gate).
    relevance_floor: float

    async def embed_documents(self, texts: list[str], *, idf: "IdfTable | None" = None) -> list[array]: ...

    async def embed_query(self, text: str, *, idf: "IdfTable | None" = None) -> array: ...


# =============================================================================== local

IDF_BUCKETS = 1 << 17


def _h64(feature: str) -> int:
    return int.from_bytes(hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest(), "little")


def extract_features(text: str) -> Counter[tuple[str, float]]:
    """Feature -> raw count. Keys carry their group weight: (feature, weight)."""
    words = content_terms(text)
    feats: Counter[tuple[str, float]] = Counter()
    for w in words:
        feats[("w:" + w, 1.0)] += 1
    for a, b in zip(words, words[1:]):
        feats[(f"b:{a}_{b}", 0.9)] += 1
    for w in words:
        padded = f" {w} "
        for n in (3, 4, 5):
            if len(padded) < n:
                continue
            for i in range(len(padded) - n + 1):
                feats[("c:" + padded[i : i + n], 0.22)] += 1
    return feats


class IdfTable:
    """Hashed document-frequency table (2^17 buckets) learnt from a user's chunks."""

    def __init__(self, df: array | None = None, docs: int = 0, rev: int = 0) -> None:
        self.df = df if df is not None else array("I", bytes(4 * IDF_BUCKETS))
        self.docs = docs
        self.rev = rev

    @classmethod
    def fit(cls, texts: Sequence[str], rev: int = 0) -> "IdfTable":
        table = cls(rev=rev)
        for text in texts:
            seen = {_h64(f) % IDF_BUCKETS for f, _ in extract_features(text)}
            for b in seen:
                table.df[b] += 1
        table.docs = len(texts)
        return table

    def idf(self, bucket: int) -> float:
        return math.log((self.docs + 1) / (self.df[bucket] + 1)) + 1.0


class LocalHashEmbedder:
    is_local = True
    relevance_floor = 0.16

    def __init__(self, dim: int = 1024) -> None:
        self.dim = dim
        # v2: Unicode tokenisation (round 10) changed the features, so indexes built by v1 are re-embedded.
        self.id = f"local-hash-{dim}-v2"

    def _embed(self, text: str, idf: IdfTable | None) -> array:
        vec = [0.0] * self.dim
        for (feature, weight), count in extract_features(text).items():
            h = _h64(feature)
            tf = 1.0 + math.log(count)
            # low 17 bits -> IDF bucket, next bits -> vector index, top bit -> sign (independent hashes)
            w = weight * tf * (idf.idf(h % IDF_BUCKETS) if idf is not None else 1.0)
            idx = (h >> 17) % self.dim
            vec[idx] += -w if (h >> 63) & 1 else w
        return l2_normalize(vec)

    async def embed_documents(self, texts: list[str], *, idf: IdfTable | None = None) -> list[array]:
        return [self._embed(t, idf) for t in texts]

    async def embed_query(self, text: str, *, idf: IdfTable | None = None) -> array:
        return self._embed(text, idf)


# =============================================================================== remote

class _CircuitBreaker:
    def __init__(self, threshold: int = 3, cooldown: float = 300.0) -> None:
        self.threshold = threshold
        self.cooldown = cooldown
        self.failures = 0
        self.open_until = 0.0

    @property
    def is_open(self) -> bool:
        return time.monotonic() < self.open_until

    def success(self) -> None:
        self.failures = 0
        self.open_until = 0.0

    def failure(self) -> None:
        self.failures += 1
        if self.failures >= self.threshold:
            self.open_until = time.monotonic() + self.cooldown
            log.warning("embedding API circuit opened for %.0fs", self.cooldown)


class _RemoteEmbedder:
    is_local = False
    relevance_floor = 0.5
    batch_size = 64
    max_chars = 8000

    def __init__(self, *, http: httpx.AsyncClient | None = None, timeout: float = 30.0, concurrency: int = 4, retries: int = 3) -> None:
        self._http = http
        self._owns = http is None
        self._timeout = timeout
        self._sem = asyncio.Semaphore(concurrency)
        self._retries = retries
        self.breaker = _CircuitBreaker()

    def _client(self) -> httpx.AsyncClient:
        if self._http is None:
            self._http = httpx.AsyncClient(timeout=self._timeout)
            self._owns = True
        return self._http

    async def aclose(self) -> None:
        if self._owns and self._http is not None:
            await self._http.aclose()
            self._http = None

    async def _post(self, url: str, body: dict[str, Any], headers: dict[str, str]) -> Any:
        if self.breaker.is_open:
            raise EmbeddingError(f"{self.id}: temporarily disabled after repeated failures")
        delay = 0.5
        last = "unknown error"
        async with self._sem:
            for attempt in range(self._retries + 1):
                try:
                    res = await self._client().post(url, json=body, headers=headers, timeout=self._timeout)
                except httpx.HTTPError as exc:
                    last = f"{type(exc).__name__}"
                else:
                    if res.status_code < 300:
                        self.breaker.success()
                        return res.json()
                    last = f"HTTP {res.status_code}: {res.text[:200]}"
                    if res.status_code not in (408, 409, 429) and res.status_code < 500:
                        self.breaker.failure()
                        raise EmbeddingError(f"{self.id}: {last}")
                if attempt < self._retries:
                    await asyncio.sleep(delay + random.uniform(0, delay / 2))
                    delay *= 2
        self.breaker.failure()
        raise EmbeddingError(f"{self.id}: {last}")

    async def _embed_many(self, texts: list[str], kind: str) -> list[array]:
        texts = [t[: self.max_chars] or " " for t in texts]
        batches = [texts[i : i + self.batch_size] for i in range(0, len(texts), self.batch_size)]
        results = await asyncio.gather(*(self._embed_batch(b, kind) for b in batches))
        return [v for batch in results for v in batch]

    async def _embed_batch(self, texts: list[str], kind: str) -> list[array]:  # pragma: no cover - abstract
        raise NotImplementedError

    async def embed_documents(self, texts: list[str], *, idf: IdfTable | None = None) -> list[array]:
        return await self._embed_many(texts, "document") if texts else []

    async def embed_query(self, text: str, *, idf: IdfTable | None = None) -> array:
        return (await self._embed_many([text], "query"))[0]


class GeminiEmbedder(_RemoteEmbedder):
    URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:batchEmbedContents"
    batch_size = 100

    def __init__(self, api_key: str, model: str = "gemini-embedding-001", dim: int = 768, **kw: Any) -> None:
        super().__init__(**kw)
        self._key = api_key
        self.model = model
        self.dim = dim
        self.id = f"gemini:{model}:{dim}"

    async def _embed_batch(self, texts: list[str], kind: str) -> list[array]:
        task = "RETRIEVAL_DOCUMENT" if kind == "document" else "RETRIEVAL_QUERY"
        body = {"requests": [
            {"model": f"models/{self.model}", "content": {"parts": [{"text": t}]}, "taskType": task, "outputDimensionality": self.dim}
            for t in texts
        ]}
        data = await self._post(self.URL.format(model=self.model), body, {"x-goog-api-key": self._key, "Content-Type": "application/json"})
        embeddings = (data or {}).get("embeddings") or []
        if len(embeddings) != len(texts):
            raise EmbeddingError(f"{self.id}: expected {len(texts)} embeddings, got {len(embeddings)}")
        # Truncated (MRL) Gemini vectors are not unit length: normalise.
        return [l2_normalize(e.get("values") or []) for e in embeddings]


class VoyageEmbedder(_RemoteEmbedder):
    URL = "https://api.voyageai.com/v1/embeddings"
    batch_size = 64

    def __init__(self, api_key: str, model: str = "voyage-3.5", dim: int = 1024, **kw: Any) -> None:
        super().__init__(**kw)
        self._key = api_key
        self.model = model
        self.dim = dim
        self.id = f"voyage:{model}"

    async def _embed_batch(self, texts: list[str], kind: str) -> list[array]:
        body = {"input": texts, "model": self.model, "input_type": kind}
        data = await self._post(self.URL, body, {"Authorization": f"Bearer {self._key}", "Content-Type": "application/json"})
        rows = sorted((data or {}).get("data") or [], key=lambda r: r.get("index", 0))
        if len(rows) != len(texts):
            raise EmbeddingError(f"{self.id}: expected {len(texts)} embeddings, got {len(rows)}")
        return [l2_normalize(r.get("embedding") or []) for r in rows]


# =============================================================================== registry + cache

class QueryEmbeddingCache:
    """Small LRU for query vectors (agents often re-ask near-identical queries)."""

    def __init__(self, size: int = 512) -> None:
        self.size = size
        self._data: OrderedDict[tuple[str, ...], array] = OrderedDict()
        self.hits = 0
        self.misses = 0

    def get(self, key: tuple[str, ...]) -> array | None:
        vec = self._data.get(key)
        if vec is None:
            self.misses += 1
            return None
        self._data.move_to_end(key)
        self.hits += 1
        return vec

    def forget(self, scope: str) -> None:
        """Drops a user's query vectors (keys are (embedder, idf rev, scope, kind, text)), e.g. on purge."""
        for key in [k for k in self._data if len(k) > 2 and k[2] == scope]:
            del self._data[key]

    def put(self, key: tuple[str, ...], vec: array) -> None:
        self._data[key] = vec
        self._data.move_to_end(key)
        while len(self._data) > self.size:
            self._data.popitem(last=False)


class EmbedderRegistry:
    """Resolves EMBEDDINGS_PROVIDER to the preferred embedder; local is always available."""

    def __init__(self, provider: str, *, gemini_key: str = "", gemini_model: str = "gemini-embedding-001", gemini_dim: int = 768,
                 voyage_key: str = "", voyage_model: str = "voyage-3.5", http: httpx.AsyncClient | None = None) -> None:
        self.local = LocalHashEmbedder()
        self.by_id: dict[str, Any] = {self.local.id: self.local}
        self.preferred: Any = self.local
        remotes: list[Any] = []
        if gemini_key.strip():
            remotes.append(GeminiEmbedder(gemini_key, gemini_model, gemini_dim, http=http))
        if voyage_key.strip():
            remotes.append(VoyageEmbedder(voyage_key, voyage_model, http=http))
        for r in remotes:
            self.by_id[r.id] = r
        provider = (provider or "auto").lower()
        if provider == "gemini":
            self.preferred = next((r for r in remotes if isinstance(r, GeminiEmbedder)), self.local)
        elif provider == "voyage":
            self.preferred = next((r for r in remotes if isinstance(r, VoyageEmbedder)), self.local)
        elif provider == "auto" and remotes:
            self.preferred = remotes[0]
        if provider in ("gemini", "voyage") and self.preferred is self.local:
            log.warning("EMBEDDINGS_PROVIDER=%s but its API key is missing; using the local embedder", provider)

    def get(self, embedder_id: str | None) -> Any | None:
        return self.by_id.get(embedder_id or "")

    def healthy_preferred(self) -> Any:
        breaker = getattr(self.preferred, "breaker", None)
        return self.local if breaker is not None and breaker.is_open else self.preferred

    async def aclose(self) -> None:
        for e in self.by_id.values():
            if hasattr(e, "aclose"):
                await e.aclose()
