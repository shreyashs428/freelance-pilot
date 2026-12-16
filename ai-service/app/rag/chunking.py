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

import re
from dataclasses import dataclass, field
from typing import Any

from .text import approx_tokens, split_sentences

_HEADING = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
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


def _units(block: str, max_tokens: int) -> list[str]:
    """Break a block that is too big into sentence units (and words only as a last resort)."""
    if approx_tokens(block) <= max_tokens:
        return [block]
    if _FENCE.match(block) or block.count("\n") >= 2 and all(_LIST_ITEM.match(line) for line in block.split("\n") if line.strip()):
        lines = [line for line in block.split("\n") if line.strip()]
        if len(lines) > 1:
            out: list[str] = []
            for line in lines:
                out.extend(_units(line, max_tokens))
            return out
    units: list[str] = []
    for sentence in split_sentences(block.replace("\n", " ")):
        if approx_tokens(sentence) <= max_tokens:
            units.append(sentence)
            continue
        words = sentence.split()
        step = max(1, int(max_tokens * 3 / 4))
        units.extend(" ".join(words[i : i + step]) for i in range(0, len(words), step))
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
