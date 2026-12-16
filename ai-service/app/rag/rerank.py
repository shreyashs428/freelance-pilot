"""Second-stage rerankers.

1. Heuristic reranker (always available, ~0 ms): a linear blend of interpretable features —
   fused-rank prior, IDF-weighted query-term coverage, phrase (bigram) match, title/heading
   match, source-type & intent prior, entity link boost and exponential recency decay.
2. LLM listwise reranker: one JSON call grades the top ~20 candidates 0-3 against the query
   (listwise = the model sees all candidates at once, so grades are comparable), blended with
   the heuristic score. Grades of 0 also feed the "no good match" (abstain) decision.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from .llm import LLMHelper
from .query import QueryAnalysis
from .store import ChunkRow
from .text import content_stems, snippet

SOURCE_PRIOR = {"doc": 1.0, "activity": 0.9, "prospect": 0.85, "project": 0.8, "task": 0.75}


@dataclass
class Candidate:
    chunk: ChunkRow
    rrf: float = 0.0
    bm25: float | None = None
    dense: float | None = None
    rerank: float | None = None  # LLM grade normalised to [0, 1]
    heuristic: float = 0.0
    final: float = 0.0
    relevant: bool = True  # weak evidence: may be shown
    strong: bool = True  # strong evidence: may be the top answer (abstain gate)
    features: dict[str, float] = field(default_factory=dict)


def _bigrams(stems: list[str]) -> set[tuple[str, str]]:
    return set(zip(stems, stems[1:]))


def _age_days(ts: str | None, now: datetime) -> float | None:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return max(0.0, (now - dt).total_seconds() / 86400)


def heuristic_rerank(
    candidates: list[Candidate],
    analysis: QueryAnalysis,
    *,
    now: datetime,
    half_life_days: float = 90.0,
    boost_entities: set[str] | None = None,
    dense_floor: float = 0.16,
) -> None:
    """Score candidates in place (`heuristic`, `final`, `relevant`, `features`)."""
    if not candidates:
        return
    q = list(dict.fromkeys(analysis.stems))
    q_bigrams = _bigrams(analysis.stems)
    texts = {id(c): content_stems(c.chunk.context_text) for c in candidates}
    sets = {k: set(v) for k, v in texts.items()}
    n = len(candidates)
    df = {t: sum(1 for s in sets.values() if t in s) for t in q}
    # Pool-level IDF: rare-in-pool terms are discriminative. A term no candidate contains is usually
    # a vocabulary mismatch ("request" vs "asked"), so it gets the minimum weight, not the maximum.
    weight = {t: (1.0 + math.log((n + 1) / (df[t] + 1))) if df[t] else 1.0 for t in q}
    syn = analysis.synonyms
    total_w = sum(weight.values()) or 1.0
    max_rrf = max(c.rrf for c in candidates) or 1.0
    boost_entities = boost_entities or set()
    w_recency = 0.16 if analysis.recency_intent else 0.06
    w_rrf = 0.28 - (w_recency - 0.06)

    for c in candidates:
        ch = c.chunk
        s = sets[id(c)]
        # synonym-aware coverage: a term matched only through a synonym counts 70%
        match = {t: (1.0 if t in s else 0.7 if syn.get(t, set()) & s else 0.0) for t in q}
        # A query without content words ("???", "what is it?") explains nothing: no lexical evidence at all.
        coverage = sum(weight[t] * m for t, m in match.items()) / total_w if q else 0.0
        matched_frac = (sum(1 for m in match.values() if m) / len(q)) if q else 0.0
        phrase = (len(q_bigrams & _bigrams(texts[id(c)])) / len(q_bigrams)) if q_bigrams else coverage
        title_stems = set(content_stems(f"{ch.title} {ch.heading or ''}"))
        title = (sum(1 for t in q if t in title_stems) / len(q)) if q else 0.0
        age = _age_days(ch.ts, now)
        recency = 0.5 if age is None else 0.5 ** (age / max(half_life_days, 1.0))
        prior = SOURCE_PRIOR.get(ch.source_type, 0.8)
        soft_any = analysis.soft_kinds or analysis.soft_source_types or analysis.soft_stages
        if soft_any:
            bonus = 0.0
            if ch.source_type in analysis.soft_source_types:
                bonus += 0.15
            if ch.kind and ch.kind in analysis.soft_kinds:
                bonus += 0.3
            if ch.stage and ch.stage in analysis.soft_stages:
                bonus += 0.3
            prior = min(1.0, prior * (1.0 if bonus else 0.75) + bonus)
        entity = 1.0 if (ch.prospect_id in boost_entities or (ch.source_type in ("prospect", "project") and ch.entity_id in boost_entities)
                         or (ch.project_id and ch.project_id in boost_entities)) else 0.0
        rrf_norm = c.rrf / max_rrf
        score = (w_rrf * rrf_norm + 0.30 * coverage + 0.10 * phrase + 0.08 * title + 0.10 * prior + w_recency * recency + 0.08 * entity)
        c.heuristic = round(score, 6)
        c.final = c.heuristic
        dense = c.dense or 0.0
        # Without content words only the embedding can vouch for a passage (it used to make every candidate
        # "relevant" and "strong", so "???" returned the top six records of the index as matches).
        c.relevant = coverage >= 0.2 or dense >= dense_floor
        # strong = most of the query is explained (weighted AND unweighted), or a confident dense match
        c.strong = (coverage >= 0.45 and matched_frac >= 0.5) or dense >= dense_floor * 1.5
        c.features = {"coverage": round(coverage, 3), "matched": round(matched_frac, 3), "phrase": round(phrase, 3), "title": round(title, 3), "recency": round(recency, 3),
                      "prior": round(prior, 3), "entity": entity, "rrf": round(rrf_norm, 3)}


def rerank_prompt(query: str, candidates: list[Candidate]) -> str:
    items = []
    for i, c in enumerate(candidates, start=1):
        ch = c.chunk
        items.append({"id": i, "source": f"{ch.source_type}{'/' + ch.kind if ch.kind else ''}", "title": ch.title,
                      "date": (ch.ts or "")[:10] or None, "text": snippet(ch.text, 700)})
    return (
        "Grade how well each passage helps answer the query for this freelancer.\n"
        "3 = directly answers it; 2 = clearly relevant, partial answer; 1 = same topic but does not answer; 0 = irrelevant.\n\n"
        f"QUERY: {query}\n\nPASSAGES:\n{json.dumps(items, ensure_ascii=False)}\n\n"
        'Return JSON: {"grades": [{"id": 1, "relevance": 0}]} with one entry per passage id.'
    )


async def llm_rerank(llm: LLMHelper, query: str, candidates: list[Candidate], *, timeout: float = 10.0) -> bool:
    """Grade candidates with one listwise LLM call and blend. Returns False if the call failed."""
    if not candidates or not llm.available:
        return False
    data = await llm.json(rerank_prompt(query, candidates), timeout=timeout)
    grades: dict[int, float] = {}
    if isinstance(data, dict):
        for g in data.get("grades") or data.get("ranking") or []:
            if not isinstance(g, dict):
                continue
            try:
                gid, rel = int(g.get("id")), float(g.get("relevance"))
            except (TypeError, ValueError):
                continue
            if 1 <= gid <= len(candidates):
                grades[gid] = max(0.0, min(3.0, rel))
    if not grades:
        return False
    for i, c in enumerate(candidates, start=1):
        if i in grades:
            c.rerank = grades[i] / 3.0
            c.final = round(0.6 * c.rerank + 0.4 * c.heuristic, 6)
            c.relevant = grades[i] >= 1.0
            c.strong = grades[i] >= 2.0
    return True


def as_dict(c: Candidate) -> dict[str, Any]:
    return {"final": c.final, "heuristic": c.heuristic, "rerank": c.rerank, **c.features}
