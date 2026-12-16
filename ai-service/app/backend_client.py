"""Async client for the NestJS backend, acting as the end user (Bearer token)."""

from __future__ import annotations

import hashlib
import logging
import time
from typing import Any

import httpx

from .errors import BackendError, SessionExpiredError

log = logging.getLogger("ai.backend")


def _clean(params: dict[str, Any] | None) -> dict[str, Any] | None:
    if not params:
        return None
    out: dict[str, Any] = {}
    for key, value in params.items():
        if value is None or value == "":
            continue
        out[key] = ("true" if value else "false") if isinstance(value, bool) else value
    return out or None


def _error_message(response: httpx.Response) -> tuple[str, Any]:
    try:
        payload = response.json()
    except ValueError:
        text = response.text.strip()
        return (text[:300] or response.reason_phrase or f"HTTP {response.status_code}"), None
    message: Any = payload.get("message") if isinstance(payload, dict) else None
    if isinstance(message, list):
        message = "; ".join(str(m) for m in message)
    if not message and isinstance(payload, dict):
        message = payload.get("error")
    return str(message or response.reason_phrase or f"HTTP {response.status_code}"), payload


class BackendClient:
    """Thin wrapper that adds the user's token, maps errors and retries connect failures once."""

    def __init__(
        self,
        base_url: str,
        token: str,
        *,
        http: httpx.AsyncClient | None = None,
        timeout: float = 12.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self._token = token
        self._http = http
        self._owns_http = http is None
        self._timeout = timeout

    @property
    def token_fingerprint(self) -> str:
        """sha256 of the user's token: a cache key that never stores the token itself."""
        return hashlib.sha256(self._token.encode("utf-8")).hexdigest()

    async def __aenter__(self) -> "BackendClient":
        if self._http is None:
            self._http = httpx.AsyncClient(timeout=self._timeout)
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.aclose()

    async def aclose(self) -> None:
        if self._owns_http and self._http is not None:
            await self._http.aclose()
            self._http = None

    def _client(self) -> httpx.AsyncClient:
        if self._http is None:
            self._http = httpx.AsyncClient(timeout=self._timeout)
            self._owns_http = True
        return self._http

    async def request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json: Any = None,
    ) -> Any:
        if any(seg in (".", "..") for seg in path.split("?", 1)[0].split("/")):
            # httpx resolves dot segments, so "/tasks/../auth/me" would silently become "/auth/me".
            raise BackendError(400, "Invalid record id.")
        url = f"{self.base_url}/{path.lstrip('/')}"
        headers = {"Authorization": f"Bearer {self._token}", "Accept": "application/json"}
        started = time.perf_counter()
        response: httpx.Response | None = None
        for attempt in range(2):
            try:
                response = await self._client().request(
                    method, url, params=_clean(params), json=json, headers=headers, timeout=self._timeout
                )
                break
            except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
                if attempt == 0:
                    log.info("backend connect failed (%s %s), retrying once", method, path)
                    continue
                raise BackendError(503, "The FreelancePilot server is unreachable right now.") from exc
            except httpx.TimeoutException as exc:
                raise BackendError(504, "The FreelancePilot server took too long to answer.") from exc
            except httpx.HTTPError as exc:
                raise BackendError(502, f"Could not reach the FreelancePilot server ({type(exc).__name__}).") from exc
        assert response is not None
        log.debug("backend %s %s -> %s in %.0fms", method, path, response.status_code, (time.perf_counter() - started) * 1000)

        if response.status_code == 401:
            raise SessionExpiredError()
        if response.status_code >= 400:
            message, payload = _error_message(response)
            raise BackendError(response.status_code, message, payload)
        if response.status_code == 204 or not response.content:
            return None
        try:
            return response.json()
        except ValueError as exc:
            raise BackendError(502, "The FreelancePilot server returned an unreadable response.") from exc

    async def get(self, path: str, **params: Any) -> Any:
        return await self.request("GET", path, params=params)

    async def post(self, path: str, json: Any = None) -> Any:
        return await self.request("POST", path, json=json if json is not None else {})

    async def patch(self, path: str, json: Any) -> Any:
        return await self.request("PATCH", path, json=json)

    async def delete(self, path: str) -> Any:
        return await self.request("DELETE", path)
