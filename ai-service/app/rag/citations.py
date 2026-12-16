"""Citation bookkeeping for grounded answers.

- `RefRegistry` gives every retrieved chunk a stable `[n]` for the whole answer: numbering
  continues across several searches and a chunk retrieved twice keeps its first number.
- `CitationGuard` is a streaming filter on the assistant's text. It holds back at most a few
  characters after a `[` until it knows whether it is a citation marker (`[3]`, `[1, 2]`,
  `[1][4]`); markers pointing at refs that were never emitted as sources are removed before
  they reach the client. Everything else (links, checkboxes, code) passes through untouched.
"""

from __future__ import annotations

import re
from typing import Any, Callable

from .text import snippet

#: One ref or a range of refs ("3", "2-4", "2–4").
_REF = r"\d{1,3}(?:\s*[-–]\s*\d{1,3})?"
_MARKER = re.compile(rf"^\[({_REF}(?:\s*[,;]\s*{_REF})*)\]$")
_ANY_MARKER = re.compile(rf"\[({_REF}(?:\s*[,;]\s*{_REF})*)\]")
_MAX_HOLD = 16
#: A range longer than this is not a citation ("[1-100]").
_MAX_RANGE = 10


def _refs(group: str) -> list[int] | None:
    """The refs of a marker body ("1, 3-4" -> [1, 3, 4]); None when a range is not a plausible citation."""
    out: list[int] = []
    for part in re.split(r"\s*[,;]\s*", group.strip()):
        bounds = [int(x) for x in re.split(r"\s*[-–]\s*", part)]
        lo, hi = bounds[0], bounds[-1]
        if hi < lo or hi - lo >= _MAX_RANGE:
            return None
        out.extend(r for r in range(lo, hi + 1) if r not in out)
    return out


class RefRegistry:
    def __init__(self) -> None:
        self._by_chunk: dict[str, int] = {}
        self.items: dict[int, dict[str, Any]] = {}

    def __len__(self) -> int:
        return len(self.items)

    @property
    def valid(self) -> set[int]:
        return set(self.items)

    def assign(self, results: list[dict[str, Any]]) -> tuple[list[tuple[int, dict[str, Any]]], list[dict[str, Any]]]:
        """Number results. Returns ([(ref, result)...], new source items for the SSE `sources` event)."""
        numbered: list[tuple[int, dict[str, Any]]] = []
        new_items: list[dict[str, Any]] = []
        for r in results:
            key = str(r.get("chunkId"))
            ref = self._by_chunk.get(key)
            if ref is None:
                ref = len(self.items) + 1
                self._by_chunk[key] = ref
                item = source_item(ref, r)
                self.items[ref] = item
                new_items.append(item)
            numbered.append((ref, r))
        return numbered, new_items


def source_item(ref: int, r: dict[str, Any]) -> dict[str, Any]:
    md = dict(r.get("metadata") or {})
    item: dict[str, Any] = {
        "ref": ref,
        "title": r.get("title"),
        "sourceType": r.get("sourceType"),
        "entityId": r.get("entityId"),
        "snippet": snippet(str(r.get("text") or ""), 240),
        "score": r.get("score"),
        "chunkId": r.get("chunkId"),
    }
    prospect_id = md.get("prospectId") or (r.get("entityId") if r.get("sourceType") == "prospect" else None)
    if prospect_id:
        item["prospectId"] = prospect_id
    if md.get("projectId"):
        item["projectId"] = md["projectId"]
    keep = {k: md[k] for k in ("kind", "stage", "date", "heading", "prospectName", "projectName", "occurredAt") if md.get(k)}
    if keep:
        item["metadata"] = keep
    return item


class CitationGuard:
    """Streaming filter that drops citation markers whose ref was never emitted."""

    def __init__(self, valid: Callable[[], set[int]]) -> None:
        self._valid = valid  # read lazily so refs added mid-answer count
        self._hold = ""  # possibly a marker, e.g. " [1" (a single leading space is held with it)
        self._fence = False
        self._inline = False
        self._ticks = 0
        self._last = ""  # last emitted character
        self._url = False  # inside a Markdown link target "](...)"
        self.invalid: list[int] = []
        self.cited: set[int] = set()

    def _end_ticks(self) -> None:
        if self._ticks == 3:
            self._fence = not self._fence
        elif self._ticks == 1 and not self._fence:
            self._inline = not self._inline
        self._ticks = 0

    def feed(self, text: str) -> str:
        out: list[str] = []

        def emit(piece: str) -> None:
            if piece:
                out.append(piece)
                self._last = piece[-1]

        for ch in text:
            if self._url:  # Markdown link target: never touched
                if ch in ")\n ":
                    self._url = False
                emit(ch)
                continue
            if self._hold:
                if self._hold == " ":
                    if ch == "[":
                        self._hold = " ["
                        continue
                    self._hold = ""
                    emit(" ")
                else:
                    self._hold += ch
                    if ch == "]":
                        held, self._hold = self._hold, ""
                        emit(self._resolve(held))
                    elif not (ch.isdigit() or ch in " ,;-–") or len(self._hold) > _MAX_HOLD:
                        released, self._hold = self._hold, ""
                        if ch == "[":
                            emit(released[:-1])
                            self._hold = "["
                        else:
                            emit(released)
                    continue
            if ch == "`":
                self._ticks += 1
                emit(ch)
                continue
            if self._ticks:
                self._end_ticks()
            if ch == "(" and self._last == "]":
                self._url = True
                emit(ch)
                continue
            if not (self._fence or self._inline) and ch in " [":
                self._hold = ch
                continue
            emit(ch)
        return "".join(out)

    def flush(self) -> str:
        held, self._hold = self._hold, ""
        if self._ticks:
            self._end_ticks()
        return held

    def _resolve(self, held: str) -> str:
        lead = " " if held.startswith(" ") else ""
        marker = held[len(lead):]
        m = _MARKER.match(marker)
        refs = _refs(m.group(1)) if m else None
        if refs is None:
            return held
        valid = self._valid()
        good = [r for r in refs if r in valid]
        bad = [r for r in refs if r not in valid]
        self.invalid.extend(bad)
        self.cited.update(good)
        if not good:
            return ""
        # Always the one form the web app links: "[1, 2]" ("[1; 2]" and "[1-2]" used to pass through as plain
        # text, a range unchecked, so "[2-9]" reached the user with refs that had no source).
        return lead + "[" + ", ".join(str(r) for r in good) + "]"


def check_citations(text: str, valid: set[int]) -> dict[str, list[int]]:
    """Non-streaming post-check (used by tests and logging): cited vs invalid refs in a finished answer."""
    cited: set[int] = set()
    invalid: set[int] = set()
    for m in _ANY_MARKER.finditer(text):
        for x in _refs(m.group(1)) or []:
            (cited if x in valid else invalid).add(x)
    return {"cited": sorted(cited), "invalid": sorted(invalid)}
