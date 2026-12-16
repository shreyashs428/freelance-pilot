"""The retrieval pipeline.

    query ─► understand (self-query filters, soft priors, entity links)
          ─► expand (LLM multi-query + HyDE, or rule-based synonyms)      ┐ run concurrently with
          ─► hybrid search per variant: BM25 (FTS5) + dense cosine        ┘ the original query's search
          ─► Reciprocal Rank Fusion (weighted per retriever / variant)
          ─► rerank (heuristic features; LLM listwise grades on top-20)
          ─► abstain gate (min score + relevance evidence)
          ─► MMR diversification + max 2 chunks per entity
          ─► small-to-big context assembly (merge adjacent chunks, add neighbours, token budget)
          ─► RetrievedChunk[] with score breakdown and per-stage timings
"""

from __future__ import annotations

import asyncio
import heapq
import json
import logging
import re
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from .embeddings import EmbedderRegistry, EmbeddingError, IdfTable, QueryEmbeddingCache, dot
from .fusion import mmr, rrf
from .llm import LLMHelper
from .query import QueryAnalysis, analyze_query, synonym_expansion
from .rerank import Candidate, heuristic_rerank, llm_rerank
from .store import ChunkRow, Filters, RagStore
from .text import approx_tokens, content_stems, content_terms, snippet

log = logging.getLogger("ai.rag.retriever")

FIRST_STAGE_LIMIT = 40
RERANK_POOL = 30
LLM_RERANK_TOP = 20
MAX_PER_ENTITY = 2
#: Results scoring below this fraction of the best result are dropped (keeps the context focused).
TAIL_RATIO = 0.6

#: RRF weights per (variant kind, retriever).
WEIGHTS = {
    ("original", "bm25"): 1.0,
    ("original", "dense"): 1.0,
    ("rewrite", "bm25"): 0.6,
    ("rewrite", "dense"): 0.6,
    ("hyde", "dense"): 0.8,
    ("synonyms", "bm25"): 0.5,
}


@dataclass
class RetrievalConfig:
    top_k: int = 6
    expansion: bool = True
    rerank: str = "auto"  # auto | llm | heuristic | off
    min_score: float = 0.3
    half_life_days: float = 90.0
    context_tokens: int = 2400
    use_bm25: bool = True
    use_dense: bool = True


@dataclass
class Variant:
    kind: str  # original | rewrite | hyde | synonyms
    text: str
    terms: list[str] = field(default_factory=list)


@dataclass
class RetrievalResult:
    query: str
    rewritten: list[str]
    results: list[dict[str, Any]]
    timings: dict[str, float]
    no_match: bool = False
    analysis: dict[str, Any] = field(default_factory=dict)
    degraded: list[str] = field(default_factory=list)
    reranker: str = "heuristic"
    hyde: str | None = None
    #: "hit" / "near" when served from the retrieval cache.
    cache: str | None = None

    def to_api(self) -> dict[str, Any]:
        return {"query": self.query, "rewrittenQueries": self.rewritten, "results": self.results, "timingsMs": self.timings,
                "noMatch": self.no_match, "analysis": self.analysis, "reranker": self.reranker,
                **({"hyde": self.hyde} if self.hyde else {}), **({"degraded": self.degraded} if self.degraded else {}),
                **({"cache": self.cache} if self.cache else {})}


def expansion_prompt(query: str, history_hint: str | None) -> str:
    prev = f"\nPrevious user message (for resolving references): {history_hint}" if history_hint else ""
    return (
        "Rewrite a search query over a freelancer's own knowledge base (proposals, contracts, rate cards, case studies, meeting notes, "
        "email templates, CRM notes and activity logs) to improve recall." + prev + f"\n\nQUERY: {query}\n\n"
        "Return JSON: {\"rewrites\": [\"2-3 standalone rephrasings using different wording / likely document vocabulary\"], "
        "\"hypothetical\": \"a 2-3 sentence passage that would plausibly appear in their notes or documents and answer the query "
        "(invent plausible specifics; it is only used for retrieval)\"}"
    )


