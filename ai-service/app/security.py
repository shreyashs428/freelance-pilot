"""Shared-secret check for calls from the backend."""

from __future__ import annotations

import hmac
import logging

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
