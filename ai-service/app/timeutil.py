"""Timezone-aware date helpers. The backend stores timestamps in UTC; dates are YYYY-MM-DD."""

from __future__ import annotations

import re
from datetime import date, datetime, time, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DATE_RE = r"^\d{4}-\d{2}-\d{2}$"
_DATE = re.compile(DATE_RE)
_LOCAL_DT = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$")
_HHMM = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")


def get_zone(name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo((name or "UTC").strip() or "UTC")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def now_in(tz: ZoneInfo) -> datetime:
    return datetime.now(timezone.utc).astimezone(tz)


def to_utc_iso(dt: datetime) -> str:
    """`2026-12-16T09:30:00.000Z` style, as the backend uses."""
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.astimezone(timezone.utc).microsecond // 1000:03d}Z"


def parse_date(value: str) -> date:
    if not _DATE.match(value):
        raise ValueError(f"'{value}' is not a YYYY-MM-DD date")
    return date.fromisoformat(value)


def parse_hhmm(value: str) -> time:
    m = _HHMM.match(value.strip())
    if not m:
        raise ValueError(f"'{value}' is not an HH:MM time")
    return time(int(m.group(1)), int(m.group(2)))


def resolve_moment(value: str, tz: ZoneInfo, *, default_time: time = time(9, 0)) -> datetime:
    """Turn a date, a local date-time or an ISO timestamp with offset into an aware datetime.

    - `2026-12-18`            -> 09:00 local on that day
    - `2026-12-18T14:30`      -> 14:30 local
    - `2026-12-18T14:30:00Z`  -> as given
    """
    value = value.strip()
    if _DATE.match(value):
        return datetime.combine(date.fromisoformat(value), default_time, tzinfo=tz)
    if _LOCAL_DT.match(value):
        return datetime.fromisoformat(value.replace(" ", "T")).replace(tzinfo=tz)
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError(f"'{value}' is not a valid date or date-time") from exc
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=tz)


def local_date_of(iso: str | None, tz: ZoneInfo) -> date | None:
    """Calendar date (in `tz`) of a UTC timestamp string, or None."""
    if not iso:
        return None
    try:
        dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(tz).date()


def days_between(a: date, b: date) -> int:
    return (b - a).days


def friendly_moment(dt: datetime, tz: ZoneInfo) -> str:
    local = dt.astimezone(tz)
    return local.strftime("%Y-%m-%d %H:%M")


__all__ = [
    "DATE_RE",
    "get_zone",
    "now_in",
    "to_utc_iso",
    "parse_date",
    "parse_hhmm",
    "resolve_moment",
    "local_date_of",
    "days_between",
    "friendly_moment",
]