class Retriever:
    def __init__(self, store: RagStore, embedders: EmbedderRegistry, cache: QueryEmbeddingCache, config: RetrievalConfig) -> None:
        self.store = store
        self.embedders = embedders
        self.cache = cache
        self.config = config

    # ------------------------------------------------------------------ helpers
    async def _query_vectors(self, user_id: str, embedder: Any, idf: IdfTable | None, items: list[tuple[str, bool]]) -> list[Any]:
        """Embed (text, as_document) pairs with the LRU cache. HyDE passages embed as documents."""
        out: list[Any] = [None] * len(items)
        todo_q: list[int] = []
        todo_d: list[int] = []
        rev = str(idf.rev) if idf is not None else "-"
        scope = user_id if embedder.is_local else "*"
        keys = [(embedder.id, rev, scope, "d" if as_doc else "q", text) for text, as_doc in items]
        for i, key in enumerate(keys):
            hit = self.cache.get(key)
            if hit is not None:
                out[i] = hit
            elif items[i][1]:
                todo_d.append(i)
            else:
                todo_q.append(i)
        if todo_q:
            vecs = await asyncio.gather(*(embedder.embed_query(items[i][0], idf=idf) for i in todo_q))
            for i, v in zip(todo_q, vecs):
                out[i] = v
                self.cache.put(keys[i], v)
        if todo_d:
            vecs = await embedder.embed_documents([items[i][0] for i in todo_d], idf=idf)
            for i, v in zip(todo_d, vecs):
                out[i] = v
                self.cache.put(keys[i], v)
        return out

    def _dense(self, user_id: str, embedder_id: str, qvecs: list[Any], allowed: set[int] | None, limit: int) -> list[list[tuple[int, float]]]:
        vectors = self.store.vectors(user_id, embedder_id)
        items = [(cid, v) for cid, v in vectors.items() if allowed is None or cid in allowed]
        results = []
        for q in qvecs:
            if q is None or not any(q):
                # A zero vector (the local embedder found no features: "???") ranks every chunk at 0.0;
                # that ranking is noise and must not feed the fusion.
                results.append([])
                continue
            results.append(heapq.nlargest(limit, ((cid, dot(q, v)) for cid, v in items), key=lambda x: x[1]))
        return results

    async def _expand(self, analysis: QueryAnalysis, llm: LLMHelper | None, history_hint: str | None, enabled: bool) -> tuple[list[Variant], str | None, str]:
        """Returns (variants, hyde, mode)."""
        if enabled and llm is not None and llm.available and not analysis.keywordish and len(analysis.terms) >= 2:
            data = await llm.json(expansion_prompt(analysis.original, history_hint), timeout=8.0)
            if isinstance(data, dict):
                rewrites = [str(r).strip() for r in (data.get("rewrites") or []) if isinstance(r, str) and str(r).strip()]
                rewrites = [r for r in dict.fromkeys(rewrites) if r.lower() != analysis.original.lower()][:3]
                hyde = data.get("hypothetical")
                hyde = str(hyde).strip()[:1200] if isinstance(hyde, str) and hyde.strip() else None
                variants = [Variant("rewrite", r, content_terms(r)) for r in rewrites]
                if hyde:
                    variants.append(Variant("hyde", hyde, []))
                if variants:
                    return variants, hyde, "llm"
        extra = synonym_expansion(analysis.terms)
        if extra:
            return [Variant("synonyms", " ".join(analysis.terms + extra), analysis.terms + extra)], None, "rules"
        return [], None, "none"

    async def _search_variants(self, user_id: str, variants: list[Variant], filters: Filters, embedder: Any, idf: IdfTable | None,
                               timings: dict[str, float], degraded: list[str]) -> list[tuple[list[int], float, str, str, dict[int, float]]]:
        """Run BM25 and dense for each variant. Returns (ids, weight, kind, retriever, raw scores) lists."""
        lists: list[tuple[list[int], float, str, str, dict[int, float]]] = []
        cfg = self.config
        t0 = time.perf_counter()
        if cfg.use_bm25:
            for v in variants:
                if v.kind == "hyde" or not v.terms:
                    continue
                hits = await asyncio.to_thread(self.store.bm25, user_id, v.terms, filters, FIRST_STAGE_LIMIT)
                lists.append(([cid for cid, _ in hits], WEIGHTS.get((v.kind, "bm25"), 0.5), v.kind, "bm25", dict(hits)))
        timings["lexical"] = timings.get("lexical", 0.0) + (time.perf_counter() - t0) * 1000

        dense_variants = [v for v in variants if v.kind != "synonyms"]
        if cfg.use_dense and embedder is not None and dense_variants:
            t1 = time.perf_counter()
            try:
                qvecs = await self._query_vectors(user_id, embedder, idf, [(v.text, v.kind == "hyde") for v in dense_variants])
            except EmbeddingError as exc:
                log.warning("query embedding failed, falling back to lexical only: %s", exc)
                if "dense_unavailable" not in degraded:
                    degraded.append("dense_unavailable")
                qvecs = []
            timings["embed"] = timings.get("embed", 0.0) + (time.perf_counter() - t1) * 1000
            if qvecs:
                t2 = time.perf_counter()
                allowed = await asyncio.to_thread(self.store.filtered_ids, user_id, filters)
                ranked = await asyncio.to_thread(self._dense, user_id, embedder.id, qvecs, allowed, FIRST_STAGE_LIMIT)
                for v, hits in zip(dense_variants, ranked):
                    lists.append(([cid for cid, _ in hits], WEIGHTS.get((v.kind, "dense"), 0.5), v.kind, "dense", dict(hits)))
                timings["dense"] = timings.get("dense", 0.0) + (time.perf_counter() - t2) * 1000
        return lists

    # ------------------------------------------------------------------ main entry
    async def retrieve(
        self,
        user_id: str,
        query: str,
        *,
        now: datetime,
        tz: ZoneInfo,
        k: int | None = None,
        source_types: list[str] | None = None,
        prospect_id: str | None = None,
        project_id: str | None = None,
        boost_entities: set[str] | None = None,
        llm: LLMHelper | None = None,
        history_hint: str | None = None,
        expansion: bool | None = None,
        rerank: str | None = None,
        context_tokens: int | None = None,
    ) -> RetrievalResult:
        cfg = self.config
        k = max(1, min(int(k or cfg.top_k), 20))
        rerank_mode = (rerank or cfg.rerank).lower()
        expand = cfg.expansion if expansion is None else expansion
        timings: dict[str, float] = {}
        degraded: list[str] = []
        started = time.perf_counter()

        t = time.perf_counter()
        analysis = analyze_query(query, now=now, tz=tz, source_types=source_types, prospect_id=prospect_id, project_id=project_id)
        boost = set(boost_entities or ())
        boost |= await asyncio.to_thread(self._link_entities, user_id, analysis)
        timings["understand"] = (time.perf_counter() - t) * 1000

        state = self.store.get_index(user_id)
        embedder = self.embedders.get(state.embedder) if state and state.embedder else None
        if state and state.embedder and embedder is None:
            degraded.append("embedder_not_configured")
        idf = IdfTable(state.idf, state.idf_docs, state.idf_rev) if (state and embedder is not None and embedder.is_local and state.idf is not None) else None

        original = Variant("original", analysis.text, analysis.terms)

        async def expand_task() -> tuple[list[Variant], str | None, str]:
            t_exp = time.perf_counter()
            try:
                return await self._expand(analysis, llm, history_hint, expand)
            finally:
                timings["expand"] = (time.perf_counter() - t_exp) * 1000

        # The original query is searched while the (slower) LLM expansion runs.
        (variants, hyde, exp_mode), base_lists = await asyncio.gather(
            expand_task(), self._search_variants(user_id, [original], analysis.filters, embedder, idf, timings, degraded))
        extra_lists = await self._search_variants(user_id, variants, analysis.filters, embedder, idf, timings, degraded) if variants else []
        lists = base_lists + extra_lists

        if not any(ids for ids, *_ in lists) and (analysis.filters.date_from or analysis.filters.date_to):
            # Filter relaxation: the date range emptied the result set; search again without it.
            relaxed = analysis.filters.without_dates()
            lists = await self._search_variants(user_id, [original, *variants], relaxed, embedder, idf, timings, degraded)
            degraded.append("date_filter_relaxed")

        t = time.perf_counter()
        fused = rrf([(ids, w) for ids, w, *_ in lists])
        best_bm25: dict[int, float] = {}
        best_dense: dict[int, float] = {}
        for ids, _w, _kind, retr, raw in lists:
            target = best_bm25 if retr == "bm25" else best_dense
            for cid, s in raw.items():
                if s > target.get(cid, float("-inf")):
                    target[cid] = s
        pool_ids = [cid for cid, _ in sorted(fused.items(), key=lambda kv: -kv[1])[:RERANK_POOL]]
        rows = await asyncio.to_thread(self.store.get_chunks, user_id, pool_ids)
        candidates = [Candidate(rows[cid], rrf=fused[cid], bm25=best_bm25.get(cid), dense=best_dense.get(cid)) for cid in pool_ids if cid in rows]
        timings["fuse"] = (time.perf_counter() - t) * 1000

        t = time.perf_counter()
        reranker = "none"
        if rerank_mode != "off":
            heuristic_rerank(candidates, analysis, now=now, half_life_days=cfg.half_life_days, boost_entities=boost,
                             dense_floor=embedder.relevance_floor if embedder is not None else 1.0)
            reranker = "heuristic"
            if rerank_mode in ("auto", "llm") and llm is not None and llm.available and candidates:
                top = sorted(candidates, key=lambda c: -c.heuristic)[:LLM_RERANK_TOP]
                if await llm_rerank(llm, analysis.original, top):
                    reranker = "llm"
                    graded = {id(c) for c in top}
                    for c in candidates:
                        if id(c) not in graded:
                            c.final *= 0.5  # outside the LLM-graded window
                else:
                    degraded.append("llm_rerank_failed")
        else:
            max_rrf = max((c.rrf for c in candidates), default=1.0) or 1.0
            for c in candidates:
                c.final = c.rrf / max_rrf
        timings["rerank"] = (time.perf_counter() - t) * 1000

        t = time.perf_counter()
        kept = sorted((c for c in candidates if c.relevant), key=lambda c: -c.final)
        if rerank_mode != "off" and kept:
            # Abstain gate: the best candidate needs strong evidence and a minimum score, otherwise
            # "no good match" (the agent then says the knowledge base doesn't cover it).
            if not kept[0].strong or kept[0].final < cfg.min_score:
                kept = []
            else:
                cut = max(cfg.min_score, TAIL_RATIO * kept[0].final)
                kept = [c for c in kept if c.final >= cut]
        selected = self._diversify(user_id, kept, embedder, k)
        timings["select"] = (time.perf_counter() - t) * 1000

        t = time.perf_counter()
        results = await asyncio.to_thread(self._assemble, user_id, selected, context_tokens or cfg.context_tokens)
        timings["assemble"] = (time.perf_counter() - t) * 1000
        timings["total"] = (time.perf_counter() - started) * 1000
        timings = {key: round(v, 2) for key, v in timings.items()}

        rewritten = [v.text for v in variants if v.kind in ("rewrite", "synonyms")]
        analysis_info = analysis.describe()
        analysis_info["expansion"] = exp_mode
        if boost:
            analysis_info["linkedEntities"] = sorted(boost)
        log.info("rag retrieve user=%s q=%r candidates=%s results=%s reranker=%s %.0fms", user_id[:8], query[:60], len(candidates), len(results),
                 reranker, timings["total"])
        return RetrievalResult(analysis.original, rewritten, results, timings, not results, analysis_info, degraded, reranker, hyde)

    # ------------------------------------------------------------------ stages
    def _link_entities(self, user_id: str, analysis: QueryAnalysis) -> set[str]:
        """Entity linking: prospects/projects whose name appears in the query get a soft boost."""
        q = " " + " ".join(content_terms(analysis.original)) + " "
        linked: set[str] = set()
        for source in ("prospect", "project"):
            for entity_id, title in self.store.item_titles(user_id, source).items():
                # "Jane Doe (Acme Corp)" -> try "jane doe" and "acme corp"
                for part in re.split(r"[()]", title):
                    name_terms = content_terms(part)
                    if not name_terms:
                        continue
                    # the full name, or its distinctive first token (a first name / company name)
                    full = " " + " ".join(name_terms) + " "
                    if full in q or (len(name_terms[0]) >= 3 and f" {name_terms[0]} " in q):
                        linked.add(entity_id)
                        break
        return linked

    def _diversify(self, user_id: str, kept: list[Candidate], embedder: Any, k: int) -> list[Candidate]:
        if not kept:
            return []
        vectors = self.store.vectors(user_id, embedder.id) if embedder is not None else {}
        by_id = {c.chunk.id: c for c in kept}
        stems = {c.chunk.id: set(content_stems(c.chunk.text)) for c in kept}
        top = kept[0].final or 1.0

        def sim(a: int, b: int) -> float:
            va, vb = vectors.get(a), vectors.get(b)
            if va is not None and vb is not None:
                return max(0.0, dot(va, vb))
            sa, sb = stems[a], stems[b]
            return len(sa & sb) / (len(sa | sb) or 1)

        chosen = mmr([(c.chunk.id, c.final / top) for c in kept], sim, k, lambda_=0.7,
                     group_of=lambda cid: by_id[cid].chunk.corpus_id, max_per_group=MAX_PER_ENTITY)
        return [by_id[cid] for cid in chosen]

    def _assemble(self, user_id: str, selected: list[Candidate], budget: int) -> list[dict[str, Any]]:
        """Small-to-big: merge adjacent selected chunks of the same item and add neighbours within budget."""
        blocks: list[dict[str, Any]] = []
        for c in selected:
            ch = c.chunk
            host = next((b for b in blocks if b["corpus"] == ch.corpus_id and b["lo"] - 2 <= ch.chunk_index <= b["hi"] + 2), None)
            if host is not None:
                host["lo"], host["hi"] = min(host["lo"], ch.chunk_index), max(host["hi"], ch.chunk_index)
                host["merged"].append(ch.id)
                continue
            blocks.append({"cand": c, "corpus": ch.corpus_id, "lo": ch.chunk_index, "hi": ch.chunk_index, "merged": []})

        used = 0
        results: list[dict[str, Any]] = []
        for b in blocks:
            c: Candidate = b["cand"]
            ch = c.chunk
            want = list(range(max(0, b["lo"] - 1), b["hi"] + 2))
            rows = self.store.neighbors(user_id, b["corpus"], want)
            core = [rows[i] for i in range(b["lo"], b["hi"] + 1) if i in rows] or [ch]
            core_text = _join_chunks([r.text for r in core])
            cost = approx_tokens(core_text)
            if results and used + cost > budget:
                break
            parts = list(core)
            for idx in (b["lo"] - 1, b["hi"] + 1):  # small-to-big neighbours if they fit
                if idx in rows:
                    extra = approx_tokens(rows[idx].text)
                    if used + cost + extra <= budget:
                        parts.append(rows[idx])
                        cost += extra
            parts.sort(key=lambda r: r.chunk_index)
            expanded = _join_chunks([r.text for r in parts])
            used += cost
            results.append(_to_chunk_dict(c, expanded, b["merged"]))
        return results


