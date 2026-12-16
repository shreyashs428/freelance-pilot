"""App-level RAG service (store, embedders, sync, retriever) and the per-request `RagContext`."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from ..backend_client import BackendClient
from ..config import Settings
from ..errors import BackendError, SessionExpiredError
from ..providers.base import Provider
from .cache import RetrievalCache
from .citations import RefRegistry
from .embeddings import EmbedderRegistry, QueryEmbeddingCache
from .llm import LLMHelper
from .retriever import RetrievalConfig, RetrievalResult, Retriever
from .store import RagStore
from .sync import SyncManager, SyncReport

log = logging.getLogger("ai.rag")

USER_CACHE_TTL = 600.0
DEBOUNCE_SECONDS = 1.5


def _consume(task: "asyncio.Future[Any]") -> None:
    """Retrieve a background task's exception so it is never reported as 'never retrieved'."""
    if not task.cancelled():
        task.exception()


class RagService:
    def __init__(self, settings: Settings, *, http: httpx.AsyncClient | None = None, store: RagStore | None = None) -> None:
        self.settings = settings
        self.store = store or RagStore(settings.rag_db_path)
        self.embedders = EmbedderRegistry(
            settings.embeddings_provider,
            gemini_key=settings.gemini_api_key,
            gemini_model=settings.gemini_embedding_model,
            gemini_dim=settings.embedding_dimensions,
            voyage_key=settings.voyage_api_key,
            voyage_model=settings.voyage_model,
            http=http,
        )
        self.cache = QueryEmbeddingCache()
        self.sync_manager = SyncManager(self.store, self.embedders, throttle_seconds=settings.rag_sync_throttle_seconds,
                                        chunk_tokens=settings.rag_chunk_tokens)
        self.retriever = Retriever(self.store, self.embedders, self.cache, RetrievalConfig(
            top_k=settings.rag_top_k,
            expansion=settings.rag_query_expansion,
            rerank=settings.rag_rerank,
            min_score=settings.rag_min_score,
            half_life_days=settings.rag_recency_half_life_days,
            context_tokens=settings.rag_context_tokens,
        ))
        self.results_cache = RetrievalCache(ttl=settings.rag_cache_ttl_seconds, size=settings.rag_cache_size)
        self._users: dict[str, tuple[str, float]] = {}
        self._pending: dict[str, asyncio.Task[Any]] = {}

    @property
    def embedder_id(self) -> str:
        return self.embedders.preferred.id

    async def aclose(self) -> None:
        for task in list(self._pending.values()):
            task.cancel()
            with contextlib.suppress(BaseException):
                await task
        await self.embedders.aclose()
        self.store.close()

    # ------------------------------------------------------------------ identity
    async def user_id(self, backend: BackendClient) -> str:
        """Resolve the tenant from the user's token (cached by token hash, never the token itself)."""
        key = backend.token_fingerprint
        hit = self._users.get(key)
        if hit and hit[1] > time.monotonic():
            return hit[0]
        me = await backend.get("/auth/me")
        uid = str((me or {}).get("id") or "") if isinstance(me, dict) else ""
        if not uid:
            raise BackendError(502, "Could not identify the user for the knowledge base.")
        self._users[key] = (uid, time.monotonic() + USER_CACHE_TTL)
        return uid

    # ------------------------------------------------------------------ sync
    async def sync(self, backend: BackendClient, *, force: bool = True, full: bool = False) -> SyncReport:
        uid = await self.user_id(backend)
        return await self.sync_manager.sync(backend, uid, force=force, full=full)

    async def ensure_synced(self, backend: BackendClient, user_id: str) -> tuple[bool, str | None]:
        """Lazy, throttled sync before retrieval. Returns (stale, error). Raises if there is no index to fall back on."""
        if not self.sync_manager.due(user_id) and self.store.get_index(user_id) is not None:
            return False, None
        try:
            # Shielded: if the request is cancelled (client gone, tool timeout) the sync still finishes.
            task = asyncio.ensure_future(self.sync_manager.sync(backend, user_id))
            task.add_done_callback(_consume)
            await asyncio.shield(task)
            return False, None
        except SessionExpiredError:
            raise
        except BackendError as exc:
            if self.store.get_index(user_id) is None:
                raise
            log.warning("lazy sync failed, serving the existing index: %s", exc.message)
            return True, exc.message

    def schedule_sync(self, backend: BackendClient, user_id: str) -> str:
        """Debounced background sync for change notifications: bursts of writes coalesce into one sync."""
        self.sync_manager.mark_dirty(user_id)
        task = self._pending.get(user_id)
        if task is not None and not task.done():
            return "coalesced"

        async def run() -> None:
            try:
                # Notifications that arrive while the sync runs are coalesced into this task: go round again
                # for them (the sync leaves the user dirty when a change came in after it read the corpus).
                while True:
                    await asyncio.sleep(DEBOUNCE_SECONDS)
                    await self.sync_manager.sync(backend, user_id)
                    if not self.sync_manager.is_dirty(user_id):
                        break
            except Exception as exc:  # noqa: BLE001 - background work must never crash the loop
                log.warning("background RAG sync failed: %s", exc)
            finally:
                self._pending.pop(user_id, None)

        self._pending[user_id] = asyncio.create_task(run())
        return "scheduled"

    async def purge(self, backend: BackendClient) -> dict[str, Any]:
        """Removes the user's whole index (chunks, vectors, state), pending syncs and cached results."""
        uid = await self.user_id(backend)
        task = self._pending.pop(uid, None)
        if task is not None and not task.done():
            task.cancel()
            with contextlib.suppress(BaseException):
                await task
        # A sync already running (a lazy one before a search, or a forced one) holds the user's lock
        # and would write the corpus back after we cleared it: wait for it, then clear.
        async with self.sync_manager.lock(uid):
            chunks = self.store.count_chunks(uid)
            self.store.clear_user(uid)
            self.sync_manager.forget(uid)
        self.results_cache.clear_user(uid)
        # Cached query vectors are keyed by the IDF revision, which starts again at 1 for the new index: vectors
        # built with the purged index's IDF table would otherwise be reused (and the user's queries kept).
        self.cache.forget(uid)
        self._users = {k: v for k, v in self._users.items() if v[0] != uid}
        log.info("purged the retrieval index of user %s (%d chunks)", uid[:8], chunks)
        return {"chunks": chunks}

    # ------------------------------------------------------------------ search
    async def search(
        self,
        backend: BackendClient,
        query: str,
        *,
        tz: ZoneInfo,
        now: datetime,
        llm: LLMHelper | None = None,
        user_id: str | None = None,
        **kwargs: Any,
    ) -> RetrievalResult:
        uid = user_id or await self.user_id(backend)
        stale, error = await self.ensure_synced(backend, uid)
        use_cache = self.settings.rag_cache_ttl_seconds > 0 and not stale
        bucket = ""
        if use_cache:
            started = time.perf_counter()
            bucket = RetrievalCache.bucket(uid, self.store.version(uid), {
                **{k: v for k, v in kwargs.items() if v is not None},
                "day": now.date().isoformat(), "tz": str(tz), "llm": bool(llm is not None and llm.available),
            })
            cached = self.results_cache.get(bucket, query)
            if cached is not None:
                result, kind = cached
                result.cache = kind
                result.timings = {"cache": round((time.perf_counter() - started) * 1000, 2), "total": round((time.perf_counter() - started) * 1000, 2)}
                return result
        result = await self.retriever.retrieve(uid, query, now=now, tz=tz, llm=llm, **kwargs)
        if stale:
            result.degraded.append("stale_index")
            if error:
                result.analysis["syncError"] = error
        if use_cache and not result.degraded:
            self.results_cache.put(bucket, query, result)
        return result

    def stats(self, user_id: str) -> dict[str, Any]:
        state = self.store.get_index(user_id)
        data = self.store.stats(user_id)
        return {
            "chunks": data["chunks"],
            "documents": data["documents"],
            "vectors": data["vectors"],
            "bySourceType": data["bySourceType"],
            "lastSyncedAt": state.last_synced_at if state else None,
            "watermark": state.watermark if state else None,
            "embedder": (state.embedder if state and state.embedder else self.embedder_id),
            "configuredEmbedder": self.embedder_id,
            "dimensions": state.dim if state else None,
            "lexical": "fts5" if self.store.fts else "python-bm25",
        }


class RagContext:
    """Per-request handle used by the agent tool, pre-retrieval and features."""

    def __init__(self, service: RagService, backend: BackendClient, *, providers: list[Provider] | None, tz: ZoneInfo, now: datetime,
                 boost_entities: set[str] | None = None) -> None:
        self.service = service
        self.backend = backend
        self.llm = LLMHelper(providers or [])
        self.tz = tz
        self.now = now
        self.refs = RefRegistry()
        self.boost_entities = set(boost_entities or ())
        self.searches = 0
        self.cache_hits = 0
        self.total_ms = 0.0
        self.history_hint: str | None = None

    async def search(self, query: str, **kwargs: Any) -> RetrievalResult:
        self.searches += 1
        kwargs.setdefault("boost_entities", self.boost_entities)
        kwargs.setdefault("history_hint", self.history_hint)
        started = time.perf_counter()
        try:
            result = await self.service.search(self.backend, query, tz=self.tz, now=self.now, llm=self.llm, **kwargs)
        finally:
            self.total_ms += (time.perf_counter() - started) * 1000
        if result.cache:
            self.cache_hits += 1
        return result
