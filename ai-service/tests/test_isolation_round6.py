"""Round 6 (bug round 1): tool ids can't escape their backend path, and a purge can't be undone by a sync in flight."""

from __future__ import annotations

import asyncio
from typing import Any

import httpx
import pytest

from app.backend_client import BackendClient
from app.errors import BackendError
from app.rag.service import RagService
from app.rag.store import RagStore
from app.tools import execute_tool
from tests.conftest import BASE, TOKEN, make_settings
from tests.rag_helpers import FakeBackend, item

# A record's own text (a prospect note, an email in the knowledge base) can steer the model into
# passing such values as ids. Interpolated into `/ai/memories/{id}` or `/prospects/{id}` they would
# reach other routes: "." -> DELETE /ai/memories (forget *every* memory, no confirmation),
# "../auth/me" -> PATCH /auth/me (rename the account).
ESCAPES = [".", "..", "../auth/me", "x/../../auth/me", "p1?stage=won", "p1#x", "a b", "%2e%2e"]


@pytest.mark.parametrize("bad", ESCAPES)
async def test_forget_memory_rejects_path_escaping_ids(ctx, backend_mock, bad: str) -> None:
    wipe_all = backend_mock.delete("/ai/memories").respond(200, json={"ok": True, "deleted": 7})
    one = backend_mock.route(method="DELETE", path__startswith="/api/ai/memories/").respond(200, json={"ok": True})
    out = await execute_tool(ctx, "forget_memory", {"memoryId": bad})
    assert not out.ok and "invalid format" in out.summary
    assert not wipe_all.called and not one.called


@pytest.mark.parametrize("name,field", [("update_prospect", "prospectId"), ("update_task", "taskId"), ("complete_task", "taskId"),
                                        ("get_invoice", "invoiceId"), ("complete_follow_up", "followUpId")])
async def test_write_and_read_tools_reject_path_escaping_ids(ctx, backend_mock, name: str, field: str) -> None:
    me = backend_mock.patch("/auth/me").respond(200, json={"id": "u1", "name": "Pwned"})
    anything = backend_mock.route().respond(200, json={})
    args: dict[str, Any] = {field: "../auth/me"}
    if name == "update_prospect":
        args["name"] = "Pwned"
    if name == "update_task":
        args["title"] = "Pwned"
    out = await execute_tool(ctx, name, args)
    assert not out.ok and "invalid format" in out.summary
    assert not me.called and not anything.called


async def test_real_ids_still_reach_their_route(ctx, backend_mock) -> None:
    uid = "3f2b8c1e-9a4d-4c7b-8e2f-1a2b3c4d5e6f"
    route = backend_mock.delete(f"/ai/memories/{uid}").respond(200, json={"ok": True})
    out = await execute_tool(ctx, "forget_memory", {"memoryId": uid})
    assert out.ok and route.called


@pytest.mark.parametrize("path", ["/tasks/../auth/me", "/ai/memories/.", "/prospects/./x", "/a/../../b"])
async def test_backend_client_refuses_dot_segments(backend_mock, path: str) -> None:
    anything = backend_mock.route().respond(200, json={})
    async with httpx.AsyncClient() as http:
        client = BackendClient(BASE, TOKEN, http=http)
        with pytest.raises(BackendError) as err:
            await client.delete(path)
    assert err.value.status == 400
    assert not anything.called


class SlowBackend(FakeBackend):
    """The corpus answer is held back until `release` is set, so a purge can land mid-sync."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.fetching = asyncio.Event()
        self.release = asyncio.Event()

    async def get(self, path: str, **params: Any) -> Any:
        if path == "/knowledge/corpus":
            self.fetching.set()
            await self.release.wait()
        return await super().get(path, **params)


async def test_purge_is_not_undone_by_a_sync_that_was_in_flight() -> None:
    rag = RagService(make_settings(), store=RagStore(":memory:"))
    backend = SlowBackend("u-gone", [item("doc:rates", "Hourly rate is 120 EUR for design work."), item("doc:terms", "Net 14 payment terms.")])
    try:
        # A lazy sync (e.g. a copilot search) is fetching the corpus when the account is deleted.
        sync = asyncio.create_task(rag.sync(backend))  # type: ignore[arg-type]
        await asyncio.wait_for(backend.fetching.wait(), 2)
        purge = asyncio.create_task(rag.purge(backend))  # type: ignore[arg-type]
        await asyncio.sleep(0.05)
        backend.release.set()
        await asyncio.wait_for(sync, 5)
        result = await asyncio.wait_for(purge, 5)
        assert result["chunks"] > 0
        assert rag.store.count_chunks("u-gone") == 0
        assert rag.store.get_index("u-gone") is None
        assert rag.stats("u-gone")["documents"] == 0
    finally:
        await rag.aclose()
