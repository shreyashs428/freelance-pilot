from __future__ import annotations

import re

from app.rag.chunking import Chunk, chunk_text, context_header, contextualize
from app.rag.text import approx_tokens, content_terms, normalize_text, split_sentences, stem


def test_stemmer_is_consistent_across_word_forms() -> None:
    assert {stem(w) for w in ("price", "prices", "pricing", "priced")} == {"pric"}
    assert stem("proposals") == stem("proposal") == "proposal"
    assert stem("shipped") == stem("ship") == "ship"
    assert stem("NDAs") == stem("NDA") == "nda"
    assert stem("discuss") == "discuss" and stem("status") == "status"


def test_normalize_text_and_stopwords() -> None:
    assert normalize_text("a\r\n\r\n\r\n\r\nb   c  ") == "a\n\nb c"
    assert content_terms("What did I promise Acme?") == ["promise", "acme"]


def test_sentence_split_keeps_abbreviations() -> None:
    s = split_sentences("We use Figma, e.g. for wireframes. Price is 95 USD. Done!")
    assert s == ["We use Figma, e.g. for wireframes.", "Price is 95 USD.", "Done!"]


def _long_section(n: int, word: str) -> str:
    return " ".join(f"{word.capitalize()} sentence number {i} explains a detail about the {word} work in plain words." for i in range(n))


def test_headings_become_paths_and_chunks_respect_target() -> None:
    md = "# Proposal\n\n## Scope\n\n" + _long_section(40, "scope") + "\n\n## Pricing\n\n### Phase 2\n\n" + _long_section(30, "pricing")
    chunks = chunk_text(md, target_tokens=120)
    assert len(chunks) > 4
    assert all(c.tokens <= 120 * 1.3 for c in chunks)
    assert chunks[0].heading_path == ["Proposal", "Scope"]
    assert chunks[-1].heading_path == ["Proposal", "Pricing", "Phase 2"]
    assert [c.index for c in chunks] == list(range(len(chunks)))
    # no chunk mixes the two sections
    assert not any("Scope sentence" in c.text and "Pricing sentence" in c.text for c in chunks)


def test_chunks_never_cut_mid_sentence_and_overlap_by_sentences() -> None:
    text = _long_section(60, "design")
    chunks = chunk_text(text, target_tokens=100, overlap=0.25)  # ~25 tokens: one ~19-token sentence
    sentence = re.compile(r"^Design sentence number \d+ explains a detail about the design work in plain words\.$")
    for c in chunks:
        for unit in c.text.split("\n\n"):
            assert sentence.match(unit), unit
    for a, b in zip(chunks, chunks[1:]):
        last_a = a.text.split("\n\n")[-1]
        assert b.text.split("\n\n")[0] == last_a  # sentence-level overlap
        overlap_tokens = sum(approx_tokens(u) for u in b.text.split("\n\n") if u in a.text.split("\n\n"))
        assert overlap_tokens <= 100 * 0.25 + 1


def test_small_sections_are_merged_not_emitted_as_tiny_chunks() -> None:
    md = "## Hourly\n\n95 USD per hour.\n\n## Day rate\n\n680 USD per day.\n\n## Rush\n\nPlus 25%."
    chunks = chunk_text(md, target_tokens=200)
    assert len(chunks) == 1 and "## Day rate" in chunks[0].text and "Plus 25%." in chunks[0].text


def test_single_chunk_records_and_empty_text() -> None:
    assert chunk_text("") == []
    text = _long_section(10, "call")
    one = chunk_text(text, target_tokens=120, single=True)  # ~190 tokens <= 2x target
    assert len(one) == 1 and one[0].text == text
    assert len(chunk_text(text, target_tokens=60, single=True)) > 1  # too long even for a single record


def test_code_fences_are_kept_whole() -> None:
    md = "Intro line.\n\n```\nline one\n\nline two\n```\n\nOutro."
    chunks = chunk_text(md, target_tokens=200)
    assert "```\nline one\n\nline two\n```" in chunks[0].text


def test_contextual_header_and_indexed_text() -> None:
    header = context_header("doc", "Proposal: Acme rebrand", {"kind": "proposal"}, prospect_name="Jane Doe (Acme Corp)")
    assert header == "[Doc: Proposal: Acme rebrand | proposal | Jane Doe (Acme Corp)]"
    indexed = contextualize(header, Chunk(0, "Phase 2 costs 2,500 USD.", ["Investment", "Phase 2"]))
    assert indexed.splitlines() == [header, "Investment > Phase 2", "Phase 2 costs 2,500 USD."]
    assert context_header("activity", "Call with Bob", {"kind": "case_study"}) == "[Activity: Call with Bob | case study]"
