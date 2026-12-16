"""SQLite-backed vector + lexical store, one file for every tenant, strictly partitioned by user.

Tables
  meta        schema version
  indexes     one row per user: embedder id, dimension, sync watermark, IDF table (local embedder)
  items       one row per corpus item: content hash (for incremental sync) + metadata JSON
  chunks      chunk text (display) + contextual text (indexed) + denormalised filter columns
  embeddings  float32 vectors (`array('f')` blobs), keyed by chunk id
  chunks_fts  FTS5 virtual table (porter stemming) for BM25; rowid == chunks.id

Every read and write takes a `user_id` and filters on it — there is no query path that can
return another tenant's rows. When the SQLite build lacks FTS5 a pure-Python BM25 index is
used instead (same interface).
"""

from __future__ import annotations

import json
import logging
import math
import os
import sqlite3
import threading
from array import array
from collections import Counter, defaultdict
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Iterator, Sequence

from .text import stem, tokenize

log = logging.getLogger("ai.rag.store")

SCHEMA_VERSION = 2

_MIGRATIONS: dict[int, list[str]] = {
    1: [
        "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        """CREATE TABLE IF NOT EXISTS indexes (
            user_id TEXT PRIMARY KEY, embedder TEXT, dim INTEGER, watermark TEXT, last_synced_at TEXT,
            idf BLOB, idf_docs INTEGER DEFAULT 0, idf_fitted_chunks INTEGER DEFAULT 0, idf_rev INTEGER DEFAULT 0)""",
        """CREATE TABLE IF NOT EXISTS items (
            user_id TEXT NOT NULL, corpus_id TEXT NOT NULL, source_type TEXT NOT NULL, entity_id TEXT NOT NULL,
            title TEXT NOT NULL, content_hash TEXT NOT NULL, updated_at TEXT, metadata TEXT NOT NULL DEFAULT '{}',
            PRIMARY KEY (user_id, corpus_id))""",
        """CREATE TABLE IF NOT EXISTS chunks (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, corpus_id TEXT NOT NULL, chunk_index INTEGER NOT NULL,
            text TEXT NOT NULL, context_text TEXT NOT NULL, heading TEXT, tokens INTEGER,
            source_type TEXT NOT NULL, entity_id TEXT NOT NULL, title TEXT NOT NULL,
            prospect_id TEXT, project_id TEXT, kind TEXT, stage TEXT, ts TEXT)""",
        "CREATE INDEX IF NOT EXISTS ix_chunks_user_item ON chunks (user_id, corpus_id, chunk_index)",
        "CREATE INDEX IF NOT EXISTS ix_chunks_user_prospect ON chunks (user_id, prospect_id)",
        """CREATE TABLE IF NOT EXISTS embeddings (
            chunk_id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, embedder TEXT NOT NULL, dim INTEGER NOT NULL, vector BLOB NOT NULL)""",
        "CREATE INDEX IF NOT EXISTS ix_embeddings_user ON embeddings (user_id)",
    ],
    # v2: tags column (JSON list) used by metadata filters
    2: ["ALTER TABLE chunks ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'"],
}

_FTS_DDL = "CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(title, body, user_id UNINDEXED, tokenize='porter unicode61 remove_diacritics 2')"


@dataclass
class IndexState:
    user_id: str
    embedder: str | None = None
    dim: int | None = None
    watermark: str | None = None
    last_synced_at: str | None = None
    idf: array | None = None
    idf_docs: int = 0
    idf_fitted_chunks: int = 0
    idf_rev: int = 0


@dataclass
class Filters:
    """Hard metadata filters (self-querying output + explicit tool arguments)."""

    source_types: list[str] | None = None
    prospect_id: str | None = None
    project_id: str | None = None
    kinds: list[str] | None = None
    stages: list[str] | None = None
    date_from: str | None = None  # inclusive, canonical UTC ISO
    date_to: str | None = None  # exclusive
    tags: list[str] | None = None

    def is_empty(self) -> bool:
        return not any((self.source_types, self.prospect_id, self.project_id, self.kinds, self.stages, self.date_from, self.date_to, self.tags))

    def without_dates(self) -> "Filters":
        return Filters(self.source_types, self.prospect_id, self.project_id, self.kinds, self.stages, None, None, self.tags)

    def describe(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items() if v}

    def sql(self, alias: str = "c") -> tuple[str, list[Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if self.source_types:
            clauses.append(f"{alias}.source_type IN ({','.join('?' * len(self.source_types))})")
            params += self.source_types
        if self.prospect_id:
            clauses.append(f"({alias}.prospect_id = ? OR ({alias}.source_type = 'prospect' AND {alias}.entity_id = ?))")
            params += [self.prospect_id, self.prospect_id]
        if self.project_id:
            clauses.append(f"({alias}.project_id = ? OR ({alias}.source_type = 'project' AND {alias}.entity_id = ?))")
            params += [self.project_id, self.project_id]
        if self.kinds:
            clauses.append(f"{alias}.kind IN ({','.join('?' * len(self.kinds))})")
            params += self.kinds
        if self.stages:
            clauses.append(f"{alias}.stage IN ({','.join('?' * len(self.stages))})")
            params += self.stages
        if self.date_from:
            clauses.append(f"{alias}.ts >= ?")
            params.append(self.date_from)
        if self.date_to:
            clauses.append(f"{alias}.ts < ?")
            params.append(self.date_to)
        if self.tags:
            clauses.append("(" + " OR ".join(f"{alias}.tags LIKE ?" for _ in self.tags) + ")")
            params += [f'%"{t}"%' for t in self.tags]
        return (" AND ".join(clauses), params)


@dataclass
class ChunkRow:
    id: int
    corpus_id: str
    chunk_index: int
    text: str
    context_text: str
    heading: str | None
    source_type: str
    entity_id: str
    title: str
    prospect_id: str | None
    project_id: str | None
    kind: str | None
    stage: str | None
    ts: str | None
    tags: list[str] = field(default_factory=list)
    item_metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class NewChunk:
    chunk_index: int
    text: str
    context_text: str
    heading: str | None
    tokens: int


@dataclass
class ItemRecord:
    corpus_id: str
    source_type: str
    entity_id: str
    title: str
    content_hash: str
    updated_at: str | None
    metadata: dict[str, Any]
    ts: str | None


def vec_to_blob(vec: Sequence[float]) -> bytes:
    return (vec if isinstance(vec, array) and vec.typecode == "f" else array("f", vec)).tobytes()


def blob_to_vec(blob: bytes) -> array:
    out = array("f")
    out.frombytes(blob)
    return out


class _PyBM25:
    """Pure-Python Okapi BM25 used when FTS5 is unavailable (k1=1.2, b=0.75, title counted twice)."""

    def __init__(self, docs: dict[int, str]) -> None:
        self.tf: dict[int, Counter[str]] = {}
        self.len: dict[int, int] = {}
        self.df: Counter[str] = Counter()
        self.postings: dict[str, list[int]] = defaultdict(list)
        for cid, text in docs.items():
            terms = [stem(t) for t in tokenize(text)]
            counts = Counter(terms)
            self.tf[cid] = counts
            self.len[cid] = len(terms)
            for term in counts:
                self.df[term] += 1
                self.postings[term].append(cid)
        self.n = len(docs)
        self.avg = (sum(self.len.values()) / self.n) if self.n else 0.0

    def search(self, terms: list[str], allowed: set[int] | None, limit: int) -> list[tuple[int, float]]:
        scores: dict[int, float] = defaultdict(float)
        for term in set(stem(t) for t in terms):
            df = self.df.get(term)
            if not df:
                continue
            idf = math.log(1 + (self.n - df + 0.5) / (df + 0.5))
            for cid in self.postings[term]:
                if allowed is not None and cid not in allowed:
                    continue
                tf = self.tf[cid][term]
                denom = tf + 1.2 * (1 - 0.75 + 0.75 * self.len[cid] / (self.avg or 1))
                scores[cid] += idf * tf * 2.2 / denom
        return sorted(scores.items(), key=lambda kv: -kv[1])[:limit]


class RagStore:
    def __init__(self, path: str, *, use_fts: bool | None = None) -> None:
        self.path = path
        if path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self._db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._db.row_factory = sqlite3.Row
        self._lock = threading.RLock()
        self._vec_cache: dict[str, tuple[int, dict[int, array]]] = {}
        self._py_bm25: dict[str, tuple[int, _PyBM25]] = {}
        self._versions: dict[str, int] = defaultdict(int)
        with self._lock:
            if path != ":memory:":
                self._db.execute("PRAGMA journal_mode=WAL")
            self._db.execute("PRAGMA synchronous=NORMAL")
            self._db.execute("PRAGMA foreign_keys=ON")
            self._migrate()
            self.fts = self._init_fts() if use_fts is not False else False
        log.info("RAG store ready at %s (schema v%s, lexical=%s)", path, SCHEMA_VERSION, "fts5" if self.fts else "python-bm25")

    # ------------------------------------------------------------------ setup
    def _migrate(self) -> None:
        self._db.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        row = self._db.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()
        current = int(row["value"]) if row else 0
        if current > SCHEMA_VERSION:
            raise RuntimeError(f"RAG database schema v{current} is newer than this service (v{SCHEMA_VERSION})")
        for version in range(current + 1, SCHEMA_VERSION + 1):
            with self._tx():
                for stmt in _MIGRATIONS[version]:
                    self._db.execute(stmt)
                self._db.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)", (str(version),))
            log.info("RAG store migrated to schema v%s", version)

    def _init_fts(self) -> bool:
        try:
            self._db.execute(_FTS_DDL)
            return True
        except sqlite3.OperationalError as exc:  # pragma: no cover - depends on the SQLite build
            log.warning("FTS5 unavailable (%s); using the pure-Python BM25 fallback", exc)
            return False

    @contextmanager
    def _tx(self) -> Iterator[None]:
        with self._lock:
            self._db.execute("BEGIN IMMEDIATE")
            try:
                yield
            except BaseException:
                self._db.execute("ROLLBACK")
                raise
            self._db.execute("COMMIT")

    @contextmanager
    def transaction(self, user_id: str) -> Iterator[None]:
        with self._tx():
            yield
        self._versions[user_id] += 1

    def version(self, user_id: str) -> int:
        return self._versions[user_id]

    def close(self) -> None:
        with self._lock:
            self._db.close()

    # ------------------------------------------------------------------ index state
    def get_index(self, user_id: str) -> IndexState | None:
        with self._lock:
            row = self._db.execute("SELECT * FROM indexes WHERE user_id=?", (user_id,)).fetchone()
        if row is None:
            return None
        idf = None
        if row["idf"] is not None:
            idf = array("I")
            idf.frombytes(row["idf"])
        return IndexState(row["user_id"], row["embedder"], row["dim"], row["watermark"], row["last_synced_at"], idf,
                          row["idf_docs"] or 0, row["idf_fitted_chunks"] or 0, row["idf_rev"] or 0)

    def save_index(self, state: IndexState) -> None:
        with self._lock:
            self._db.execute(
                """INSERT INTO indexes (user_id, embedder, dim, watermark, last_synced_at, idf, idf_docs, idf_fitted_chunks, idf_rev)
                   VALUES (?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(user_id) DO UPDATE SET embedder=excluded.embedder, dim=excluded.dim, watermark=excluded.watermark,
                     last_synced_at=excluded.last_synced_at, idf=excluded.idf, idf_docs=excluded.idf_docs,
                     idf_fitted_chunks=excluded.idf_fitted_chunks, idf_rev=excluded.idf_rev""",
                (state.user_id, state.embedder, state.dim, state.watermark, state.last_synced_at,
                 state.idf.tobytes() if state.idf is not None else None, state.idf_docs, state.idf_fitted_chunks, state.idf_rev),
            )

    # ------------------------------------------------------------------ items & chunks (writes)
    def item_hashes(self, user_id: str) -> dict[str, str]:
        with self._lock:
            return {r["corpus_id"]: r["content_hash"] for r in self._db.execute("SELECT corpus_id, content_hash FROM items WHERE user_id=?", (user_id,))}

    def item_titles(self, user_id: str, source_type: str) -> dict[str, str]:
        with self._lock:
            rows = self._db.execute("SELECT entity_id, title FROM items WHERE user_id=? AND source_type=?", (user_id, source_type))
            return {r["entity_id"]: r["title"] for r in rows}

    def _delete_item_rows(self, user_id: str, corpus_id: str) -> None:
        ids = [r["id"] for r in self._db.execute("SELECT id FROM chunks WHERE user_id=? AND corpus_id=?", (user_id, corpus_id))]
        if ids:
            marks = ",".join("?" * len(ids))
            self._db.execute(f"DELETE FROM embeddings WHERE user_id=? AND chunk_id IN ({marks})", (user_id, *ids))
            if self.fts:
                self._db.execute(f"DELETE FROM chunks_fts WHERE rowid IN ({marks})", ids)
            self._db.execute(f"DELETE FROM chunks WHERE user_id=? AND id IN ({marks})", (user_id, *ids))
        self._db.execute("DELETE FROM items WHERE user_id=? AND corpus_id=?", (user_id, corpus_id))

    def upsert_item(self, user_id: str, item: ItemRecord, chunks: list[NewChunk]) -> list[int]:
        """Replace an item and its chunks. Call inside `transaction()`. Returns new chunk ids."""
        self._delete_item_rows(user_id, item.corpus_id)
        md = item.metadata
        self._db.execute(
            "INSERT INTO items (user_id, corpus_id, source_type, entity_id, title, content_hash, updated_at, metadata) VALUES (?,?,?,?,?,?,?,?)",
            (user_id, item.corpus_id, item.source_type, item.entity_id, item.title, item.content_hash, item.updated_at, json.dumps(md, default=str)),
        )
        prospect_id = md.get("prospectId") or None
        project_id = md.get("projectId") or None
        tags = json.dumps([str(t).lower() for t in (md.get("tags") or []) if t])
        ids: list[int] = []
        for ch in chunks:
            cur = self._db.execute(
                """INSERT INTO chunks (user_id, corpus_id, chunk_index, text, context_text, heading, tokens, source_type, entity_id, title,
                       prospect_id, project_id, kind, stage, ts, tags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (user_id, item.corpus_id, ch.chunk_index, ch.text, ch.context_text, ch.heading, ch.tokens, item.source_type, item.entity_id,
                 item.title, prospect_id, project_id, md.get("kind"), md.get("stage"), item.ts, tags),
            )
            cid = int(cur.lastrowid)
            ids.append(cid)
            if self.fts:
                self._db.execute("INSERT INTO chunks_fts (rowid, title, body, user_id) VALUES (?,?,?,?)", (cid, item.title, ch.context_text, user_id))
        return ids

    def delete_items(self, user_id: str, corpus_ids: Sequence[str]) -> int:
        """Apply tombstones. Call inside `transaction()`."""
        n = 0
        for cid in corpus_ids:
            if self._db.execute("SELECT 1 FROM items WHERE user_id=? AND corpus_id=?", (user_id, cid)).fetchone():
                self._delete_item_rows(user_id, cid)
                n += 1
        return n

    def clear_user(self, user_id: str) -> None:
        with self.transaction(user_id):
            ids = [r["id"] for r in self._db.execute("SELECT id FROM chunks WHERE user_id=?", (user_id,))]
            if self.fts and ids:
                for i in range(0, len(ids), 500):
                    part = ids[i : i + 500]
                    self._db.execute(f"DELETE FROM chunks_fts WHERE rowid IN ({','.join('?' * len(part))})", part)
            for table in ("embeddings", "chunks", "items", "indexes"):
                self._db.execute(f"DELETE FROM {table} WHERE user_id=?", (user_id,))

    def set_embeddings(self, user_id: str, embedder: str, rows: Sequence[tuple[int, Sequence[float]]]) -> None:
        """Insert/replace vectors. Call inside `transaction()`."""
        self._db.executemany(
            "INSERT OR REPLACE INTO embeddings (chunk_id, user_id, embedder, dim, vector) VALUES (?,?,?,?,?)",
            [(cid, user_id, embedder, len(vec), vec_to_blob(vec)) for cid, vec in rows],
        )

    def drop_embeddings_except(self, user_id: str, embedder: str) -> None:
        self._db.execute("DELETE FROM embeddings WHERE user_id=? AND embedder<>?", (user_id, embedder))

    # ------------------------------------------------------------------ reads
    def chunk_texts(self, user_id: str, *, missing_embedding_for: str | None = None) -> list[tuple[int, str]]:
        with self._lock:
            if missing_embedding_for is None:
                rows = self._db.execute("SELECT id, context_text FROM chunks WHERE user_id=? ORDER BY id", (user_id,))
            else:
                rows = self._db.execute(
                    """SELECT c.id, c.context_text FROM chunks c LEFT JOIN embeddings e ON e.chunk_id=c.id AND e.embedder=?
                       WHERE c.user_id=? AND e.chunk_id IS NULL ORDER BY c.id""", (missing_embedding_for, user_id))
            return [(r[0], r[1]) for r in rows]

    def count_chunks(self, user_id: str) -> int:
        with self._lock:
            return int(self._db.execute("SELECT COUNT(*) FROM chunks WHERE user_id=?", (user_id,)).fetchone()[0])

    def filtered_ids(self, user_id: str, filters: Filters | None) -> set[int] | None:
        if filters is None or filters.is_empty():
            return None
        clause, params = filters.sql("c")
        with self._lock:
            return {r[0] for r in self._db.execute(f"SELECT c.id FROM chunks c WHERE c.user_id=? AND {clause}", (user_id, *params))}

    def bm25(self, user_id: str, terms: list[str], filters: Filters | None, limit: int) -> list[tuple[int, float]]:
        """Top chunks by BM25 for an OR-query of `terms`. Scores are positive (higher = better)."""
        terms = [t for t in dict.fromkeys(terms) if t]
        if not terms:
            return []
        if not self.fts:
            return self._py_index(user_id).search(terms, self.filtered_ids(user_id, filters), limit)
        match = " OR ".join('"' + t.replace('"', "") + '"' for t in terms)
        clause, params = filters.sql("c") if filters and not filters.is_empty() else ("", [])
        sql = (
            "SELECT f.rowid AS id, bm25(chunks_fts, 2.0, 1.0) AS s FROM chunks_fts f JOIN chunks c ON c.id = f.rowid "
            "WHERE chunks_fts MATCH ? AND f.user_id = ? AND c.user_id = ?" + (f" AND {clause}" if clause else "") + " ORDER BY s LIMIT ?"
        )
        with self._lock:
            try:
                rows = self._db.execute(sql, (match, user_id, user_id, *params, limit)).fetchall()
            except sqlite3.OperationalError as exc:
                log.warning("FTS query failed (%s) for %r", exc, match)
                return []
        return [(int(r["id"]), -float(r["s"])) for r in rows]

    def _py_index(self, user_id: str) -> _PyBM25:
        ver = self._versions[user_id]
        cached = self._py_bm25.get(user_id)
        if cached and cached[0] == ver:
            return cached[1]
        with self._lock:
            docs = {r[0]: f"{r[1]} {r[1]} {r[2]}" for r in self._db.execute("SELECT id, title, context_text FROM chunks WHERE user_id=?", (user_id,))}
        index = _PyBM25(docs)
        self._py_bm25[user_id] = (ver, index)
        return index

    def vectors(self, user_id: str, embedder: str) -> dict[int, array]:
        """All of a user's vectors for one embedder, cached in memory until the next write."""
        ver = self._versions[user_id]
        key = f"{user_id}\x00{embedder}"
        cached = self._vec_cache.get(key)
        if cached and cached[0] == ver:
            return cached[1]
        with self._lock:
            rows = self._db.execute("SELECT chunk_id, vector FROM embeddings WHERE user_id=? AND embedder=?", (user_id, embedder)).fetchall()
        vecs = {int(r[0]): blob_to_vec(r[1]) for r in rows}
        self._vec_cache[key] = (ver, vecs)
        return vecs

    def _row(self, r: sqlite3.Row) -> ChunkRow:
        md = {}
        if "metadata" in r.keys() and r["metadata"]:
            try:
                md = json.loads(r["metadata"])
            except ValueError:
                md = {}
        return ChunkRow(r["id"], r["corpus_id"], r["chunk_index"], r["text"], r["context_text"], r["heading"], r["source_type"], r["entity_id"],
                        r["title"], r["prospect_id"], r["project_id"], r["kind"], r["stage"], r["ts"], json.loads(r["tags"] or "[]"), md)

    def get_chunks(self, user_id: str, ids: Sequence[int]) -> dict[int, ChunkRow]:
        ids = list(dict.fromkeys(int(i) for i in ids))
        if not ids:
            return {}
        out: dict[int, ChunkRow] = {}
        with self._lock:
            for i in range(0, len(ids), 500):
                part = ids[i : i + 500]
                rows = self._db.execute(
                    f"SELECT c.*, i.metadata FROM chunks c LEFT JOIN items i ON i.user_id=c.user_id AND i.corpus_id=c.corpus_id "
                    f"WHERE c.user_id=? AND c.id IN ({','.join('?' * len(part))})", (user_id, *part))
                for r in rows:
                    out[int(r["id"])] = self._row(r)
        return out

    def neighbors(self, user_id: str, corpus_id: str, indices: Sequence[int]) -> dict[int, ChunkRow]:
        """Chunks of one item by chunk_index (for small-to-big context expansion)."""
        if not indices:
            return {}
        with self._lock:
            rows = self._db.execute(
                f"SELECT c.*, NULL AS metadata FROM chunks c WHERE c.user_id=? AND c.corpus_id=? AND c.chunk_index IN ({','.join('?' * len(indices))})",
                (user_id, corpus_id, *indices))
            return {int(r["chunk_index"]): self._row(r) for r in rows}

    def stats(self, user_id: str) -> dict[str, Any]:
        with self._lock:
            by_type = {r[0]: r[1] for r in self._db.execute("SELECT source_type, COUNT(*) FROM items WHERE user_id=? GROUP BY source_type", (user_id,))}
            chunks = self._db.execute("SELECT COUNT(*) FROM chunks WHERE user_id=?", (user_id,)).fetchone()[0]
            vectors = self._db.execute("SELECT COUNT(*) FROM embeddings WHERE user_id=?", (user_id,)).fetchone()[0]
        return {"documents": sum(by_type.values()), "chunks": int(chunks), "vectors": int(vectors), "bySourceType": by_type}
