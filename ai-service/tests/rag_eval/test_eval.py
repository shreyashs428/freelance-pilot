"""Offline retrieval evaluation: the full pipeline must beat each single retriever (local embedder, no network)."""

from __future__ import annotations

import pytest

from app.rag.eval import evaluate, format_table, score_ranking


def test_metric_definitions() -> None:
    recall, mrr, ndcg = score_ranking(["a", "x", "b"], {"a": 2, "b": 1, "c": 1}, k=5)
    assert recall == pytest.approx(2 / 3)
    assert mrr == 1.0
    assert 0 < ndcg < 1
    assert score_ranking(["x", "a"], {"a": 1}, k=5)[1] == 0.5
    assert score_ranking([], {"a": 1}, k=5) == (0.0, 0.0, 0.0)


async def test_hybrid_plus_rerank_beats_each_single_retriever() -> None:
    results = await evaluate(k=5)
    table = format_table(results, 5)
    bm25, dense = results["bm25 only"], results["dense only (local)"]
    hybrid = results["hybrid (RRF)"]
    full = results["hybrid + expansion + rerank"]
    for single in (bm25, dense):
        assert full.recall >= single.recall, table
        assert full.mrr >= single.mrr, table
    assert hybrid.recall >= max(bm25.recall, dense.recall) - 1e-9, table
    assert full.ndcg >= hybrid.ndcg, table
    assert full.recall >= 0.9 and full.mrr >= 0.9, table
    assert full.abstain == 1.0, table  # every out-of-domain query returns nothing
