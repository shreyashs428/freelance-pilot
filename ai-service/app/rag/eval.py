"""Offline retrieval evaluation: Recall@k, MRR and nDCG@k on a labelled synthetic corpus.

    python -m app.rag.eval                # table for every pipeline configuration
    python -m app.rag.eval --k 5 --json   # machine-readable

Runs fully offline with the deterministic local embedder (no keys, no network), so the numbers
are reproducible and can gate CI. Relevance labels are graded (2 = answers the query,
1 = useful context) and measured at the corpus-item level (several chunks of one document
count once, at the rank of its best chunk).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from .embeddings import EmbedderRegistry, QueryEmbeddingCache
from .retriever import RetrievalConfig, Retriever
from .store import RagStore
from .sync import SyncManager

DEFAULT_DIR = Path(__file__).resolve().parents[2] / "tests" / "rag_eval"


class _CorpusBackend:
    """Stands in for BackendClient: serves the corpus file to the sync manager."""

    def __init__(self, corpus: dict[str, Any]) -> None:
        self.corpus = corpus

    async def get(self, path: str, **params: Any) -> Any:
        assert path == "/knowledge/corpus"
        return self.corpus


@dataclass
class Metrics:
    recall: float
    mrr: float
    ndcg: float
    abstain: float | None = None


CONFIGS: dict[str, RetrievalConfig] = {
    "bm25 only": RetrievalConfig(use_dense=False, expansion=False, rerank="off"),
    "dense only (local)": RetrievalConfig(use_bm25=False, expansion=False, rerank="off"),
    "hybrid (RRF)": RetrievalConfig(expansion=False, rerank="off"),
    "hybrid + expansion": RetrievalConfig(expansion=True, rerank="off"),
    "hybrid + expansion + rerank": RetrievalConfig(expansion=True, rerank="heuristic"),
}


def _dcg(gains: list[float]) -> float:
    return sum((2**g - 1) / math.log2(i + 2) for i, g in enumerate(gains))


def score_ranking(ranked_items: list[str], relevant: dict[str, int], k: int) -> tuple[float, float, float]:
    top = ranked_items[:k]
    recall = sum(1 for r in relevant if r in top) / len(relevant)
    mrr = next((1.0 / (i + 1) for i, item in enumerate(ranked_items) if item in relevant), 0.0)
    ideal = _dcg(sorted(relevant.values(), reverse=True)[:k])
    ndcg = _dcg([relevant.get(item, 0) for item in top]) / ideal if ideal else 0.0
    return recall, mrr, ndcg


async def build_index(corpus: dict[str, Any], path: str = ":memory:") -> tuple[RagStore, EmbedderRegistry, str]:
    store = RagStore(path)
    embedders = EmbedderRegistry("local")
    await SyncManager(store, embedders).sync(_CorpusBackend(corpus), corpus["userId"], force=True)  # type: ignore[arg-type]
    return store, embedders, corpus["userId"]


async def evaluate(directory: Path = DEFAULT_DIR, k: int = 5, configs: dict[str, RetrievalConfig] | None = None) -> dict[str, Metrics]:
    corpus = json.loads((directory / "corpus.json").read_text("utf-8"))
    spec = json.loads((directory / "queries.json").read_text("utf-8"))
    now = datetime.fromisoformat(spec["now"].replace("Z", "+00:00"))
    tz = ZoneInfo(spec.get("timezone", "UTC"))
    store, embedders, user_id = await build_index(corpus)
    out: dict[str, Metrics] = {}
    try:
        for name, cfg in (configs or CONFIGS).items():
            cfg.top_k = max(cfg.top_k, k)
            retriever = Retriever(store, embedders, QueryEmbeddingCache(), cfg)
            totals = [0.0, 0.0, 0.0]
            for q in spec["queries"]:
                res = await retriever.retrieve(user_id, q["q"], now=now, tz=tz, k=max(k, 10) if cfg.rerank == "off" else k)
                ranked = list(dict.fromkeys(r["corpusId"] for r in res.results))
                for i, v in enumerate(score_ranking(ranked, q["relevant"], k)):
                    totals[i] += v
            n = len(spec["queries"])
            abstain = None
            if cfg.rerank != "off" and spec.get("negatives"):
                hits = 0
                for neg in spec["negatives"]:
                    res = await retriever.retrieve(user_id, neg, now=now, tz=tz, k=k)
                    hits += int(res.no_match)
                abstain = hits / len(spec["negatives"])
            out[name] = Metrics(totals[0] / n, totals[1] / n, totals[2] / n, abstain)
    finally:
        store.close()
    return out


def format_table(results: dict[str, Metrics], k: int) -> str:
    header = f"| Pipeline | Recall@{k} | MRR | nDCG@{k} | Abstain on out-of-domain |"
    lines = [header, "|---|---:|---:|---:|---:|"]
    for name, m in results.items():
        abstain = "–" if m.abstain is None else f"{m.abstain:.0%}"
        lines.append(f"| {name} | {m.recall:.3f} | {m.mrr:.3f} | {m.ndcg:.3f} | {abstain} |")
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate the FreelancePilot retrieval pipeline offline.")
    parser.add_argument("--k", type=int, default=5)
    parser.add_argument("--dir", default=os.environ.get("RAG_EVAL_DIR", str(DEFAULT_DIR)))
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    results = asyncio.run(evaluate(Path(args.dir), args.k))
    if args.json:
        print(json.dumps({k: m.__dict__ for k, m in results.items()}, indent=2))
    else:
        spec = json.loads((Path(args.dir) / "queries.json").read_text("utf-8"))
        corpus = json.loads((Path(args.dir) / "corpus.json").read_text("utf-8"))
        print(f"Corpus: {len(corpus['items'])} items · {len(spec['queries'])} labelled queries · {len(spec.get('negatives', []))} out-of-domain")
        print(format_table(results, args.k))


if __name__ == "__main__":
    main()
