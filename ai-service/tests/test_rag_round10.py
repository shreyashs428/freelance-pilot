"""Round 10 (bug fixes 5/10): the RAG pipeline and two agent-loop leftovers.

Each test fails on the previous commit.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

import pytest

from app.errors import BackendError
from app.main import sse_stream
from app.prompts import SAVED_CHANGES_NOTE
from app.rag.chunking import _sections, chunk_text
from app.rag.citations import CitationGuard, check_citations
from app.rag.embeddings import EmbedderRegistry, LocalHashEmbedder, QueryEmbeddingCache
from app.rag.retriever import RetrievalConfig, Retriever
from app.rag.service import RagService
from app.rag.store import RagStore
from app.rag.text import approx_tokens, content_terms, fold, split_sentences, tokenize
from tests.conftest import collect, make_settings
from tests.rag_helpers import NOW, UTC, FakeBackend, item, synced


def retriever(store: RagStore, reg: EmbedderRegistry) -> Retriever:
    return Retriever(store, reg, QueryEmbeddingCache(), RetrievalConfig(expansion=False))


# ---------------------------------------------------------------- text and chunking

def test_words_of_any_script_are_terms() -> None:
    assert tokenize("Ставка для клиента: 120 евро") == ["ставка", "для", "клиента", "120", "евро"]
    assert tokenize("Τιμή ανά ώρα") == ["τιμή", "ανά", "ώρα"]
    assert content_terms("東京 の 見積") == ["東京", "の", "見積"]
    # Diacritics are folded on Latin letters only (like FTS5's remove_diacritics); other scripts keep their letters.
    assert fold("Café Crème") == "cafe creme" and fold("мой") == "мой" and fold("한국어") == "한국어"
    assert tokenize("O'Brien site") == ["o'brien", "site"]  # apostrophes inside a word as before


async def test_documents_in_other_scripts_can_be_found() -> None:
    store, reg, _m, _b = await synced([
        item("doc:ru", "Ставка для клиента Сбербанк составляет 120 евро в час.", title="Тарифы"),
        item("doc:el", "Η τιμή για τον σχεδιασμό λογότυπου είναι 900 ευρώ.", title="Τιμοκατάλογος"),
        item("doc:en", "Our hourly rate for design work is 90 USD.", title="Rate card"),
    ])
    r = retriever(store, reg)
    ru = await r.retrieve("u1", "ставка Сбербанк", now=NOW, tz=UTC)
    assert [x["corpusId"] for x in ru.results][:1] == ["doc:ru"]
    el = await r.retrieve("u1", "τιμή λογότυπου", now=NOW, tz=UTC)
    assert [x["corpusId"] for x in el.results][:1] == ["doc:el"]
    assert store.bm25("u1", tokenize("Сбербанк"), None, 5)  # the lexical index sees the words too


def test_sentences_ending_in_words_that_contain_an_abbreviation_still_split() -> None:
    text = "We list the items. Then we agree the terms. Do the first. Ship it at last. See the piano. Call Dr. Smith e.g. today."
    assert split_sentences(text) == ["We list the items.", "Then we agree the terms.", "Do the first.", "Ship it at last.", "See the piano.",
                                     "Call Dr. Smith e.g. today."]


def test_text_without_spaces_is_measured_and_split() -> None:
    blob = "x" * 50_000
    assert approx_tokens(blob) > 5_000
    chunks = chunk_text("Intro.\n\n" + blob, target_tokens=350)
    assert len(chunks) > 10 and max(len(c.text) for c in chunks) < 3_000
    assert "".join(c.text for c in chunks).count("x") >= 50_000

    cjk = "東京のクライアントへの見積もりを送りました。" * 400
    assert approx_tokens(cjk) > 5_000
    chunks = chunk_text(cjk, target_tokens=350)
    assert len(chunks) > 10 and all(c.tokens <= 350 * 1.25 * 1.2 for c in chunks)
    assert chunks[0].text.endswith("。")  # cut at sentence ends


def test_a_large_markdown_table_keeps_its_rows_and_header() -> None:
    rows = "\n".join(f"| Item {i} | {i * 100} USD | note about item {i} |" for i in range(150))
    chunks = chunk_text("# Rates\n\n| Item | Price | Notes |\n|---|---|---|\n" + rows, target_tokens=200)
    assert len(chunks) > 3
    for c in chunks:
        lines = [line for line in c.text.split("\n") if line.startswith("|")]
        assert lines[:2] == ["| Item | Price | Notes |", "|---|---|---|"]  # every piece is a readable table
        assert all(line.endswith("|") for line in lines)  # no row cut in half
    body = "\n".join(c.text for c in chunks)
    assert all(f"| Item {i} | {i * 100} USD |" in body for i in range(150))


def test_a_large_code_block_stays_code() -> None:
    code = "\n".join(f"def f{i}(x):\n    return x * {i}" for i in range(150))
    chunks = chunk_text("# Snippets\n\n```python\n" + code + "\n```", target_tokens=200)
    assert len(chunks) > 3
    for c in chunks:
        fenced = c.text[c.text.index("```"):]
        assert fenced.startswith("```python\n") and fenced.rstrip().endswith("```") and fenced.count("```") % 2 == 0
        assert "\n\n" not in fenced.strip()  # lines are not separated by blank lines


def test_a_heading_ending_in_hash_keeps_it() -> None:
    assert [s.path for s in _sections("## Rates for C#\n\nWork in C# costs more.\n\n## Done ##\n\nok")] == [["Rates for C#"], ["Done"]]


# ---------------------------------------------------------------- abstention

async def test_a_query_without_content_words_finds_nothing() -> None:
    store, reg, _m, _b = await synced()
    r = retriever(store, reg)
    for q in ("???", "what is it?", "and then what", "   "):
        res = await r.retrieve("u1", q, now=NOW, tz=UTC)
        assert res.results == [] and res.no_match, q
    assert (await r.retrieve("u1", "Acme hourly rate", now=NOW, tz=UTC)).results  # real queries still work


# ---------------------------------------------------------------- sync

class FlakyBackend(FakeBackend):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.fail = False

    async def get(self, path: str, **params: Any) -> Any:
        if path == "/knowledge/corpus" and self.fail:
            raise BackendError(503, "The server is unavailable")
        return await super().get(path, **params)


async def test_a_failed_reindex_keeps_the_existing_index() -> None:
    store, reg, manager, _b = await synced([item("doc:a", "Net 14 payment terms."), item("doc:b", "Hourly rate is 90 USD.")])
    backend = FlakyBackend("u1", [item("doc:a", "Net 14 payment terms."), item("doc:b", "Hourly rate is 90 USD.")])
    before = store.count_chunks("u1")
    backend.fail = True
    with pytest.raises(BackendError):
        await manager.sync(backend, "u1", full=True)  # type: ignore[arg-type]
    assert store.count_chunks("u1") == before and store.get_index("u1") is not None
    assert len(store.vectors("u1", reg.preferred.id)) == before

    # A reindex that works still rebuilds everything and drops what the server no longer has.
    backend.fail = False
    backend.set_items([item("doc:a", "Net 30 payment terms now.")])
    report = await manager.sync(backend, "u1", full=True)  # type: ignore[arg-type]
    assert report.full and report.changed == 1 and report.deleted == 1 and report.embedded == store.count_chunks("u1")
    assert "since" not in backend.calls[-1] or backend.calls[-1]["since"] is None


class GatedBackend(FakeBackend):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.reading = asyncio.Event()
        self.release = asyncio.Event()

    async def get(self, path: str, **params: Any) -> Any:
        result = await super().get(path, **params)  # the corpus is read…
        if path == "/knowledge/corpus":
            self.reading.set()
            await self.release.wait()  # …then the write lands before the sync finishes
        return result


async def test_a_change_notified_during_a_sync_is_not_lost() -> None:
    store, reg, manager, _b = await synced([item("doc:a", "Net 14 payment terms.")])
    manager.throttle = 3600  # only a change notification makes a new sync due
    backend = GatedBackend("u1", [item("doc:a", "Net 14 payment terms.")])
    manager.mark_dirty("u1")
    running = asyncio.create_task(manager.sync(backend, "u1"))  # type: ignore[arg-type]
    await asyncio.wait_for(backend.reading.wait(), 2)
    backend.upsert(item("doc:new", "Kickoff call notes.", updated="2026-12-16T10:00:01.000Z"))
    manager.mark_dirty("u1")  # the backend's notification for that write
    backend.release.set()
    await running
    assert manager.due("u1"), "the second change must leave the index dirty"
    await manager.sync(backend, "u1")  # type: ignore[arg-type]
    assert "doc:new" in store.item_hashes("u1")


async def test_background_sync_goes_round_again_for_changes_that_arrive_while_it_runs(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.rag.service.DEBOUNCE_SECONDS", 0.01)
    rag = RagService(make_settings(), store=RagStore(":memory:"))
    rag.sync_manager.throttle = 3600
    backend = GatedBackend("u1", [item("doc:a", "Net 14 payment terms.")])
    try:
        assert rag.schedule_sync(backend, "u1") == "scheduled"  # type: ignore[arg-type]
        await asyncio.wait_for(backend.reading.wait(), 2)
        backend.upsert(item("doc:new", "Kickoff call notes.", updated="2026-12-16T10:00:01.000Z"))
        assert rag.schedule_sync(backend, "u1") == "coalesced"  # type: ignore[arg-type]
        backend.release.set()
        for _ in range(200):
            if "doc:new" in rag.store.item_hashes("u1") and "u1" not in rag._pending:
                break
            await asyncio.sleep(0.01)
        assert "doc:new" in rag.store.item_hashes("u1")
        assert not rag.sync_manager.is_dirty("u1")
    finally:
        await rag.aclose()


async def test_purge_drops_the_users_cached_query_vectors() -> None:
    rag = RagService(make_settings(), store=RagStore(":memory:"))
    backend = FakeBackend("u1", [item("doc:a", "Hourly rate is 90 USD for design work."), item("doc:b", "Net 14 payment terms.")])
    try:
        await rag.sync(backend)  # type: ignore[arg-type]
        await rag.search(backend, "design rate", tz=UTC, now=NOW)  # type: ignore[arg-type]
        assert any(k[2] == "u1" for k in rag.cache._data)
        await rag.purge(backend)  # type: ignore[arg-type]
        # The new index starts again at IDF revision 1: vectors built with the old table must not be reused.
        assert not any(k[2] == "u1" for k in rag.cache._data)
    finally:
        await rag.aclose()


def test_local_embedder_version_changed_with_the_tokeniser() -> None:
    assert LocalHashEmbedder().id == "local-hash-1024-v2"


# ---------------------------------------------------------------- citations

def test_citation_ranges_and_semicolons_are_checked_and_normalised() -> None:
    guard = CitationGuard(lambda: {1, 2, 3})
    out = guard.feed("Rates rose [1; 2] and fell [2-5]. Ranges like [1-100], dates like [2024-01-05] and [1–2] stay readable.") + guard.flush()
    assert out == "Rates rose [1, 2] and fell [2, 3]. Ranges like [1-100], dates like [2024-01-05] and [1, 2] stay readable."
    assert sorted(set(guard.invalid)) == [4, 5]
    assert check_citations("see [1-3] and [7]", {1, 2}) == {"cited": [1, 2], "invalid": [3, 7]}


# ---------------------------------------------------------------- the request deadline after writes

async def test_the_deadline_after_a_write_says_the_changes_are_saved() -> None:
    async def wrote_then_hung():
        yield {"type": "tool_result", "id": "c1", "name": "create_task", "ok": True, "summary": "Created task"}
        await asyncio.sleep(10)
        yield {"type": "done"}

    frames = await collect(sse_stream(wrote_then_hung(), heartbeat=0.05, timeout=0.2))
    error = json.loads(next(f for f in frames if '"type": "error"' in f)[len("data: "):])
    assert SAVED_CHANGES_NOTE in error["message"] and "try again" not in error["message"].lower()


async def test_the_deadline_without_writes_still_invites_a_retry() -> None:
    async def read_then_hung():
        yield {"type": "tool_result", "id": "c1", "name": "list_tasks", "ok": True, "summary": "3 tasks"}
        await asyncio.sleep(10)
        yield {"type": "done"}

    frames = await collect(sse_stream(read_then_hung(), heartbeat=0.05, timeout=0.2))
    error = json.loads(next(f for f in frames if '"type": "error"' in f)[len("data: "):])
    assert "Please try again" in error["message"]


async def test_a_crash_after_a_write_says_the_changes_are_saved() -> None:
    async def wrote_then_crashed():
        yield {"type": "tool_result", "id": "c1", "name": "create_invoice", "ok": True, "summary": "Created draft"}
        raise RuntimeError("boom")

    frames = await collect(sse_stream(wrote_then_crashed(), heartbeat=1, timeout=5))
    error = json.loads(next(f for f in frames if '"type": "error"' in f)[len("data: "):])
    assert SAVED_CHANGES_NOTE in error["message"] and "crashed" not in error
