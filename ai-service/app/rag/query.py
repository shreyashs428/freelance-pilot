"""Query understanding: self-querying metadata filters, soft intent priors and rule-based expansion.

Hard filters are only extracted for unambiguous constraints (explicit tool arguments, date
ranges like "last week" resolved in the user's timezone, "in my documents"). Ambiguous cues
("proposal", "call", "negotiation") become *soft* priors used by the reranker, because turning
them into hard filters would silently drop relevant results. If a hard date filter empties the
result set, the retriever relaxes it once.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from .store import Filters
from .text import STOPWORDS, content_terms, stem, tokenize

SOURCE_TYPES = ("doc", "prospect", "activity", "task", "project")
DOC_KINDS = ("note", "proposal", "contract", "case_study", "template", "meeting", "other")
STAGES = ("lead", "contacted", "qualified", "proposal", "negotiation", "won", "lost")
MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august", "september",
                                       "october", "november", "december"], start=1)}
MONTHS.update({k[:3]: v for k, v in list(MONTHS.items())})
MONTHS["sept"] = 9

#: CRM / freelance synonyms and acronyms for rule-based expansion (used without an LLM).
SYNONYMS: dict[str, list[str]] = {
    "rate": ["price", "pricing", "fee", "hourly", "cost"],
    "rates": ["price", "pricing", "fee", "hourly"],
    "price": ["rate", "pricing", "cost", "fee", "quote"],
    "pricing": ["rate", "price", "fee", "cost"],
    "charge": ["rate", "price", "fee"],
    "cost": ["price", "budget", "fee"],
    "quote": ["estimate", "price", "proposal"],
    "budget": ["price", "cost", "value"],
    "promise": ["committed", "agreed", "deliver", "deadline"],
    "promised": ["committed", "agreed", "deliver", "deadline"],
    "agree": ["agreed", "committed", "terms"],
    "deadline": ["due", "timeline", "delivery"],
    "decide": ["decision", "approve", "sign"],
    "decision": ["decide", "approve", "sign"],
    "launch": ["live", "release", "go-live"],
    "urgent": ["rush", "asap", "express"],
    "asap": ["rush", "urgent"],
    "timeline": ["deadline", "schedule", "weeks"],
    "sow": ["statement", "work", "scope"],
    "scope": ["deliverables", "sow", "requirements"],
    "nda": ["confidentiality", "non-disclosure"],
    "invoice": ["payment", "billing", "net"],
    "payment": ["invoice", "deposit", "terms"],
    "kickoff": ["kick-off", "onboarding", "start"],
    "logo": ["brand", "branding", "identity"],
    "branding": ["brand", "logo", "identity"],
    "website": ["site", "web", "landing"],
    "site": ["website", "web"],
    "call": ["meeting", "phone", "discussed"],
    "meeting": ["call", "discussed", "notes"],
    "summarise": ["summary", "notes"],
    "summarize": ["summary", "notes"],
    "rfp": ["request", "proposal", "brief"],
    "mvp": ["minimum", "viable", "product"],
    "seo": ["search", "engine", "optimization"],
    "ux": ["user", "experience"],
    "ui": ["interface", "design"],
    "retainer": ["monthly", "ongoing", "hours"],
    "discount": ["reduced", "lower"],
    "revision": ["revisions", "changes", "rounds"],
    "revisions": ["revision", "changes", "rounds"],
    "maintenance": ["support", "retainer"],
    "testimonial": ["review", "case", "results"],
    "results": ["outcome", "case", "increase"],
}

_SOFT_KIND_CUES: list[tuple[re.Pattern[str], set[str], set[str]]] = [
    # (cue, doc kinds, source types)
    (re.compile(r"\b(proposals?|quotes?|quoted|estimate)\b"), {"proposal"}, {"doc", "activity"}),
    (re.compile(r"\b(contracts?|sow|statement of work|agreements?|terms|nda)\b"), {"contract"}, {"doc"}),
    (re.compile(r"\b(case stud(y|ies)|portfolio|testimonials?)\b"), {"case_study"}, {"doc"}),
    (re.compile(r"\b(templates?|boilerplate|canned)\b"), {"template"}, {"doc"}),
    (re.compile(r"\b(meeting notes|minutes|meetings?|calls?|spoke|discussed|conversation)\b"), {"meeting"}, {"activity", "doc"}),
    (re.compile(r"\b(emails?|e-mails?|wrote)\b"), set(), {"activity"}),
    (re.compile(r"\b(tasks|to-?dos?|my task|which task)\b"), set(), {"task"}),
    (re.compile(r"\b(projects|my project|which project|project status)\b"), set(), {"project"}),
    (re.compile(r"\b(rate card|rates?|pricing|price list|charge)\b"), {"other", "note", "proposal", "contract"}, {"doc"}),
]
_HARD_DOC_CUE = re.compile(r"\b(in|from|across) (my|the) (docs|documents|knowledge base|knowledge|files|library|uploads?)\b")
_RECENCY = re.compile(r"\b(latest|most recent|recent(ly)?|newest|last time|lately|current(ly)?)\b")
_FOLLOWUP = re.compile(r"^(and|also|what about|how about|same for|ok(ay)?|and what|then)\b|\b(it|they|them|that one|those|this one|he|she|him|her)\b")


@dataclass
class QueryAnalysis:
    original: str
    text: str  # query with filter phrases removed (what we search for)
    terms: list[str]
    stems: list[str]
    filters: Filters
    soft_kinds: set[str] = field(default_factory=set)
    soft_source_types: set[str] = field(default_factory=set)
    soft_stages: set[str] = field(default_factory=set)
    recency_intent: bool = False
    date_label: str | None = None
    keywordish: bool = False
    #: query stem -> stems of its synonyms (for synonym-aware lexical coverage)
    synonyms: dict[str, set[str]] = field(default_factory=dict)

    def describe(self) -> dict[str, Any]:
        out: dict[str, Any] = {"filters": self.filters.describe()}
        if self.date_label:
            out["dateRange"] = self.date_label
        soft = {"kinds": sorted(self.soft_kinds), "sourceTypes": sorted(self.soft_source_types), "stages": sorted(self.soft_stages)}
        out["soft"] = {k: v for k, v in soft.items() if v}
        if self.recency_intent:
            out["recency"] = True
        return out


def _utc_iso(d: datetime) -> str:
    return d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _day_start(d: date, tz: ZoneInfo) -> datetime:
    return datetime.combine(d, time(0, 0), tzinfo=tz)


def canonical_ts(value: Any) -> str | None:
    """Any ISO timestamp/date -> canonical UTC `YYYY-MM-DDTHH:MM:SSZ` (lexicographically sortable)."""
    if not value or not isinstance(value, str):
        return None
    v = value.strip()
    try:
        if len(v) == 10:
            dt = datetime.combine(date.fromisoformat(v), time(12, 0), tzinfo=timezone.utc)
        else:
            dt = datetime.fromisoformat(v.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None
    return _utc_iso(dt)


def extract_date_range(q: str, now: datetime, tz: ZoneInfo) -> tuple[str, str, str, str] | None:
    """Return (from_iso, to_iso, label, matched_phrase) for relative/absolute date phrases."""
    today = now.astimezone(tz).date()
    lowered = q.lower()

    def rng(start: date, end_excl: date, label: str, phrase: str) -> tuple[str, str, str, str]:
        return _utc_iso(_day_start(start, tz)), _utc_iso(_day_start(end_excl, tz)), label, phrase

    m = re.search(r"\b(?:in |over |during |for )?(?:the )?(?:last|past) (\d{1,3}) (day|week|month)s?\b", lowered)
    if m:
        n, unit = int(m.group(1)), m.group(2)
        days = n * {"day": 1, "week": 7, "month": 30}[unit]
        return rng(today - timedelta(days=days), today + timedelta(days=1), f"last {n} {unit}s", m.group(0))
    simple = [
        (r"\btoday\b", lambda: (today, today + timedelta(days=1), "today")),
        (r"\byesterday\b", lambda: (today - timedelta(days=1), today, "yesterday")),
        (r"\bthis week\b", lambda: (today - timedelta(days=today.weekday()), today + timedelta(days=1), "this week")),
        (r"\blast week\b", lambda: (today - timedelta(days=today.weekday() + 7), today - timedelta(days=today.weekday()), "last week")),
        (r"\bthis month\b", lambda: (today.replace(day=1), today + timedelta(days=1), "this month")),
        (r"\blast month\b", lambda: ((today.replace(day=1) - timedelta(days=1)).replace(day=1), today.replace(day=1), "last month")),
        (r"\bthis year\b", lambda: (today.replace(month=1, day=1), today + timedelta(days=1), "this year")),
    ]
    for pattern, make in simple:
        m = re.search(r"(?:\b(?:in|from|during|over|on|of)\s+)?" + pattern, lowered)
        if m:
            start, end, label = make()
            return rng(start, end, label, m.group(0))
    m = re.search(r"\bsince (\d{4}-\d{2}-\d{2})\b", lowered)
    if m:
        try:
            start = date.fromisoformat(m.group(1))
            return rng(start, today + timedelta(days=1), f"since {start}", m.group(0))
        except ValueError:
            pass
    month_names = "|".join(sorted(MONTHS, key=len, reverse=True))
    m = re.search(rf"\b(?:in|during|from|since) ({month_names})\.?(?: (\d{{4}}))?\b", lowered)
    if m:
        month = MONTHS[m.group(1)]
        year = int(m.group(2)) if m.group(2) else (today.year if month <= today.month else today.year - 1)
        start = date(year, month, 1)
        end = date(year + (month == 12), month % 12 + 1, 1)
        if m.group(0).startswith("since"):
            end = today + timedelta(days=1)
        return rng(start, end, f"{m.group(1).title()} {year}", m.group(0))
    return None


def analyze_query(
    query: str,
    *,
    now: datetime,
    tz: ZoneInfo,
    source_types: list[str] | None = None,
    prospect_id: str | None = None,
    project_id: str | None = None,
) -> QueryAnalysis:
    lowered = " ".join(query.lower().split())
    filters = Filters(
        source_types=[s for s in (source_types or []) if s in SOURCE_TYPES] or None,
        prospect_id=prospect_id or None,
        project_id=project_id or None,
    )
    text = lowered
    date_label = None
    dr = extract_date_range(lowered, now, tz)
    if dr:
        filters.date_from, filters.date_to, date_label, phrase = dr
        text = text.replace(phrase, " ")
    if filters.source_types is None and _HARD_DOC_CUE.search(lowered):
        filters.source_types = ["doc"]
        text = _HARD_DOC_CUE.sub(" ", text)

    soft_kinds: set[str] = set()
    soft_types: set[str] = set()
    for cue, kinds, types in _SOFT_KIND_CUES:
        if cue.search(lowered):
            soft_kinds |= kinds
            soft_types |= types
    stage_hits = {s for s in STAGES if re.search(rf"\b{s}\b", lowered) and s != "proposal"}
    if re.search(r"\b(in|at) (the )?proposal( stage)?\b", lowered):
        stage_hits.add("proposal")
    if stage_hits:
        soft_types.add("prospect")

    terms = content_terms(text) or content_terms(lowered)
    raw_tokens = tokenize(query)
    keywordish = len(raw_tokens) <= 3 and not any(t in STOPWORDS for t in raw_tokens) and "?" not in query
    synonyms = {stem(t): {stem(x) for syn in SYNONYMS.get(t, []) for x in tokenize(syn) if x not in STOPWORDS} for t in terms if t in SYNONYMS}
    return QueryAnalysis(
        synonyms=synonyms,
        original=query.strip(),
        text=" ".join(text.split()) or lowered,
        terms=terms,
        stems=[stem(t) for t in terms],
        filters=filters,
        soft_kinds=soft_kinds,
        soft_source_types=soft_types,
        soft_stages=stage_hits,
        recency_intent=bool(_RECENCY.search(lowered)),
        date_label=date_label,
        keywordish=keywordish,
    )


def synonym_expansion(terms: list[str]) -> list[str]:
    """Rule-based expansion: synonyms/acronyms for CRM vocabulary (deduplicated, original terms excluded)."""
    seen = set(terms)
    extra: list[str] = []
    for t in terms:
        for syn in SYNONYMS.get(t, []):
            for part in tokenize(syn):
                if part not in seen and part not in STOPWORDS:
                    seen.add(part)
                    extra.append(part)
    return extra


def condense_followup(message: str, previous_user_message: str | None) -> str:
    """Make a follow-up ("and what about Bob?") standalone by prefixing the previous question.

    A cheap stand-in for LLM query condensation; the LLM expansion step also sees the
    previous turn and produces proper standalone rewrites when a model is available.
    """
    msg = message.strip()
    if not previous_user_message:
        return msg
    if len(tokenize(msg)) <= 8 and _FOLLOWUP.search(msg.lower()):
        return f"{previous_user_message.strip()} {msg}"
    return msg