def _join_chunks(texts: list[str]) -> str:
    """Concatenate consecutive chunks, removing the sentence overlap between them."""
    out_units: list[str] = []
    for text in texts:
        units = text.split("\n\n")
        overlap = 0
        for m in range(min(len(units), len(out_units)), 0, -1):
            if out_units[-m:] == units[:m]:
                overlap = m
                break
        out_units.extend(units[overlap:])
    return "\n\n".join(out_units)


def _to_chunk_dict(c: Candidate, expanded: str, merged: list[int]) -> dict[str, Any]:
    ch: ChunkRow = c.chunk
    md = {k: v for k, v in (ch.item_metadata or {}).items() if v not in (None, "", [])}
    md.update({k: v for k, v in {"heading": ch.heading, "chunkIndex": ch.chunk_index, "date": ch.ts, "prospectId": ch.prospect_id,
                                 "projectId": ch.project_id, "kind": ch.kind, "stage": ch.stage}.items() if v not in (None, "")})
    scores: dict[str, float] = {"rrf": round(c.rrf, 5), "heuristic": round(c.heuristic, 4)}
    if c.bm25 is not None:
        scores["bm25"] = round(c.bm25, 4)
    if c.dense is not None:
        scores["dense"] = round(c.dense, 4)
    if c.rerank is not None:
        scores["rerank"] = round(c.rerank, 4)
    out = {
        "chunkId": str(ch.id), "corpusId": ch.corpus_id, "sourceType": ch.source_type, "entityId": ch.entity_id, "title": ch.title,
        "text": ch.text, "score": round(c.final, 4), "scores": scores, "metadata": md, "expandedText": expanded,
        "snippet": snippet(ch.text),
    }
    if merged:
        out["mergedChunkIds"] = [str(m) for m in merged]
    return out


def dumps(result: RetrievalResult) -> str:
    return json.dumps(result.to_api(), ensure_ascii=False, default=str)
