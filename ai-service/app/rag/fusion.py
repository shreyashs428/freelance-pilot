"""Rank fusion and diversification primitives (pure functions, easy to unit-test).

- Reciprocal Rank Fusion (Cormack et al., 2009): score(d) = sum_i w_i / (k + rank_i(d)).
  Rank-based, so BM25 scores (unbounded) and cosine similarities (bounded) never need to be
  calibrated against each other. k=60 damps the influence of the very top ranks.
- Maximal Marginal Relevance (Carbonell & Goldstein, 1998): greedily pick the item maximising
  lambda * relevance - (1 - lambda) * max_similarity_to_already_selected, plus a hard cap of
  chunks per entity so one long document cannot take every slot.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Callable, Hashable, Sequence, TypeVar

T = TypeVar("T", bound=Hashable)


def rrf(ranked_lists: Sequence[tuple[Sequence[T], float]], k: int = 60) -> dict[T, float]:
    """Fuse ranked lists of ids. Each entry is (ids best-first, weight)."""
    scores: dict[T, float] = defaultdict(float)
    for ids, weight in ranked_lists:
        for rank, item in enumerate(ids, start=1):
            scores[item] += weight / (k + rank)
    return dict(scores)


def mmr(
    candidates: Sequence[tuple[T, float]],
    similarity: Callable[[T, T], float],
    k: int,
    *,
    lambda_: float = 0.7,
    group_of: Callable[[T], Hashable] | None = None,
    max_per_group: int = 2,
) -> list[T]:
    """Select `k` ids from (id, relevance) pairs, relevance expected in [0, 1]."""
    pool = list(candidates)
    selected: list[T] = []
    per_group: dict[Hashable, int] = defaultdict(int)
    while pool and len(selected) < k:
        best_i, best_score = -1, float("-inf")
        for i, (cid, rel) in enumerate(pool):
            if group_of is not None and per_group[group_of(cid)] >= max_per_group:
                continue
            redundancy = max((similarity(cid, s) for s in selected), default=0.0)
            score = lambda_ * rel - (1 - lambda_) * redundancy
            if score > best_score:
                best_i, best_score = i, score
        if best_i < 0:
            break
        cid, _ = pool.pop(best_i)
        selected.append(cid)
        if group_of is not None:
            per_group[group_of(cid)] += 1
    return selected
