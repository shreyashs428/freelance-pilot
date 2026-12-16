"""Text utilities shared by the RAG pipeline: normalisation, tokenisation, stemming, sentences.

Pure standard library and deterministic, so chunking, hashing, lexical scoring and the local
embedder all agree on what a "term" is.
"""

from __future__ import annotations

import math
import re
import unicodedata

_WS = re.compile(r"[ \t\f\v]+")
_MANY_NL = re.compile(r"\n{3,}")
#: Letters and digits of any script (not only a-z: Cyrillic, Greek, CJK… were dropped entirely and could not be
#: searched); an apostrophe inside a word is kept ("o'brien", "client's").
_TOKEN = re.compile(r"[^\W_]+(?:['’][^\W_]+)?")
#: Scripts written without spaces: every character costs about one model token.
_DENSE_SCRIPT = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\u0e00-\u0e7f]")
_WORD = re.compile(r"\S+")

STOPWORDS = frozenset(
    """a about above after again against all am an and any are aren't as at be because been before being below between both
    but by can could did didn't do does doesn't doing don't down during each few for from further had has have having he her
    here hers herself him himself his how i i'm i've if in into is isn't it it's its itself just let's me more most my myself
    no nor not of off on once only or other ought our ours ourselves out over own same she should so some such than that
    that's the their theirs them themselves then there there's these they this those through to too under until up very
    was we we're were what what's when where which while who whom why will with would you your yours yourself yourselves
    also anything something tell show give find please get got any much many s t""".split()
)

_ABBREV = ("e.g.", "i.e.", "etc.", "mr.", "mrs.", "ms.", "dr.", "vs.", "approx.", "inc.", "ltd.", "no.", "st.", "jan.", "feb.", "aug.", "sept.", "oct.", "nov.", "dec.")
_SENT_END = re.compile(r"(?<=[.!?…])[\"')\]]*\s+(?=[\"'(\[]?[A-Z0-9*_#-])|(?<=[。！？])\s*")
#: An abbreviation only counts as a whole word ("no." but not the end of "piano.", "st." but not "first.").
_ABBREV_RE = re.compile(r"(?<![\w.])(" + "|".join(re.escape(a) for a in _ABBREV) + r")", re.IGNORECASE)


def normalize_text(text: str) -> str:
    """Canonical form used for hashing and indexing (NFC, LF newlines, tidy whitespace)."""
    text = unicodedata.normalize("NFC", text or "").replace("\r\n", "\n").replace("\r", "\n")
    lines = [_WS.sub(" ", line).rstrip() for line in text.split("\n")]
    return _MANY_NL.sub("\n\n", "\n".join(lines)).strip()


def fold(text: str) -> str:
    """Lowercase and strip diacritics from Latin letters ("Café" -> "cafe").

    Only marks on Latin letters are dropped, like SQLite FTS5's `remove_diacritics` does: the marks of
    other scripts are part of the letter (Cyrillic "й", Greek "ά", Hangul jamo) and the result is
    recomposed, so query terms and the FTS index agree.
    """
    out: list[str] = []
    latin = False
    for ch in unicodedata.normalize("NFKD", text.lower()):
        if unicodedata.combining(ch):
            if latin:
                continue
        else:
            latin = ch < "\u0250" or "\u1e00" <= ch <= "\u1eff"
        out.append(ch)
    return unicodedata.normalize("NFC", "".join(out))


def tokenize(text: str) -> list[str]:
    """Lowercase alphanumeric tokens (apostrophes kept inside words)."""
    return [t.replace("’", "'") for t in _TOKEN.findall(fold(text))]


def stem(word: str) -> str:
    """A tiny, consistent English suffix stripper (Porter-lite).

    The goal is agreement, not linguistics: "pricing", "priced", "prices" and "price" all map to
    "pric"; "proposals" -> "proposal"; "shipped" -> "ship".
    """
    w = word.lower()
    if len(w) <= 3 or w.isdigit():
        return w
    if w.endswith("'s"):
        w = w[:-2]
    for suffix, repl in (("ies", "y"), ("sses", "ss")):
        if w.endswith(suffix) and len(w) - len(suffix) >= 2:
            return w[: -len(suffix)] + repl
    if w.endswith("s") and not w.endswith(("ss", "us", "is")) and len(w) > 3:
        w = w[:-1]
    for suffix in ("ingly", "edly", "ing", "ed", "ly"):
        if w.endswith(suffix) and len(w) - len(suffix) >= 3:
            w = w[: -len(suffix)]
            if len(w) > 3 and w[-1] == w[-2] and w[-1] not in "lsz":
                w = w[:-1]
            break
    if w.endswith("e") and len(w) > 3:
        w = w[:-1]
    return w


def content_terms(text: str) -> list[str]:
    """Tokens without stopwords (order kept)."""
    return [t for t in tokenize(text) if t not in STOPWORDS and (len(t) > 1 or not t.isascii())]


def content_stems(text: str) -> list[str]:
    return [stem(t) for t in content_terms(text)]


def word_tokens(word: str) -> float:
    """Approximate model tokens of one whitespace-separated word.

    ~1.33 for an English word; a long run without spaces (a URL, base64, a CJK sentence) costs much
    more: it used to count as one word, so a 50,000-character blob was "2 tokens" and became one chunk.
    """
    dense = len(_DENSE_SCRIPT.findall(word)) if not word.isascii() else 0
    rest = len(word) - dense
    return dense + (max(4 / 3, rest / 6) if rest else 0.0)


def approx_tokens(text: str) -> int:
    """Rough sub-word token count (~1.33 tokens per whitespace word for English prose)."""
    return int(math.ceil(sum(word_tokens(w) for w in _WORD.findall(text or ""))))


def split_sentences(text: str) -> list[str]:
    """Split a paragraph into sentences without breaking on common abbreviations."""
    text = text.strip()
    if not text:
        return []
    protected = _ABBREV_RE.sub(lambda m: m.group(0).replace(".", "\x00"), text)
    parts = _SENT_END.split(protected)
    out = []
    for part in parts:
        restored = part.replace("\x00", ".").strip()
        if restored:
            out.append(restored)
    return out


def truncate_words(text: str, max_words: int) -> str:
    words = text.split()
    if len(words) <= max_words:
        return text
    return " ".join(words[:max_words]) + " …"


def snippet(text: str, max_chars: int = 220) -> str:
    flat = " ".join(text.split())
    if len(flat) <= max_chars:
        return flat
    cut = flat[: max_chars - 1]
    space = cut.rfind(" ")
    return (cut[:space] if space > max_chars * 0.6 else cut).rstrip(",.;: ") + "…"
