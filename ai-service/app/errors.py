"""Shared exception types and HTTP error helpers."""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException


def api_error(status: int, code: str, message: str) -> HTTPException:
    """An HTTPException whose body is `{"detail": {"error": code, "message": message}}`."""
    return HTTPException(status_code=status, detail={"error": code, "message": message})


class BackendError(Exception):
    """A non-2xx answer (or transport failure) from the NestJS backend."""

    def __init__(self, status: int, message: str, payload: Any = None) -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.payload = payload


class SessionExpiredError(BackendError):
    """The backend rejected the user's token (401)."""

    def __init__(self, message: str = "Your session expired. Please sign in again.") -> None:
        super().__init__(401, message)


class ProviderError(Exception):
    """A model provider failed. `retryable` means another provider may succeed."""

    def __init__(self, provider: str, message: str, *, status: int | None = None, retryable: bool = True) -> None:
        super().__init__(f"{provider}: {message}")
        self.provider = provider
        self.message = message
        self.status = status
        self.retryable = retryable
