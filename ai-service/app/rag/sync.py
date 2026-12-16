"""Incremental, tenant-isolated ingestion from the backend corpus endpoint.

- The corpus is pulled with the *user's* token (`GET /knowledge/corpus?since=<watermark>`), and the
  response's `userId` must match the user we resolved from that token — a mismatch aborts the sync.
- Each item is hashed (sha256 of its normalised text + the metadata that shapes its chunks); unchanged
  items are never re-chunked or re-embedded. `deletedIds` tombstones are applied. A sync without
  `since` (first sync / reindex) is a full reconciliation that also drops items the backend no
  longer returns.
- The watermark is the backend's own `generatedAt` (server clock, no client skew).
- A per-user asyncio lock serialises syncs; lazy syncs before retrieval are throttled (~20 s) unless
  the index is marked dirty by a change notification.
- Chunks are written first and vectors backfilled: if the embedding API fails, chunks stay
  searchable through BM25 and get their vectors on the next sync.
- Embedder changes (e.g. a Gemini key was added) trigger a full re-embed, computed completely before
  the old vectors are swapped out. The local embedder refits its IDF table (and re-embeds) when the
  corpus size drifts by more than 25%.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from ..backend_client import BackendClient
from ..errors import BackendError
from .chunking import SINGLE_CHUNK_TYPES, chunk_text, context_header, contextualize
from .embeddings import EmbedderRegistry, EmbeddingError, IdfTable
from .query import canonical_ts
from .store import IndexState, ItemRecord, NewChunk, RagStore
from .text import normalize_text

log = logging.getLogger("ai.rag.sync")

HASHED_METADATA = ("kind", "stage", "prospectId", "projectId", "tags", "occurredAt", "prospectName", "projectName")
IDF_DRIFT = 0.25


class TenantMismatchError(BackendError):
    def __init__(self) -> None:
        super().__init__(502, "The knowledge corpus returned by the server belongs to a different user.")


@dataclass
class SyncReport:
    user_id: str
    skipped: bool = False
    full: bool = False
    received: int = 0
    changed: int = 0
    unchanged: int = 0
    deleted: int = 0
    chunks_written: int = 0
    embedded: int = 0
    reembedded_all: bool = False
    embedder: str | None = None
    embed_error: str | None = None
    duration_ms: float = 0.0
    watermark: str | None = None
    notes: list[str] = field(default_factory=list)

    def to_api(self) -> dict[str, Any]:
        return {
            "userId": self.user_id, "skipped": self.skipped, "full": self.full, "received": self.received, "changed": self.changed,
            "unchanged": self.unchanged, "deleted": self.deleted, "chunksWritten": self.chunks_written, "embedded": self.embedded,
            "reembeddedAll": self.reembedded_all, "embedder": self.embedder, "durationMs": round(self.duration_ms, 1),
            "watermark": self.watermark, **({"embedError": self.embed_error} if self.embed_error else {}),
        }


def item_hash(item: dict[str, Any]) -> str:
    md = item.get("metadata") or {}
    payload = {
        "t": item.get("sourceType"),
        "title": normalize_text(str(item.get("title") or "")),
        "text": normalize_text(str(item.get("text") or "")),
        "md": {k: md.get(k) for k in HASHED_METADATA if md.get(k) not in (None, "", [])},
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False, default=str).encode("utf-8")).hexdigest()


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


class SyncManager:
    def __init__(self, store: RagStore, embedders: EmbedderRegistry, *, throttle_seconds: float = 20.0, chunk_tokens: int = 350) -> None:
        self.store = store
        self.embedders = embedders
        self.throttle = throttle_seconds
        self.chunk_tokens = chunk_tokens
        self._locks: dict[str, asyncio.Lock] = {}
        self._last: dict[str, float] = {}
        self._dirty: set[str] = set()

    def lock(self, user_id: str) -> asyncio.Lock:
        return self._locks.setdefault(user_id, asyncio.Lock())

    def mark_dirty(self, user_id: str) -> None:
        self._dirty.add(user_id)

    def is_dirty(self, user_id: str) -> bool:
        return user_id in self._dirty

    def forget(self, user_id: str) -> None:
        """Drops the in-memory sync state of a purged user (the lock itself stays: a waiter may hold it)."""
        self._dirty.discard(user_id)
        self._last.pop(user_id, None)

    def due(self, user_id: str) -> bool:
        return user_id in self._dirty or (time.monotonic() - self._last.get(user_id, -1e9)) >= self.throttle

    async def sync(self, backend: BackendClient, user_id: str, *, force: bool = False, full: bool = False) -> SyncReport:
        async with self.lock(user_id):
            if not (force or full) and not self.due(user_id) and self.store.get_index(user_id) is not None:
                return SyncReport(user_id, skipped=True, embedder=(self.store.get_index(user_id) or IndexState(user_id)).embedder)
            started = time.perf_counter()
            # Cleared before the corpus is read, not after: a change notified while this sync runs may be
            # missing from what it reads, so it has to leave the index dirty for the next one.
            self._dirty.discard(user_id)
            try:
                report = await self._sync_locked(backend, user_id, full=full)
            except BaseException:
                self._dirty.add(user_id)
                raise
            report.duration_ms = (time.perf_counter() - started) * 1000
            self._last[user_id] = time.monotonic()
            log.info("rag sync user=%s full=%s received=%s changed=%s deleted=%s embedded=%s %.0fms", user_id[:8], report.full,
                     report.received, report.changed, report.deleted, report.embedded, report.duration_ms)
            return report

    async def _sync_locked(self, backend: BackendClient, user_id: str, *, full: bool) -> SyncReport:
        state = self.store.get_index(user_id)
        # A full reindex rebuilds every item from a fresh full read, but the old index stays in place until
        # that read succeeded: clearing it first left the user with nothing when the backend failed.
        since = state.watermark if state is not None and not full else None
        corpus = await backend.get("/knowledge/corpus", since=since)
        if not isinstance(corpus, dict):
            raise BackendError(502, "The knowledge corpus response was not understood.")
        if str(corpus.get("userId") or "") != user_id:
            log.error("tenant mismatch on corpus sync: expected %s", user_id[:8])
            raise TenantMismatchError()

        report = SyncReport(user_id, full=since is None)
        items = [i for i in (corpus.get("items") or []) if isinstance(i, dict) and i.get("id")]
        report.received = len(items)
        known = self.store.item_hashes(user_id)

        deletions = [str(d) for d in (corpus.get("deletedIds") or [])]
        if since is None:  # full reconciliation: whatever the backend did not return is gone
            returned = {str(i["id"]) for i in items}
            deletions += [cid for cid in known if cid not in returned]

        changed: list[tuple[dict[str, Any], str]] = []
        for item in items:
            h = item_hash(item)
            if not full and known.get(str(item["id"])) == h:
                report.unchanged += 1
            else:
                changed.append((item, h))
        report.changed = len(changed)

        # Names for contextual headers: from this batch first, then the index.
        names = {"prospect": self.store.item_titles(user_id, "prospect"), "project": self.store.item_titles(user_id, "project")}
        for item in items:
            if item.get("sourceType") in names:
                names[item["sourceType"]][str(item.get("entityId"))] = str(item.get("title") or "")

        prepared: list[tuple[ItemRecord, list[NewChunk]]] = []
        for item, h in changed:
            prepared.append(self._prepare(item, h, names))

        # Decide the embedder for this index: keep it unless the configured one differs and is healthy.
        state = state or IndexState(user_id)
        configured = self.embedders.preferred
        current = self.embedders.get(state.embedder) if state.embedder else None
        if current is None:
            embedder = self.embedders.healthy_preferred()
        elif current.id != configured.id and self.embedders.healthy_preferred() is configured:
            embedder = configured
            report.notes.append(f"embedder change {current.id} -> {configured.id}")
        else:
            embedder = current

        with self.store.transaction(user_id):
            report.deleted = self.store.delete_items(user_id, deletions)
            for record, chunks in prepared:
                self.store.upsert_item(user_id, record, chunks)
                report.chunks_written += len(chunks)

        # ---- embeddings (outside the write transaction: may await the network)
        total_chunks = self.store.count_chunks(user_id)
        reembed_all = full or current is None or current.id != embedder.id
        idf = None
        if embedder.is_local:
            fitted = state.idf_fitted_chunks
            drift = abs(total_chunks - fitted) / max(fitted, 1)
            if state.idf is None or reembed_all or drift > IDF_DRIFT:
                texts = [t for _, t in self.store.chunk_texts(user_id)]
                new_idf = IdfTable.fit(texts, rev=state.idf_rev + 1)
                state.idf, state.idf_docs, state.idf_fitted_chunks, state.idf_rev = new_idf.df, new_idf.docs, total_chunks, new_idf.rev
                reembed_all = True
            idf = IdfTable(state.idf, state.idf_docs, state.idf_rev)

        todo = self.store.chunk_texts(user_id) if reembed_all else self.store.chunk_texts(user_id, missing_embedding_for=embedder.id)
        if todo:
            try:
                vectors = await embedder.embed_documents([t for _, t in todo], idf=idf)
            except EmbeddingError as exc:
                report.embed_error = str(exc)
                log.warning("embedding failed during sync (chunks stay lexical-only until backfilled): %s", exc)
                if current is not None and current.id != embedder.id:
                    embedder = current  # keep the old index usable
                vectors = None
            if vectors is not None:
                with self.store.transaction(user_id):
                    if reembed_all:
                        self.store.drop_embeddings_except(user_id, embedder.id)
                    self.store.set_embeddings(user_id, embedder.id, list(zip((cid for cid, _ in todo), vectors)))
                report.embedded = len(todo)
                report.reembedded_all = reembed_all and bool(known)

        if report.embed_error is None or state.embedder is None:
            state.embedder, state.dim = embedder.id, embedder.dim
        state.watermark = str(corpus.get("generatedAt") or _now_iso())
        state.last_synced_at = _now_iso()
        self.store.save_index(state)
        report.embedder = state.embedder
        report.watermark = state.watermark
        return report

    def _prepare(self, item: dict[str, Any], content_hash: str, names: dict[str, dict[str, str]]) -> tuple[ItemRecord, list[NewChunk]]:
        source_type = str(item.get("sourceType") or "doc")
        md = dict(item.get("metadata") or {})
        title = normalize_text(str(item.get("title") or "")) or "Untitled"
        text = normalize_text(str(item.get("text") or ""))
        prospect_name = md.get("prospectName") or names["prospect"].get(str(md.get("prospectId") or ""), None)
        project_name = md.get("projectName") or names["project"].get(str(md.get("projectId") or ""), None)
        if source_type == "prospect":
            prospect_name = None  # the title already is the prospect
        if source_type == "project":
            project_name = None
        header = context_header(source_type, title, md, prospect_name=prospect_name, project_name=project_name)
        chunks = chunk_text(text or title, target_tokens=self.chunk_tokens, single=source_type in SINGLE_CHUNK_TYPES)
        new_chunks = [NewChunk(c.index, c.text, contextualize(header, c), " > ".join(c.heading_path) or None, c.tokens) for c in chunks]
        if prospect_name:
            md.setdefault("prospectName", prospect_name)
        if project_name:
            md.setdefault("projectName", project_name)
        ts = canonical_ts(md.get("occurredAt")) or canonical_ts(item.get("updatedAt"))
        record = ItemRecord(str(item["id"]), source_type, str(item.get("entityId") or ""), title, content_hash, item.get("updatedAt"), md, ts)
        return record, new_chunks
