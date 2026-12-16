from __future__ import annotations

import pytest

from app.rag.store import RagStore
from app.rag.sync import SyncManager, TenantMismatchError, item_hash
from tests.rag_helpers import CountingEmbedder, FakeBackend, FakeRemoteEmbedder, item, registry_with, synced

ITEMS = [
    item("doc:rates", "# Rates\n\nLogo package 1,800 USD.", title="Rate card", kind="other"),
    item("prospect:p1", "Wants a rebrand.", title="Jane Doe (Acme Corp)", stage="proposal"),
    item("activity:a1", "Call about the logo budget.", title="Call with Jane", kind="call", prospectId="p1", occurredAt="2026-12-10T10:00:00Z"),
    item("task:t1", "Send moodboard by Friday.", title="Send moodboard", prospectId="p1"),
]


def test_item_hash_ignores_whitespace_but_not_content_or_metadata() -> None:
    a = item("doc:x", "Hello  world\r\n", kind="note")
    assert item_hash(a) == item_hash(item("doc:x", "Hello world", kind="note", updated="2027-01-01T00:00:00Z"))
    assert item_hash(a) != item_hash(item("doc:x", "Hello world!", kind="note"))
    assert item_hash(a) != item_hash(item("doc:x", "Hello world", kind="proposal"))


async def test_first_sync_indexes_everything_with_contextual_headers() -> None:
    store, reg, manager, backend = await synced(ITEMS)
    stats = store.stats("u1")
    assert stats["documents"] == 4 and stats["chunks"] == 4 and stats["vectors"] == 4
    state = store.get_index("u1")
    assert state.embedder == "local-hash-1024-v1" and state.watermark == backend.generated and state.idf is not None
    activity = next(r for r in store.get_chunks("u1", list(store.vectors("u1", state.embedder))).values() if r.corpus_id == "activity:a1")
    # header resolved the prospect name from the prospect item in the same corpus
    assert activity.context_text.startswith("[Activity: Call with Jane | call | Jane Doe (Acme Corp)]")
    assert activity.text == "Call about the logo budget." and activity.ts == "2026-12-10T10:00:00Z"
    assert backend.calls[-1] == {"path": "/knowledge/corpus", "since": None}


async def test_incremental_sync_only_reembeds_changed_items() -> None:
    store, reg, manager, backend = await synced(ITEMS)
    emb: CountingEmbedder = reg.preferred
    emb.doc_texts.clear()
    changed = item("task:t1", "Send moodboard by Thursday.", title="Send moodboard", prospectId="p1", updated="2026-12-16T10:00:00.000Z")
    touched = {**ITEMS[0], "updatedAt": "2026-12-16T10:00:00.000Z"}  # same content, newer timestamp
    backend.upsert(changed)
    backend.upsert(touched)
    report = await manager.sync(backend, "u1", force=True)
    assert backend.calls[-1]["since"] == "2026-12-16T10:00:00.000Z"
    assert report.received == 2 and report.changed == 1 and report.unchanged == 1
    assert len(emb.doc_texts) == 1 and "Thursday" in emb.doc_texts[0]
    assert store.stats("u1")["vectors"] == 4


async def test_tombstones_are_applied() -> None:
    store, reg, manager, backend = await synced(ITEMS)
    backend.delete("task:t1")
    report = await manager.sync(backend, "u1", force=True)
    assert report.deleted == 1 and store.stats("u1")["documents"] == 3
    assert "task:t1" not in store.item_hashes("u1")


async def test_full_reindex_reconciles_items_missing_from_backend() -> None:
    store, reg, manager, backend = await synced(ITEMS)
    backend.items.pop("doc:rates")  # removed without a tombstone (e.g. tombstones were purged)
    report = await manager.sync(backend, "u1", full=True)
    assert report.full and store.stats("u1")["documents"] == 3
    assert backend.calls[-1]["since"] is None


async def test_tenant_mismatch_aborts_and_writes_nothing() -> None:
    store = RagStore(":memory:")
    manager = SyncManager(store, registry_with(CountingEmbedder()), throttle_seconds=0)
    backend = FakeBackend("u1", ITEMS)
    backend.corpus_user = "someone-else"
    with pytest.raises(TenantMismatchError):
        await manager.sync(backend, "u1", force=True)
    assert store.stats("u1")["chunks"] == 0 and store.stats("someone-else")["chunks"] == 0


async def test_throttle_and_dirty_flag() -> None:
    store = RagStore(":memory:")
    manager = SyncManager(store, registry_with(CountingEmbedder()), throttle_seconds=60)
    backend = FakeBackend("u1", ITEMS)
    await manager.sync(backend, "u1")
    assert (await manager.sync(backend, "u1")).skipped is True
    manager.mark_dirty("u1")
    assert (await manager.sync(backend, "u1")).skipped is False
    assert (await manager.sync(backend, "u1", force=True)).skipped is False
    assert len([c for c in backend.calls if c["path"] == "/knowledge/corpus"]) == 3


async def test_concurrent_syncs_are_serialised_per_user() -> None:
    import asyncio

    store = RagStore(":memory:")
    emb = CountingEmbedder()
    manager = SyncManager(store, registry_with(emb), throttle_seconds=60)
    backend = FakeBackend("u1", ITEMS)
    reports = await asyncio.gather(*(manager.sync(backend, "u1") for _ in range(5)))
    assert sum(not r.skipped for r in reports) == 1  # the others waited on the lock, then hit the throttle
    assert store.stats("u1")["chunks"] == 4


async def test_embedder_change_triggers_full_reembed() -> None:
    store, reg, manager, backend = await synced(ITEMS)
    remote = FakeRemoteEmbedder()
    reg.by_id[remote.id] = remote
    reg.preferred = remote
    report = await manager.sync(backend, "u1", force=True)
    assert report.reembedded_all and report.embedder == remote.id and len(remote.doc_texts) == 4
    assert store.get_index("u1").embedder == remote.id
    assert len(store.vectors("u1", remote.id)) == 4 and store.vectors("u1", "local-hash-1024-v1") == {}


async def test_embedding_failure_keeps_chunks_lexical_and_backfills_later() -> None:
    remote = FakeRemoteEmbedder(fail=True)
    store, reg, manager, backend = await synced(ITEMS, embedder=remote)
    assert store.stats("u1")["chunks"] == 4 and store.stats("u1")["vectors"] == 0
    assert store.bm25("u1", ["moodboard"], None, 5)  # still searchable lexically
    remote.fail = False
    report = await manager.sync(backend, "u1", force=True)
    assert report.embedded == 4 and store.stats("u1")["vectors"] == 4


async def test_failed_migration_keeps_the_old_vectors() -> None:
    store, reg, manager, backend = await synced(ITEMS)
    broken = FakeRemoteEmbedder(fail=True)
    reg.by_id[broken.id] = broken
    reg.preferred = broken
    report = await manager.sync(backend, "u1", force=True)
    assert report.embed_error and store.get_index("u1").embedder == "local-hash-1024-v1"
    assert len(store.vectors("u1", "local-hash-1024-v1")) == 4


async def test_local_idf_refit_on_corpus_drift() -> None:
    store, reg, manager, backend = await synced(ITEMS)
    rev = store.get_index("u1").idf_rev
    for i in range(3):
        backend.upsert(item(f"doc:n{i}", f"New note {i} about pricing.", updated="2026-12-16T10:00:00.000Z"))
    report = await manager.sync(backend, "u1", force=True)
    state = store.get_index("u1")
    assert state.idf_rev == rev + 1 and state.idf_fitted_chunks == 7 and report.embedded == 7
