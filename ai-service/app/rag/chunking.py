"""Structure-aware recursive chunking with contextual chunk headers.

Splitting order: Markdown headings -> paragraphs/blocks -> sentences -> (last resort) words.
Chunks target ~`target_tokens` with ~`overlap` of sentence-level overlap between consecutive
chunks of the same section, so a chunk never starts or ends mid-sentence. Every chunk keeps
the heading path it lives under.

The *indexed* text of a chunk (what BM25 and the embedder see) gets a contextual header —
"[Proposal: Acme rebrand | proposal | Acme Corp]\nPricing > Phase 2\n..." — so a chunk that
just says "Phase 2 costs 3,000" is still findable by "Acme rebrand price". The raw chunk
text is kept separately for display.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from typing import Any

from .text import approx_tokens, split_sentences, word_tokens

#: An optional closing run of `#` only counts after a space ("## Rates for C#" keeps its "#").
_HEADING = re.compile(r"^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$")
_TABLE_ROW = re.compile(r"^\s*\|")
_TABLE_RULE = re.compile(r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$")
_FENCE = re.compile(r"^\s*(```|~~~)")
_LIST_ITEM = re.compile(r"^\s*([-*+]|\d+[.)])\s+")

SOURCE_LABELS = {"doc": "Doc", "prospect": "Prospect", "activity": "Activity", "task": "Task", "project": "Project"}
#: Source types that are always a single chunk (short CRM records).
SINGLE_CHUNK_TYPES = frozenset({"activity", "task"})


@dataclass
class Chunk:
    index: int
    text: str
    heading_path: list[str] = field(default_factory=list)
    tokens: int = 0


@dataclass
class _Section:
    path: list[str]
    blocks: list[str]
    level: int = 0


def _sections(text: str) -> list[_Section]:
    """Split Markdown into sections by heading, keeping the heading path. Code fences are opaque."""
    sections: list[_Section] = []
    path: list[tuple[int, str]] = []
    current = _Section([], [])
    buf: list[str] = []
    in_fence = False

    def flush_block() -> None:
        if buf:
            block = "\n".join(buf).strip()
            if block:
                current.blocks.append(block)
            buf.clear()

    for line in text.split("\n"):
        if _FENCE.match(line):
            if not in_fence:
                flush_block()
            buf.append(line)
            in_fence = not in_fence
            if not in_fence:
                flush_block()
            continue
        if in_fence:
            buf.append(line)
            continue
        m = _HEADING.match(line)
        if m:
            flush_block()
            if current.blocks or current.path:
                sections.append(current)
            level, title = len(m.group(1)), m.group(2).strip()
            path = [(lvl, t) for lvl, t in path if lvl < level] + [(level, title)]
            current = _Section([t for _, t in path], [], level)
            continue
        if not line.strip():
            flush_block()
            continue
        # a new list item after a non-list line starts a new block only if the previous line was prose
        if buf and _LIST_ITEM.match(line) and not _LIST_ITEM.match(buf[-1]) and not buf[-1].rstrip().endswith(":"):
            flush_block()
        buf.append(line)
    flush_block()
    if current.blocks or current.path:
        sections.append(current)
    return [s for s in sections if s.blocks] or ([_Section([], [text.strip()])] if text.strip() else [])


def _pack_lines(lines: list[str], max_tokens: int, head: list[str], tail: list[str]) -> list[str]:
    """Group lines into units of at most `max_tokens`, each wrapped in `head`/`tail` (fence or table header).

    Keeps the lines of a code block or a table together (one row per line, the header repeated on
    every piece) instead of flattening them into run-on prose or one unit per line.
    """
    budget = max(1, max_tokens - approx_tokens("\n".join(head + tail)))
    units: list[str] = []
    current: list[str] = []
    size = 0
    for line in lines:
        cost = approx_tokens(line)
        if current and size + cost > budget:
            units.append("\n".join(head + current + tail))
            current, size = [], 0
        if cost > budget:  # one huge line: cut it on its own
            units.extend("\n".join(head + [piece] + tail) for piece in _split_words(line, budget))
            continue
        current.append(line)
        size += cost
    if current:
        units.append("\n".join(head + current + tail))
    return units


def _split_words(text: str, max_tokens: int) -> list[str]:
    """Last resort: cut text at word boundaries, and a word with no spaces in it (CJK, a URL) by characters."""
    pieces: list[str] = []
    current: list[str] = []
    size = 0.0
    for word in text.split():
        cost = word_tokens(word)
        if cost > max_tokens:
            if current:
                pieces.append(" ".join(current))
                current, size = [], 0.0
            n = int(math.ceil(cost / max_tokens))
            step = int(math.ceil(len(word) / n))
            pieces.extend(word[i : i + step] for i in range(0, len(word), step))
            continue
        if current and size + cost > max_tokens:
            pieces.append(" ".join(current))
            current, size = [], 0.0
        current.append(word)
        size += cost
    if current:
        pieces.append(" ".join(current))
    return pieces


def _units(block: str, max_tokens: int) -> list[str]:
    """Break a block that is too big into sentence units (and words only as a last resort)."""
    if approx_tokens(block) <= max_tokens:
        return [block]
    lines = [line for line in block.split("\n") if line.strip()]
    if _FENCE.match(block) and len(lines) > 1:
        opener = lines[0].strip()
        closed = len(lines) > 1 and _FENCE.match(lines[-1]) is not None
        body = lines[1:-1] if closed else lines[1:]
        fence = _FENCE.match(opener).group(1)  # type: ignore[union-attr]
        return _pack_lines(body, max_tokens, [opener], [fence])
    if len(lines) > 1 and all(_TABLE_ROW.match(line) for line in lines):
        head = lines[:2] if _TABLE_RULE.match(lines[1]) else lines[:1]
        return _pack_lines(lines[len(head):], max_tokens, head, [])
    if block.count("\n") >= 2 and all(_LIST_ITEM.match(line) for line in lines):
        out: list[str] = []
        for line in lines:
            out.extend(_units(line, max_tokens))
        return out
    units: list[str] = []
    for sentence in split_sentences(block.replace("\n", " ")):
        if approx_tokens(sentence) <= max_tokens:
            units.append(sentence)
            continue
        units.extend(_split_words(sentence, max(1, int(max_tokens * 3 / 4))))
    return units


def chunk_text(text: str, *, target_tokens: int = 350, overlap: float = 0.15, single: bool = False) -> list[Chunk]:
    """Chunk Markdown/plain text. `single=True` keeps short records whole."""
    text = (text or "").strip()
    if not text:
        return []
    if single and approx_tokens(text) <= target_tokens * 2:
        return [Chunk(0, text, [], approx_tokens(text))]

    max_tokens = int(target_tokens * 1.25)
    overlap_tokens = int(target_tokens * overlap)
    chunks: list[Chunk] = []

    def emit(units: list[str], path: list[str]) -> None:
        body = "\n\n".join(units).strip()
        if body:
            chunks.append(Chunk(len(chunks), body, list(path), approx_tokens(body)))

    pending: list[str] = []  # small sections merged into one chunk
    pending_path: list[str] = []

    for section in _sections(text):
        units: list[str] = []
        for block in section.blocks:
            units.extend(_units(block, max_tokens))
        heading_line = f"{'#' * max(section.level, 1)} {section.path[-1]}" if section.path else ""
        section_tokens = sum(approx_tokens(u) for u in units)

        # Merge small sections with neighbours rather than emitting tiny chunks.
        if section_tokens < target_tokens // 3:
            block = "\n\n".join(([heading_line] if heading_line else []) + units)
            if pending and sum(approx_tokens(u) for u in pending) + approx_tokens(block) > target_tokens:
                emit(pending, pending_path)
                pending = []
            if not pending:
                pending_path = _common_prefix(section.path, section.path)
            else:
                pending_path = _common_prefix(pending_path, section.path)
            pending.append(block)
            continue
        if pending:
            emit(pending, pending_path)
            pending = []

        current: list[str] = [heading_line] if heading_line else []
        size = approx_tokens(heading_line)
        has_body = False
        for unit in units:
            t = approx_tokens(unit)
            if has_body and size + t > target_tokens:
                emit(current, section.path)
                # sentence-level overlap: carry trailing units up to the overlap budget
                carry: list[str] = []
                carried = 0
                for prev in reversed(current):
                    if prev == heading_line or carried + approx_tokens(prev) > overlap_tokens:
                        break
                    carry.insert(0, prev)
                    carried += approx_tokens(prev)
                current, size = carry, carried
            current.append(unit)
            size += t
            has_body = True
        if has_body:
            emit(current, section.path)
    if pending:
        emit(pending, pending_path)
    return chunks


def _common_prefix(a: list[str], b: list[str]) -> list[str]:
    out = []
    for x, y in zip(a, b):
        if x != y:
            break
        out.append(x)
    return out


def context_header(source_type: str, title: str, metadata: dict[str, Any], *, prospect_name: str | None = None, project_name: str | None = None) -> str:
    """`[Doc: Acme proposal | proposal | Acme Corp]` — situates a chunk in its document."""
    parts = [f"{SOURCE_LABELS.get(source_type, source_type.title())}: {title.strip() or 'Untitled'}"]
    facet = metadata.get("kind") or metadata.get("stage")
    if facet:
        parts.append(str(facet).replace("_", " "))
    owner = " / ".join(x for x in (prospect_name, project_name) if x)
    if owner:
        parts.append(owner)
    return "[" + " | ".join(parts) + "]"


def contextualize(header: str, chunk: Chunk) -> str:
    """The text that gets indexed and embedded for a chunk."""
    lines = [header]
    if chunk.heading_path:
        lines.append(" > ".join(chunk.heading_path))
    lines.append(chunk.text)
    return "\n".join(lines)
