"""FastAPI entrypoint. Only the NestJS backend calls this service (no CORS)."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator, Awaitable, Callable, Literal

import httpx
from fastapi import Depends, FastAPI, Header, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from . import __version__
from .agent import ActionDecision, Agent, HistoryItem, PendingAction
from .backend_client import BackendClient
from .config import Settings, get_settings
from .errors import BackendError, SessionExpiredError, api_error
from .features import AIFailedError, daily_briefing, draft_email, prospect_insights, task_breakdown
from .proposals import generate_proposal
from .providers import build_providers
from .prompts import SAVED_CHANGES_NOTE
from .providers.base import Provider
from .rag.service import RagContext, RagService
from .security import RequestGuardMiddleware, require_ai_enabled, require_internal_key
from .timeutil import get_zone, now_in
from .tools import compact as C
from .tools.base import ToolContext, UserProfile
from .tools.registry import get_tool

log = logging.getLogger("ai.main")

ProviderFactory = Callable[[Settings], list[Provider]]


# --------------------------------------------------------------------------- request models

class _Model(BaseModel):
    model_config = ConfigDict(extra="ignore")


class UserIn(_Model):
    name: str | None = None
    timezone: str | None = None
    currency: str | None = None
    hourlyRate: float | None = None


class ContextIn(_Model):
    page: str | None = None
    entityType: Literal["task", "prospect", "project"] | None = None
    entityId: str | None = None


class MessageIn(_Model):
    role: Literal["user", "assistant"]
    content: str = ""


class PendingActionIn(_Model):
    id: str
    name: str
    input: dict[str, Any] = Field(default_factory=dict)


class ActionDecisionIn(_Model):
    id: str
    approved: bool


class ChatIn(_Model):
    userToken: str = Field(min_length=1)
    messages: list[MessageIn] = Field(default_factory=list)
    pendingAction: PendingActionIn | None = None
    actionDecision: ActionDecisionIn | None = None
    context: ContextIn | None = None
    user: UserIn | None = None


class InsightsIn(_Model):
    userToken: str = Field(min_length=1)
    prospectId: str = Field(min_length=1)


class BriefingIn(_Model):
    userToken: str = Field(min_length=1)
    user: UserIn | None = None


class BreakdownIn(_Model):
    userToken: str = Field(min_length=1)
    taskId: str = Field(min_length=1)
    create: bool = False


class DraftEmailIn(_Model):
    userToken: str = Field(min_length=1)
    prospectId: str = Field(min_length=1)
    purpose: Literal["follow_up", "proposal", "intro", "thank_you", "custom"] = "follow_up"
    notes: str | None = None
    user: UserIn | None = None


class ProposalIn(_Model):
    userToken: str = Field(min_length=1)
    prospectId: str = Field(min_length=1)
    brief: str | None = Field(default=None, max_length=4000)
    user: UserIn | None = None


KnowledgeSource = Literal["doc", "prospect", "activity", "task", "project"]


class RagTokenIn(_Model):
    userToken: str = Field(min_length=1)
    #: /v1/rag/sync only: false (default) = debounced background sync, true = sync inline and return the report.
    wait: bool = False


class RagSearchIn(_Model):
    userToken: str = Field(min_length=1)
    query: str = Field(min_length=1, max_length=1000)
    k: int | None = Field(default=None, ge=1, le=20)
    sourceTypes: list[KnowledgeSource] | None = None
    prospectId: str | None = None
    projectId: str | None = None
    rerank: Literal["auto", "llm", "heuristic", "off"] | None = None
    expand: bool | None = None


# --------------------------------------------------------------------------- helpers

def _http(request: Request) -> httpx.AsyncClient:
    app = request.app
    if getattr(app.state, "http", None) is None:
        settings: Settings = app.state.settings
        app.state.http = httpx.AsyncClient(timeout=settings.backend_timeout_seconds)
    return app.state.http


def _providers(request: Request) -> list[Provider]:
    app = request.app
    if getattr(app.state, "providers", None) is None:
        app.state.providers = app.state.provider_factory(app.state.settings)
    return app.state.providers


def _rag(request: Request) -> RagService:
    """The app-wide RAG service, created on first use (so importing the app creates no files)."""
    app = request.app
    settings: Settings = app.state.settings
    if not settings.rag_enabled:
        raise api_error(503, "RAG_DISABLED", "The knowledge base is disabled on this server")
    if getattr(app.state, "rag", None) is None:
        app.state.rag = RagService(settings, http=_http(request))
    return app.state.rag


def _rag_or_none(request: Request) -> RagService | None:
    try:
        return _rag(request)
    except Exception:  # noqa: BLE001 - RAG problems must not take the copilot down
        log.exception("RAG unavailable")
        return None


def _rag_context(request: Request, backend: BackendClient, tz: Any, now: Any, *, providers: list[Provider] | None,
                 boost: set[str] | None = None) -> RagContext | None:
    rag = _rag_or_none(request)
    return RagContext(rag, backend, providers=providers, tz=tz, now=now, boost_entities=boost) if rag is not None else None


def _backend(request: Request, token: str) -> BackendClient:
    settings: Settings = request.app.state.settings
    return BackendClient(settings.backend_url, token, http=_http(request), timeout=settings.backend_timeout_seconds)


async def _resolve_user(backend: BackendClient, given: UserIn | None) -> UserProfile:
    """Use the profile the backend sent; fill gaps from /auth/me (best effort)."""
    data: dict[str, Any] = given.model_dump(exclude_none=True) if given else {}
    if not data.get("timezone") or not data.get("name"):
        try:
            me = await asyncio.wait_for(backend.get("/auth/me"), timeout=4)
            if isinstance(me, dict):
                data = {**{k: me.get(k) for k in ("name", "timezone", "currency", "hourlyRate")}, **data}
        except SessionExpiredError:
            raise
        except (BackendError, asyncio.TimeoutError):
            pass
    tz = get_zone(data.get("timezone"))
    return UserProfile(
        name=str(data.get("name") or "there"),
        timezone=str(tz.key),
        currency=str(data.get("currency") or "USD"),
        hourly_rate=float(data["hourlyRate"]) if data.get("hourlyRate") not in (None, "") else None,
    )


async def _context_entity(backend: BackendClient, ctx: ContextIn | None) -> dict[str, Any] | None:
    if ctx is None or not ctx.entityType or not ctx.entityId:
        return None
    path, fn = {
        "task": (f"/tasks/{ctx.entityId}", C.task),
        "prospect": (f"/prospects/{ctx.entityId}", C.prospect),
        "project": (f"/projects/{ctx.entityId}", C.project),
    }[ctx.entityType]
    try:
        data = await asyncio.wait_for(backend.get(path), timeout=4)
    except (BackendError, asyncio.TimeoutError):
        return None
    return fn(data) if isinstance(data, dict) else None


def _map_backend_error(exc: BackendError) -> Exception:
    if isinstance(exc, SessionExpiredError) or exc.status == 401:
        return api_error(401, "SESSION_EXPIRED", "Your session expired. Please sign in again.")
    if exc.status == 404:
        return api_error(404, "NOT_FOUND", exc.message)
    if 400 <= exc.status < 500:
        return api_error(exc.status, "BACKEND_REJECTED", exc.message)
    return api_error(502, "BACKEND_ERROR", exc.message)


def sse(event: dict[str, Any]) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False, default=str)}\n\n"


async def sse_stream(
    events: AsyncIterator[dict[str, Any]],
    *,
    heartbeat: float,
    timeout: float,
    on_close: Callable[[], Awaitable[None]] | None = None,
) -> AsyncIterator[str]:
    """Pump agent events into SSE frames with `: ping` heartbeats and an overall deadline."""
    queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

    async def produce() -> None:
        try:
            async for ev in events:
                await queue.put(ev)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("event producer crashed")
            await queue.put({"type": "error", "crashed": True})
        finally:
            await queue.put(None)

    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout
    task = asyncio.create_task(produce())
    done_sent = False
    #: Successful write/confirm steps already streamed: once data changed, a stop must not say "try again".
    writes = 0

    def stopped(message: str) -> dict[str, Any]:
        return {"type": "error", "message": f"{message} {SAVED_CHANGES_NOTE if writes else 'Please try again.'}"}

    try:
        while True:
            remaining = deadline - loop.time()
            if remaining <= 0:
                log.warning("chat request hit the %.0fs deadline", timeout)
                yield sse(stopped("This request took too long and was stopped."))
                break
            try:
                item = await asyncio.wait_for(queue.get(), timeout=min(heartbeat, remaining))
            except asyncio.TimeoutError:
                if deadline - loop.time() > 0:
                    yield ": ping\n\n"
                continue
            if item is None:
                break
            if item.get("type") == "done":
                done_sent = True
            elif item.get("type") == "tool_result" and item.get("ok"):
                tool = get_tool(str(item.get("name")))
                if tool is not None and tool.kind in ("write", "confirm"):
                    writes += 1
            elif item.get("type") == "error" and item.get("crashed") is True:
                item = stopped("Something went wrong on my side.")
            yield sse(item)
            if done_sent:
                break
        if not done_sent:
            yield sse({"type": "done"})
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task
        if on_close is not None:
            with contextlib.suppress(Exception):
                await on_close()


# --------------------------------------------------------------------------- app factory

def create_app(settings: Settings | None = None, provider_factory: ProviderFactory = build_providers) -> FastAPI:
    settings = settings or get_settings()
    logging.basicConfig(level=settings.log_level.upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    for noisy in ("httpx", "httpx2", "httpcore", "httpcore2", "anthropic"):
        logging.getLogger(noisy).setLevel(logging.WARNING)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        providers = settings.configured_providers()
        log.info("AI service %s starting: providers=%s backend=%s", __version__, providers or "none (AI disabled)", settings.backend_url)
        if not settings.ai_service_key:
            log.warning("AI_SERVICE_KEY is not set%s", " — allowed in development only" if settings.is_dev else " — all /v1 calls will be rejected")
        yield
        for p in getattr(app.state, "providers", None) or []:
            with contextlib.suppress(Exception):
                await p.aclose()
        if getattr(app.state, "rag", None) is not None:
            with contextlib.suppress(Exception):
                await app.state.rag.aclose()
        if getattr(app.state, "http", None) is not None:
            await app.state.http.aclose()

    app = FastAPI(title="FreelancePilot AI", version=__version__, lifespan=lifespan, docs_url="/docs", redoc_url=None)
    app.state.settings = settings
    app.state.provider_factory = provider_factory
    app.state.providers = None
    app.state.http = None
    app.state.rag = None
    app.add_middleware(RequestGuardMiddleware, max_bytes=settings.max_request_bytes)

    guarded = [Depends(require_internal_key), Depends(require_ai_enabled)]

    @app.get("/health")
    async def health(request: Request) -> dict[str, Any]:
        configured = settings.configured_providers()
        rag_info: dict[str, Any] = {"enabled": settings.rag_enabled, "ready": False, "embedder": None}
        if settings.rag_enabled:
            rag = _rag_or_none(request)
            if rag is not None:
                rag_info.update(ready=True, embedder=rag.embedder_id, lexical="fts5" if rag.store.fts else "python-bm25")
        return {"status": "ok", "aiEnabled": bool(configured), "providers": configured, "primary": configured[0] if configured else None,
                "rag": rag_info}

    @app.post("/v1/agent/chat", dependencies=guarded)
    async def chat(body: ChatIn, request: Request) -> StreamingResponse:
        backend = _backend(request, body.userToken)
        providers = _providers(request)

        async def events() -> AsyncIterator[dict[str, Any]]:
            try:
                user, entity = await asyncio.gather(_resolve_user(backend, body.user), _context_entity(backend, body.context))
            except SessionExpiredError:
                yield {"type": "error", "message": "Your session expired. Please sign in again."}
                yield {"type": "done"}
                return
            tz = get_zone(user.timezone)
            now = now_in(tz)
            boost = {body.context.entityId} if body.context and body.context.entityType in ("prospect", "project") and body.context.entityId else None
            rag_ctx = _rag_context(request, backend, tz, now, providers=providers, boost=boost)
            ctx = ToolContext(backend=backend, user=user, tz=tz, now=now, rag=rag_ctx)
            agent = Agent(
                preretrieval_timeout=settings.rag_preretrieval_timeout_seconds,
                providers=providers,
                ctx=ctx,
                max_steps=settings.agent_max_steps,
                tool_timeout=settings.tool_timeout_seconds,
                context=body.context.model_dump(exclude_none=True) if body.context else None,
                context_entity=entity,
                is_disconnected=request.is_disconnected,
                tool_selection=settings.agent_tool_selection,
                memory=settings.agent_memory_enabled,
                guardrails=settings.agent_guardrails,
                generate_title=settings.agent_auto_title,
            )
            history = [HistoryItem(m.role, m.content) for m in body.messages]
            pending = PendingAction(body.pendingAction.id, body.pendingAction.name, body.pendingAction.input) if body.pendingAction else None
            decision = ActionDecision(body.actionDecision.id, body.actionDecision.approved) if body.actionDecision else None
            async for ev in agent.run(history, pending, decision):
                yield ev

        if not body.messages and body.actionDecision is None:
            raise api_error(422, "INVALID_REQUEST", "Either messages or actionDecision is required")
        return StreamingResponse(
            sse_stream(events(), heartbeat=settings.heartbeat_seconds, timeout=settings.request_timeout_seconds),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"},
        )

    async def _run_feature(coro: Awaitable[dict[str, Any]]) -> dict[str, Any]:
        try:
            return await coro
        except BackendError as exc:
            raise _map_backend_error(exc) from exc
        except AIFailedError as exc:
            raise api_error(502, "AI_FAILED", str(exc)) from exc

    @app.post("/v1/insights/prospect", dependencies=guarded)
    async def insights(body: InsightsIn, request: Request) -> dict[str, Any]:
        backend = _backend(request, body.userToken)

        async def go() -> dict[str, Any]:
            user = await _resolve_user(backend, None)
            tz = get_zone(user.timezone)
            rag_ctx = _rag_context(request, backend, tz, now_in(tz), providers=None, boost={body.prospectId})
            return await prospect_insights(_providers(request), backend, body.prospectId, user, rag=rag_ctx)

        return await _run_feature(go())

    @app.post("/v1/briefing", dependencies=guarded)
    async def briefing(body: BriefingIn, request: Request) -> dict[str, Any]:
        backend = _backend(request, body.userToken)

        async def go() -> dict[str, Any]:
            user = await _resolve_user(backend, body.user)
            tz = get_zone(user.timezone)
            rag_ctx = _rag_context(request, backend, tz, now_in(tz), providers=None)
            return await daily_briefing(_providers(request), backend, user, rag=rag_ctx)

        return await _run_feature(go())

    @app.post("/v1/tasks/breakdown", dependencies=guarded)
    async def breakdown(body: BreakdownIn, request: Request) -> dict[str, Any]:
        backend = _backend(request, body.userToken)
        return await _run_feature(task_breakdown(_providers(request), backend, body.taskId, body.create))

    @app.post("/v1/draft-email", dependencies=guarded)
    async def draft(body: DraftEmailIn, request: Request) -> dict[str, Any]:
        backend = _backend(request, body.userToken)

        async def go() -> dict[str, Any]:
            user = await _resolve_user(backend, body.user)
            tz = get_zone(user.timezone)
            rag_ctx = _rag_context(request, backend, tz, now_in(tz), providers=None, boost={body.prospectId})
            return await draft_email(_providers(request), backend, body.prospectId, body.purpose, body.notes, user, rag=rag_ctx)

        return await _run_feature(go())

    @app.post("/v1/proposals/generate", dependencies=guarded)
    async def proposal(body: ProposalIn, request: Request) -> dict[str, Any]:
        backend = _backend(request, body.userToken)

        async def go() -> dict[str, Any]:
            user = await _resolve_user(backend, body.user)
            tz = get_zone(user.timezone)
            rag_ctx = _rag_context(request, backend, tz, now_in(tz), providers=None, boost={body.prospectId})
            return await generate_proposal(_providers(request), backend, body.prospectId, body.brief, user, rag=rag_ctx)

        return await _run_feature(go())

    # ------------------------------------------------------------------ knowledge base (RAG)
    # Retrieval is not an LLM feature: these routes work with AI disabled (local embeddings +
    # heuristic rerank). With a provider configured, search also uses LLM expansion and rerank.
    keyed = [Depends(require_internal_key)]

    async def _rag_call(coro: Awaitable[Any]) -> Any:
        try:
            return await coro
        except BackendError as exc:
            raise _map_backend_error(exc) from exc

    @app.post("/v1/rag/sync", dependencies=keyed)
    async def rag_sync(body: RagTokenIn, request: Request) -> Any:
        rag = _rag(request)
        backend = _backend(request, body.userToken)

        async def go() -> Any:
            if body.wait:
                report = await rag.sync(backend, force=True)
                return {"status": "synced", **report.to_api()}
            uid = await rag.user_id(backend)
            return JSONResponse(status_code=202, content={"status": rag.schedule_sync(backend, uid)})

        return await _rag_call(go())

    @app.post("/v1/rag/reindex", dependencies=keyed)
    async def rag_reindex(body: RagTokenIn, request: Request) -> dict[str, Any]:
        rag = _rag(request)
        backend = _backend(request, body.userToken)

        async def go() -> dict[str, Any]:
            report = await rag.sync(backend, full=True)
            return {"status": "reindexed", **report.to_api(), "stats": rag.stats(report.user_id)}

        return await _rag_call(go())

    @app.post("/v1/rag/purge", dependencies=keyed)
    async def rag_purge(body: RagTokenIn, request: Request) -> dict[str, Any]:
        """Account deletion: drop everything indexed for the token's user (called before the user is deleted)."""
        rag = _rag(request)
        backend = _backend(request, body.userToken)

        async def go() -> dict[str, Any]:
            return {"status": "purged", **await rag.purge(backend)}

        return await _rag_call(go())

    async def _stats(request: Request, token: str) -> dict[str, Any]:
        rag = _rag(request)
        backend = _backend(request, token)

        async def go() -> dict[str, Any]:
            return rag.stats(await rag.user_id(backend))

        return await _rag_call(go())

    @app.post("/v1/rag/stats", dependencies=keyed)
    async def rag_stats_post(body: RagTokenIn, request: Request) -> dict[str, Any]:
        return await _stats(request, body.userToken)

    @app.get("/v1/rag/stats", dependencies=keyed)
    async def rag_stats_get(request: Request, x_user_token: str | None = Header(default=None)) -> dict[str, Any]:
        if not x_user_token:
            raise api_error(401, "UNAUTHORIZED", "Missing X-User-Token header")
        return await _stats(request, x_user_token)

    @app.post("/v1/rag/search", dependencies=keyed)
    async def rag_search(body: RagSearchIn, request: Request) -> dict[str, Any]:
        rag = _rag(request)
        backend = _backend(request, body.userToken)

        async def go() -> dict[str, Any]:
            me = await _resolve_user(backend, None)
            tz = get_zone(me.timezone)
            providers = _providers(request) if settings.ai_enabled else []
            ctx = RagContext(rag, backend, providers=providers, tz=tz, now=now_in(tz))
            result = await ctx.search(body.query, k=body.k, source_types=body.sourceTypes, prospect_id=body.prospectId,
                                      project_id=body.projectId, rerank=body.rerank, expansion=body.expand)
            return result.to_api()

        return await _rag_call(go())

    return app


app = create_app()
