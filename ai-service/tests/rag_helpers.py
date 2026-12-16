"""Shared helpers for the RAG tests (no network, local embedder)."""

from __future__ import annotations

import copy
import json
from array import array
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from app.rag.embeddings import EmbedderRegistry, LocalHashEmbedder, l2_normalize
from app.rag.store import RagStore
from app.rag.sync import SyncManager

EVAL_DIR = Path(__file__).parent / "rag_eval"
NOW = datetime(2026, 12, 16, 10, 0, tzinfo=ZoneInfo("UTC"))
UTC = ZoneInfo("UTC")


def eval_corpus() -> dict[str, Any]:
    return json.loads((EVAL_DIR / "corpus.json").read_text("utf-8"))


def item(cid: str, text: str, *, title: str | None = None, source: str | None = None, updated: str = "2026-12-01T10:00:00.000Z",
         **metadata: Any) -> dict[str, Any]:
    source = source or cid.split(":")[0]
    return {"id": cid, "sourceType": source, "entityId": cid.split(":", 1)[1], "title": title or cid, "text": text,
            "updatedAt": updated, "metadata": metadata}


class FakeBackend:
    """Duck-types BackendClient.get for /knowledge/corpus and /auth/me; records `since` values."""

    def __init__(self, user_id: str = "u1", items: list[dict[str, Any]] | None = None) -> None:
        self.user_id = user_id
        self.items: dict[str, dict[str, Any]] = {i["id"]: i for i in (items or [])}
        self.deleted: list[str] = []
        self.calls: list[dict[str, Any]] = []
        self.generated = "2026-12-16T10:00:00.000Z"
        self.corpus_user: str | None = None  # override to simulate a tenant mismatch
        self.token_fingerprint = f"fp-{user_id}"

    def set_items(self, items: list[dict[str, Any]]) -> None:
        self.items = {i["id"]: i for i in items}

    def upsert(self, it: dict[str, Any]) -> None:
        self.items[it["id"]] = it

    def delete(self, cid: str) -> None:
        self.items.pop(cid, None)
        self.deleted.append(cid)

    async def get(self, path: str, **params: Any) -> Any:
        self.calls.append({"path": path, **params})
        if path == "/auth/me":
            return {"id": self.user_id, "name": "Ada", "timezone": "UTC"}
        assert path == "/knowledge/corpus"
        since = params.get("since")
        items = list(self.items.values())
        if since:  # naive incremental: anything updated at/after the watermark
            items = [i for i in items if i["updatedAt"] >= since]
        return {"userId": self.corpus_user or self.user_id, "generatedAt": self.generated,
                "deletedIds": list(self.deleted) if since else [], "items": copy.deepcopy(items)}


class CountingEmbedder(LocalHashEmbedder):
    def __init__(self, dim: int = 1024) -> None:
        super().__init__(dim)
        self.doc_texts: list[str] = []
        self.query_texts: list[str] = []

    async def embed_documents(self, texts, *, idf=None):  # type: ignore[override]
        self.doc_texts.extend(texts)
        return await super().embed_documents(texts, idf=idf)

    async def embed_query(self, text, *, idf=None):  # type: ignore[override]
        self.query_texts.append(text)
        return await super().embed_query(text, idf=idf)


class FakeRemoteEmbedder:
    """A 'remote' embedder (not local) with a tiny deterministic vector, optionally failing."""

    is_local = False
    relevance_floor = 0.5

    def __init__(self, id: str = "fake-remote:v1", dim: int = 8, fail: bool = False) -> None:
        self.id = id
        self.dim = dim
        self.fail = fail
        self.doc_texts: list[str] = []
        self.breaker = None

    def _vec(self, text: str) -> array:
        vals = [float((sum(map(ord, text)) * (i + 3)) % 17 + 1) for i in range(self.dim)]
        return l2_normalize(vals)

    async def embed_documents(self, texts, *, idf=None):
        from app.rag.embeddings import EmbeddingError

        if self.fail:
            raise EmbeddingError(f"{self.id}: HTTP 503")
        self.doc_texts.extend(texts)
        return [self._vec(t) for t in texts]

    async def embed_query(self, text, *, idf=None):
        from app.rag.embeddings import EmbeddingError

        if self.fail:
            raise EmbeddingError(f"{self.id}: HTTP 503")
        return self._vec(text)


def registry_with(embedder: Any) -> EmbedderRegistry:
    reg = EmbedderRegistry("local")
    reg.by_id[embedder.id] = embedder
    reg.preferred = embedder
    if getattr(embedder, "is_local", False):
        reg.local = embedder
    return reg


async def synced(items: list[dict[str, Any]] | None = None, *, user_id: str = "u1", store: RagStore | None = None,
                 embedder: Any = None) -> tuple[RagStore, EmbedderRegistry, SyncManager, FakeBackend]:
    store = store or RagStore(":memory:")
    reg = registry_with(embedder or CountingEmbedder())
    manager = SyncManager(store, reg, throttle_seconds=0)
    backend = FakeBackend(user_id, items if items is not None else eval_corpus()["items"])
    await manager.sync(backend, user_id, force=True)  # type: ignore[arg-type]
    return store, reg, manager, backend
