"""Retrieval-augmented generation for the FreelancePilot copilot.

Pipeline (each module is one stage):

    sync.py        incremental, tenant-isolated ingestion (watermark + sha256 content hashes + tombstones)
    chunking.py    structure-aware recursive chunker with contextual chunk headers
    embeddings.py  Gemini / Voyage / local feature-hashing embedders, LRU query cache, circuit breaker
    store.py       SQLite (WAL) items/chunks/vectors + FTS5 BM25, schema migrations
    query.py       query understanding: self-querying metadata filters, dates, synonyms, follow-ups
    fusion.py      Reciprocal Rank Fusion and Maximal Marginal Relevance
    rerank.py      heuristic and LLM listwise rerankers
    retriever.py   hybrid retrieval orchestration, abstention, small-to-big context assembly
    router.py      adaptive retrieval routing for the agent
    citations.py   stable [n] refs across searches and a streaming citation post-check
    agentic.py     glue between retrieval and the agent / feature prompts
    service.py     per-process facade (index, sync scheduling, stats)
    eval.py        offline evaluation (Recall@k, MRR, nDCG@k); run `python -m app.rag.eval`
"""
