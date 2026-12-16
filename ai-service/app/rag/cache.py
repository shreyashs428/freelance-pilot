"""Retrieval result cache with semantic-ish keys and exact invalidation.

Agents re-ask the same thing a lot: the pre-retrieval of a follow-up turn, the model re-running
`search_knowledge` with the user's words, the playground, a regenerate. Each full retrieval may cost
two LLM calls (expansion + rerank) and an embedding call, so results are cached per user:

- **Key** = the query's sorted *content stems* (case, word order, stopwords and inflection don't
  matter: "What did I quote Acme?" == "acme quotes, what did i") + every option that changes the
  result (filters, k, boosts, expansion/rerank mode, whether an LLM was available, the local day for
  relative dates, the follow-up hint).
- **Near-duplicates**: within the same option bucket, a query whose stem set has Jaccard >= 0.85
  with a cached one (and at least 3 stems) is served from cache too.
- **Invalidation** is exact, not time-based guesswork: the user's index *version* (bumped on every
  write to their chunks) is part of the bucket, so any sync makes old entries unreachable. A TTL
  bounds staleness of live-state signals anyway; an LRU bounds memory.
- Degraded results (stale index, dense retrieval unavailable) are never cached.
"""

from __future__ import annotations

import copy
import hashlib
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any

from .text import content_stems

DEFAULT_TTL = 180.0
DEFAULT_SIZE = 512
NEAR_DUP_JACCARD = 0.85


@dataclass
class _Entry:
    expires: float
    bucket: str
    stems: frozenset[str]
    value: Any


def _h(value: Any) -> str:
    return hashlib.sha1(repr(value).encode("utf-8")).hexdigest()[:16]


class RetrievalCache:
    def __init__(self, *, ttl: float = DEFAULT_TTL, size: int = DEFAULT_SIZE) -> None:
        self.ttl = ttl
        self.size = size
        self._data: OrderedDict[str, _Entry] = OrderedDict()
        self.hits = 0
        self.near_hits = 0
        self.misses = 0

    @staticmethod
    def bucket(user_id: str, version: int, options: dict[str, Any]) -> str:
        norm = {k: (sorted(v) if isinstance(v, (set, frozenset, list, tuple)) else v) for k, v in sorted(options.items())}
        return f"{user_id}:{version}:{_h(norm)}"

    @staticmethod
    def stems(query: str) -> frozenset[str]:
        return frozenset(content_stems(query))

    def _key(self, bucket: str, stems: frozenset[str], query: str) -> str:
        # Queries without content words (e.g. "?") fall back to the raw text.
        return f"{bucket}|{' '.join(sorted(stems)) if stems else query.strip().lower()}"

    def get(self, bucket: str, query: str) -> tuple[Any, str] | None:
        """(deep copy of the cached value, 'hit' | 'near') or None."""
        now = time.monotonic()
        stems = self.stems(query)
        key = self._key(bucket, stems, query)
        entry = self._data.get(key)
        if entry is not None and entry.expires > now:
            self._data.move_to_end(key)
            self.hits += 1
            return copy.deepcopy(entry.value), "hit"
        if entry is not None:
            self._data.pop(key, None)
        if len(stems) >= 3:
            best: tuple[float, str] | None = None
            for k, e in self._data.items():
                if e.bucket != bucket or e.expires <= now or len(e.stems) < 3:
                    continue
                jac = len(stems & e.stems) / len(stems | e.stems)
                if jac >= NEAR_DUP_JACCARD and (best is None or jac > best[0]):
                    best = (jac, k)
            if best is not None:
                self._data.move_to_end(best[1])
                self.near_hits += 1
                return copy.deepcopy(self._data[best[1]].value), "near"
        self.misses += 1
        return None

    def put(self, bucket: str, query: str, value: Any) -> None:
        stems = self.stems(query)
        key = self._key(bucket, stems, query)
        self._data[key] = _Entry(time.monotonic() + self.ttl, bucket, stems, copy.deepcopy(value))
        self._data.move_to_end(key)
        while len(self._data) > self.size:
            self._data.popitem(last=False)

    def clear_user(self, user_id: str) -> None:
        for k in [k for k in self._data if k.startswith(f"{user_id}:")]:
            self._data.pop(k, None)

    def stats(self) -> dict[str, int]:
        return {"entries": len(self._data), "hits": self.hits, "nearHits": self.near_hits, "misses": self.misses}


__all__ = ["RetrievalCache"]
