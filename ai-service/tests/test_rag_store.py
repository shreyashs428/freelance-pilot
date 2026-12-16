from __future__ import annotations

import sqlite3
from array import array

import pytest

from app.rag.store import SCHEMA_VERSION, Filters, ItemRecord, NewChunk, RagStore


def _item(store: RagStore, user: str, cid: str, text: str, **md) -> list[int]:
    source = cid.split(":")[0]
    rec = ItemRecord(cid, source, cid.split(":")[1], f"Title {cid}", "h-" + cid, "2026-12-01", md, md.pop("ts", "2026-12-01T10:00:00Z"))
    with store.transaction(user):
        ids = store.upsert_item(user, rec, [NewChunk(0, text, f"[{cid}] {text}", None, 10)])
        store.set_embeddings(user, "e1", [(ids[0], array("f", [1.0, 0.0] if "logo" in text else [0.0, 1.0]))])
    return ids


def test_fts_bm25_and_vectors_round_trip() -> None:
    store = RagStore(":memory:")
    assert store.fts is True
    _item(store, "u1", "doc:a", "Logo design package costs 1,800 USD")
    _item(store, "u1", "doc:b", "Shopify pickup scheduling for bakeries")
    hits = store.bm25("u1", ["logo", "designs"], None, 10)  # porter stemming: designs -> design
    assert len(hits) == 1 and hits[0][1] > 0
    vecs = store.vectors("u1", "e1")
    assert len(vecs) == 2 and all(isinstance(v, array) for v in vecs.values())
    rows = store.get_chunks("u1", [hits[0][0]])
    assert rows[hits[0][0]].corpus_id == "doc:a" and rows[hits[0][0]].text.startswith("Logo")


def test_tenant_isolation_everywhere() -> None:
    store = RagStore(":memory:")
    a = _item(store, "alice", "doc:x", "secret logo pricing for alice")
    _item(store, "bob", "doc:x", "bob logo notes")
    assert {store.get_chunks("alice", [cid])[cid].text for cid in store.vectors("alice", "e1")} == {"secret logo pricing for alice"}
    assert all("alice" not in r.text for r in store.get_chunks("bob", list(store.vectors("bob", "e1"))).values())
    assert [h for h in store.bm25("bob", ["secret", "alice"], None, 10)] == []
    assert store.get_chunks("bob", a) == {}  # alice's chunk id is invisible to bob
    assert store.stats("alice")["chunks"] == 1 and store.stats("bob")["chunks"] == 1
    store.clear_user("bob")
    assert store.stats("bob")["chunks"] == 0 and store.stats("alice")["chunks"] == 1


def test_tombstones_remove_item_chunks_vectors_and_fts() -> None:
    store = RagStore(":memory:")
    _item(store, "u1", "doc:a", "logo package")
    with store.transaction("u1"):
        assert store.delete_items("u1", ["doc:a", "doc:missing"]) == 1
    assert store.bm25("u1", ["logo"], None, 10) == [] and store.vectors("u1", "e1") == {}
    assert store.item_hashes("u1") == {}


def test_metadata_filters() -> None:
    store = RagStore(":memory:")
    _item(store, "u1", "doc:p", "logo proposal", kind="proposal", prospectId="p1", ts="2026-12-10T10:00:00Z")
    _item(store, "u1", "activity:a", "logo call", kind="call", prospectId="p2", ts="2026-11-01T10:00:00Z")
    _item(store, "u1", "prospect:p1", "logo lead", ts="2026-10-01T10:00:00Z")
    def ids(f: Filters) -> set[str]:
        return {r.corpus_id for r in store.get_chunks("u1", [h for h, _ in store.bm25("u1", ["logo"], f, 10)]).values()}
    assert ids(Filters(source_types=["doc"])) == {"doc:p"}
    assert ids(Filters(prospect_id="p1")) == {"doc:p", "prospect:p1"}  # includes the prospect record itself
    assert ids(Filters(kinds=["call"])) == {"activity:a"}
    assert ids(Filters(date_from="2026-11-15T00:00:00Z")) == {"doc:p"}
    assert ids(Filters(date_to="2026-11-15T00:00:00Z")) == {"activity:a", "prospect:p1"}
    assert store.filtered_ids("u1", Filters()) is None


def test_python_bm25_fallback_matches_fts_behaviour() -> None:
    store = RagStore(":memory:", use_fts=False)
    assert store.fts is False
    _item(store, "u1", "doc:a", "Logo design package costs 1,800 USD")
    _item(store, "u1", "doc:b", "Shopify pickup scheduling")
    _item(store, "u2", "doc:c", "logo logo logo")
    hits = store.bm25("u1", ["logos"], None, 10)
    assert [store.get_chunks("u1", [h])[h].corpus_id for h, _ in hits] == ["doc:a"]
    assert store.bm25("u1", ["logo"], Filters(source_types=["task"]), 10) == []


def test_schema_versioning(tmp_path) -> None:
    path = str(tmp_path / "sub" / "rag.sqlite")
    RagStore(path).close()
    con = sqlite3.connect(path)
    assert con.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()[0] == str(SCHEMA_VERSION)
    assert con.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    con.execute("UPDATE meta SET value='99' WHERE key='schema_version'")
    con.commit()
    con.close()
    with pytest.raises(RuntimeError, match="newer"):
        RagStore(path)


def test_migration_from_v1_adds_columns(tmp_path) -> None:
    from app.rag import store as store_mod

    path = str(tmp_path / "old.sqlite")
    con = sqlite3.connect(path, isolation_level=None)
    for stmt in store_mod._MIGRATIONS[1]:
        con.execute(stmt)
    con.execute("INSERT INTO meta (key, value) VALUES ('schema_version', '1')")
    con.close()
    s = RagStore(path)
    _item(s, "u1", "doc:a", "logo", tags=["Brand"])
    assert s.get_chunks("u1", list(s.vectors("u1", "e1")))[1].tags == ["brand"]
