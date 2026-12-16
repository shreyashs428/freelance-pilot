"""Adaptive retrieval routing: decide, before the first model turn, whether a message needs the
knowledge base.

A zero-latency weighted-cue classifier (no LLM call): knowledge cues (history, commitments,
documents, rates, "summarise the call") push towards retrieval; imperative CRM actions
("create a task", "move Acme to won") and live-state questions ("how many tasks are overdue")
push away. Positive decisions trigger *pre-retrieval*: context is injected before the model
starts, so even models that under-use tools answer grounded. Negative decisions cost nothing —
the agent can still call `search_knowledge` itself (agentic fallback), and refine with more
searches (multi-hop).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

THRESHOLD = 2.0

_STAGE_PHRASE = re.compile(r"\b(in|at|to|into) (the )?(lead|contacted|qualified|proposal|negotiation|won|lost)( stage| column)?\b")

_POSITIVE: list[tuple[re.Pattern[str], float, str]] = [
    (re.compile(r"\bwhat did (i|we|they|he|she)\b"), 2.0, "past-tense question"),
    (re.compile(r"\b(promis\w*|commit\w*|agree\w*|discuss\w*|mention\w*|said|told|asked for|requested)\b"), 2.0, "commitments / conversation"),
    (re.compile(r"\b(notes?|minutes|transcripts?|recap|summar(y|i[sz]e))\b"), 1.5, "notes / summary"),
    (re.compile(r"\b(call|meeting|email|chat|conversation|discussion) (with|about)\b"), 2.0, "interaction reference"),
    (re.compile(r"\b(summar\w*|recap|go over|walk me through)\b.*\b(call|meeting|conversation|emails?|notes?|thread|proposal|contract)"), 1.5,
     "summarise an interaction or document"),
    (re.compile(r"\b(proposals?|contracts?|sow|statement of work|case stud(y|ies)|templates?|rate card|portfolio|brief|docs?|documents?|playbook|checklist|terms)\b"), 1.5, "document reference"),
    (re.compile(r"\b(my|our) (rate|rates|pricing|prices?|fees?|process|policy|terms)\b|\brate for\b|\bhow much (do|did|should) (i|we) charge\b|\bwhat do i charge\b"), 2.5, "own rates / policy"),
    (re.compile(r"\b(remind me|recall|remember|history|previous(ly)?|last time|before|earlier|background|context on)\b"), 1.0, "recall"),
    (re.compile(r"\b(according to|based on|in my (docs|documents|notes|knowledge base|files))\b"), 3.0, "explicit grounding"),
    (re.compile(r"\b(why did|how did|what was|what were|who is|tell me about)\b"), 1.0, "open question"),
    (re.compile(r"\b(requirements?|deliverables?|scope|budget|timeline|deadline|objections?|concerns?|feedback|pain points?)\b"), 1.0, "deal details"),
]

_NEGATIVE: list[tuple[re.Pattern[str], float, str]] = [
    (re.compile(r"^(please )?(create|add|make|schedule|move|mark|complete|finish|delete|remove|start|stop|log|update|set|rename|assign|reschedule|close|change|book|plan)\b"), -2.5, "imperative CRM action"),
    (re.compile(r"\b(how many|count|overdue|due today|due this week|pipeline value|dashboard|timer|time tracked|tracked time|earnings|win rate|what'?s due|my tasks|to-?do list|open tasks)\b"), -1.5, "live CRM state"),
    (re.compile(r"^(hi|hello|hey|thanks|thank you|ok|okay|cool|great|yes|no|sure)\b[\s!.?]*$"), -4.0, "small talk"),
]

#: Drafting from history ("write a follow-up email to Acme based on our last call") is still retrieval.
_DRAFT_WITH_HISTORY = re.compile(r"\b(draft|write|prepare)\b.*\b(based on|from|using|about) (our|my|the) (last |previous )?(call|meeting|notes?|proposal|conversation)\b")


@dataclass
class RouteDecision:
    retrieve: bool
    score: float
    reasons: list[str] = field(default_factory=list)


def route(message: str) -> RouteDecision:
    text = " ".join((message or "").lower().split())
    if not text:
        return RouteDecision(False, 0.0, ["empty"])
    reasons: list[str] = []
    score = 0.0
    if _STAGE_PHRASE.search(text):
        score -= 1.0
        reasons.append("pipeline stage phrase")
        text = _STAGE_PHRASE.sub(" ", text)
    for pattern, weight, label in _POSITIVE:
        if pattern.search(text):
            score += weight
            reasons.append(label)
    for pattern, weight, label in _NEGATIVE:
        if pattern.search(text):
            score += weight
            reasons.append(label)
    if _DRAFT_WITH_HISTORY.search(text):
        score += 3.0
        reasons.append("draft grounded in history")
    if text.endswith("?") or re.match(r"^(what|how|when|why|which|who|where|did|do|does|is|are|was|were|can|could)\b", text):
        score += 0.5
        reasons.append("question")
    return RouteDecision(score >= THRESHOLD, round(score, 2), reasons)
