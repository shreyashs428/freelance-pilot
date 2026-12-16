"""Shared-secret check for calls from the backend, plus request-size and header hardening."""

from __future__ import annotations

import hmac
import logging

import json
from typing import Any, Awaitable, Callable

from fastapi import Header, Request

from .config import Settings
from .errors import api_error

log = logging.getLogger("ai.security")
_warned = False


def check_internal_key(settings: Settings, provided: str | None) -> bool:
    """Constant-time comparison of the X-Internal-Key header against AI_SERVICE_KEY."""
    global _warned
    expected = settings.ai_service_key
    if not expected:
        if settings.is_dev:
            if not _warned:
                log.warning("AI_SERVICE_KEY is empty: accepting unauthenticated calls (development only).")
                _warned = True
            return True
        return False
    if not provided:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


async def require_internal_key(request: Request, x_internal_key: str | None = Header(default=None)) -> None:
    settings: Settings = request.app.state.settings
    if not check_internal_key(settings, x_internal_key):
        raise api_error(401, "UNAUTHORIZED", "Missing or invalid internal key")


async def require_ai_enabled(request: Request) -> None:
    settings: Settings = request.app.state.settings
    if not settings.ai_enabled:
        raise api_error(503, "AI_DISABLED", "AI is not configured")


Scope = dict[str, Any]
Message = dict[str, Any]
Receive = Callable[[], Awaitable[Message]]
Send = Callable[[Message], Awaitable[None]]
ASGIApp = Callable[[Scope, Receive, Send], Awaitable[None]]

#: Sent on every HTTP response. The service only talks JSON/SSE to the backend, never to browsers.
SECURITY_HEADERS: list[tuple[bytes, bytes]] = [
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"no-referrer"),
    (b"cache-control", b"no-store"),
]


class RequestGuardMiddleware:
    """Pure ASGI middleware: rejects bodies over `max_bytes` with 413 (by Content-Length up front; a
    body without one, e.g. chunked, is buffered up to the limit first) and adds conservative security
    headers to every response. Streaming responses (SSE) pass through untouched apart from the headers."""

    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def _reject(self, send: Send) -> None:
        body = json.dumps({"detail": {"error": "PAYLOAD_TOO_LARGE", "message": f"Request body is larger than {self.max_bytes} bytes"}}).encode()
        await send({"type": "http.response.start", "status": 413,
                    "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode()), *SECURITY_HEADERS]})
        await send({"type": "http.response.body", "body": body})

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return
        headers = dict(scope.get("headers") or [])
        length = headers.get(b"content-length")
        if length is not None:
            try:
                if int(length) > self.max_bytes:
                    await self._reject(send)
                    return
            except ValueError:
                pass
        elif scope.get("method") in ("POST", "PUT", "PATCH"):
            # No declared length: read the body (bounded) before the app sees it, then replay it.
            buffered: list[Message] = []
            seen = 0
            while True:
                message = await receive()
                buffered.append(message)
                if message.get("type") != "http.request":
                    break
                seen += len(message.get("body") or b"")
                if seen > self.max_bytes:
                    await self._reject(send)
                    return
                if not message.get("more_body"):
                    break
            upstream = receive

            async def replay() -> Message:
                return buffered.pop(0) if buffered else await upstream()

            receive = replay

        async def send_with_headers(message: Message) -> None:
            if message.get("type") == "http.response.start":
                existing = {k.lower() for k, _ in message.get("headers") or []}
                extra = [(k, v) for k, v in SECURITY_HEADERS if k not in existing]
                message = {**message, "headers": [*(message.get("headers") or []), *extra]}
            await send(message)

        await self.app(scope, receive, send_with_headers)
