"""Dynamic tool selection: offer the model the tools a request is likely to need.

With 40+ tools, sending every schema on every turn costs thousands of prompt tokens and makes the
model's choice harder (similar tools compete). The selector scores each tool against the latest
user message (plus the previous one, discounted, for follow-ups like "and delete it") with BM25
over the tool's name, description and curated trigger words, then:

- always keeps a small **core** (workspace search, knowledge search, dashboard, plan, memory),
- adds **dependencies** of picked write tools (you must look up an id before you can update it),
- adds tools relevant to the **open record** (prospect page -> prospect tools),
- widens the shortlist for **multi-step** requests (several actions in one message),
- falls back to **all tools** when confidence is low (vague or very short messages, "continue").

The set is fixed for the whole request, so the provider's prompt cache stays valid inside the
tool loop. Quality is tracked by the scripted evaluation in `app/evals` (tool recall).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Iterable

from ..planning import needs_plan
from ..rag.text import content_stems, stem, tokenize
from .base import Tool

CORE = ("search", "search_knowledge", "get_dashboard", "update_plan", "remember", "get_next_actions", "list_tasks", "list_prospects", "get_prospect")

#: Words users actually say for each tool (stemmed at load). Complements names and descriptions.
TRIGGERS: dict[str, str] = {
    "get_dashboard": "overview how am i doing business summary status week numbers stats income goal target on track on pace this month earn",
    "list_tasks": "tasks todo to-do list open overdue due today tomorrow week what's on my plate workload backlog",
    "get_task": "task details subtasks checklist",
    "list_prospects": "prospects leads clients pipeline deals stage hot cold value funnel crm",
    "get_prospect": "prospect lead client deal contact history notes about",
    "list_follow_ups": "follow-ups follow up reminders chase pending overdue due callback",
    "list_projects": "projects active clients work engagements",
    "list_time_entries": "time log tracked hours spent worked week entries",
    "get_timesheet": "timesheet hours worked last week month total how many hours per project client report billable non-billable send hours",
    "search_knowledge": "notes documents proposal contract sow terms rate card quote quoted said discussed promised agreed meeting call history remember",
    "search": "find look up where which named called",
    "get_receivables": "owe owed owes unpaid overdue outstanding receivables cash flow money paid late chase payment",
    "list_invoices": "invoices billed bills sent paid drafts outstanding",
    "get_invoice": "invoice details lines amount number inv",
    "get_unbilled_time": "unbilled not invoiced billable bill can i bill ready to invoice",
    "get_next_actions": "next what should i do focus priorities forgetting suggestions recommend best actions",
    "get_agenda": "calendar agenda schedule this week next week month due on what do i have upcoming deadlines dates",
    "get_notifications": "alerts notifications notified attention bell unread warnings reminders due anything urgent",
    "reschedule_item": "reschedule move push postpone bump shift to another day date calendar follow-up deadline due date later",
    "list_memories": "remember memory memories know about me preferences what do you know",
    "remember": "remember note that always never prefer preference from now on keep in mind my rule",
    "forget_memory": "forget memory wrong remove memory no longer",
    "update_plan": "plan steps then and also first",
    "create_task": "add create new task todo remind me to need to every daily weekly monthly recurring routine repeat",
    "update_task": "change rename reschedule move due date priority edit task status repeat recurring stop repeating every",
    "complete_task": "done complete finished mark task tick off",
    "create_subtasks": "subtasks break down split steps checklist",
    "create_prospect": "new lead prospect add client contact met",
    "update_prospect": "update prospect value probability email phone notes company",
    "move_prospect_stage": "move stage won lost qualified proposal negotiation contacted pipeline column closed",
    "log_activity": "log call email meeting note activity talked spoke had a call sent",
    "schedule_follow_up": "follow up remind schedule check in next week ping",
    "complete_follow_up": "done follow-up completed followed up",
    "create_project": "new project start project kickoff",
    "update_project": "project budget rate status due date on hold complete project",
    "start_timer": "start timer track time clock in working on now",
    "stop_timer": "stop timer clock out pause done working",
    "log_time": "log hours spent worked minutes add time yesterday",
    "create_invoice": "invoice bill draft invoice charge client create invoice",
    "update_invoice_status": "mark invoice paid sent received payment got paid",
    "delete_task": "delete remove task get rid",
    "delete_prospect": "delete remove prospect lead",
    "delete_project": "delete remove project",
    "delete_invoice": "delete remove draft invoice",
    "bulk_update_tasks": "all tasks every bulk several many move all reschedule all close all",
    "draft_email": "email draft write message reply follow-up email intro proposal thank",
    "plan_day": "plan my day today schedule agenda prioritise focus hours",
    "get_pipeline_analytics": "pipeline analytics forecast conversion funnel win rate close rate velocity stuck stage lead source best channel lost reasons revenue quarter expected close sales performance",
    "find_duplicate_prospects": "duplicate duplicates same person twice double dedupe clean up crm",
    "merge_prospects": "merge combine duplicate dedupe same prospect into one",
    "list_templates": "templates template snippets canned saved message boilerplate",
    "render_template": "template fill in use template personalise variables canned message",
    "generate_proposal": "proposal write proposal quote estimate pitch scope pricing sow statement of work offer",
}

#: Tools a picked tool usually needs (lookups before writes, related next steps).
DEPENDENCIES: dict[str, tuple[str, ...]] = {
    "update_task": ("list_tasks", "get_task"), "complete_task": ("list_tasks",), "create_subtasks": ("get_task", "list_tasks"),
    "delete_task": ("list_tasks",), "bulk_update_tasks": ("list_tasks",),
    "update_prospect": ("list_prospects", "get_prospect"), "move_prospect_stage": ("list_prospects",), "delete_prospect": ("list_prospects",),
    "log_activity": ("list_prospects", "schedule_follow_up"), "schedule_follow_up": ("list_prospects", "list_follow_ups"),
    "complete_follow_up": ("list_follow_ups",), "update_project": ("list_projects",), "delete_project": ("list_projects",),
    "create_invoice": ("get_unbilled_time", "list_projects", "list_prospects"), "update_invoice_status": ("list_invoices",),
    "delete_invoice": ("list_invoices",), "get_invoice": ("list_invoices",), "get_unbilled_time": ("create_invoice",), "get_receivables": ("list_invoices", "draft_email"),
    "draft_email": ("get_prospect", "list_prospects", "log_activity", "schedule_follow_up"), "start_timer": ("list_tasks", "list_projects"),
    "log_time": ("list_tasks", "list_projects"), "create_task": ("list_projects", "list_prospects"), "forget_memory": ("list_memories",),
    "plan_day": ("list_tasks", "list_follow_ups", "get_agenda"),
    "reschedule_item": ("get_agenda", "list_tasks", "list_follow_ups"), "get_agenda": ("reschedule_item",),
    "get_notifications": ("get_next_actions",), "get_next_actions": ("draft_email",), "create_prospect": ("schedule_follow_up",),
    "merge_prospects": ("find_duplicate_prospects", "list_prospects"), "find_duplicate_prospects": ("merge_prospects",),
    "render_template": ("list_templates", "list_prospects"), "list_templates": ("render_template",),
    "generate_proposal": ("get_prospect", "list_prospects", "log_activity", "schedule_follow_up"),
    "get_pipeline_analytics": ("list_prospects",),
    "get_timesheet": ("list_projects", "list_prospects"),
}

CONTEXT_TOOLS: dict[str, tuple[str, ...]] = {
    "prospect": ("get_prospect", "update_prospect", "move_prospect_stage", "log_activity", "schedule_follow_up", "draft_email", "list_invoices",
                 "generate_proposal", "render_template"),
    "project": ("list_tasks", "update_project", "get_unbilled_time", "create_invoice", "create_task", "get_timesheet"),
    "task": ("get_task", "update_task", "complete_task", "create_subtasks", "start_timer"),
}

#: Multi-step requests ("add the lead, log the call, then create a project") need more tools at once.
MULTI_STEP_EXTRA = 4

#: Below this best score the message is too vague to select from: offer everything.
MIN_CONFIDENCE = 2.0
VAGUE = {"continu", "go", "on", "yes", "ok", "okay", "sure", "do", "it", "that", "again", "retry", "proceed", "same"}


@dataclass
class Selection:
    names: list[str]
    mode: str  # "auto" | "all" | "fallback"
    scores: dict[str, float] = field(default_factory=dict)

    @property
    def size(self) -> int:
        return len(self.names)


class ToolSelector:
    def __init__(self, tools: Iterable[Tool], *, top_k: int = 10, min_confidence: float = MIN_CONFIDENCE) -> None:
        self.tools = {t.name: t for t in tools}
        self.top_k = top_k
        self.min_confidence = min_confidence
        self.docs: dict[str, list[str]] = {}
        for name, tool in self.tools.items():
            words = name.replace("_", " ") + " " + TRIGGERS.get(name, "") + " " + TRIGGERS.get(name, "")  # triggers weigh double
            desc = tool.description.split(".")[0]  # first sentence: the gist, without long caveats
            self.docs[name] = content_stems(words + " " + desc) + [stem(t) for t in tokenize(TRIGGERS.get(name, "")) if len(t) > 1]
        n = len(self.docs)
        df: dict[str, int] = {}
        for terms in self.docs.values():
            for t in set(terms):
                df[t] = df.get(t, 0) + 1
        self.idf = {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in df.items()}
        self.avgdl = sum(len(d) for d in self.docs.values()) / max(1, n)

    def _bm25(self, query: list[str]) -> dict[str, float]:
        k1, b = 1.2, 0.5
        scores: dict[str, float] = {}
        for name, doc in self.docs.items():
            tf: dict[str, int] = {}
            for t in doc:
                tf[t] = tf.get(t, 0) + 1
            s = 0.0
            for q in set(query):
                f = tf.get(q)
                if not f:
                    continue
                s += self.idf.get(q, 0.0) * f * (k1 + 1) / (f + k1 * (1 - b + b * len(doc) / self.avgdl))
            if s:
                scores[name] = s
        return scores

    def select(self, message: str, *, previous: str | None = None, entity_type: str | None = None) -> Selection:
        terms = content_stems(message)
        # Very short or vague follow-ups ("continue", "yes do it") can't be routed: offer everything.
        if len(terms) == 0 or (len(terms) <= 2 and set(terms) <= VAGUE):
            return Selection(list(self.tools), "fallback")
        scores = self._bm25(terms)
        if previous:
            for name, s in self._bm25(content_stems(previous)).items():
                scores[name] = scores.get(name, 0.0) + 0.5 * s
        best = max(scores.values(), default=0.0)
        if best < self.min_confidence:
            return Selection(list(self.tools), "fallback", scores)
        top_k = self.top_k + (MULTI_STEP_EXTRA if needs_plan(message).needed else 0)
        ranked = [n for n, s in sorted(scores.items(), key=lambda x: -x[1]) if s >= best * 0.25][:top_k]
        picked: list[str] = list(dict.fromkeys([*CORE, *ranked]))
        for name in list(picked):
            for dep in DEPENDENCIES.get(name, ()):
                if dep not in picked:
                    picked.append(dep)
        for name in CONTEXT_TOOLS.get(entity_type or "", ()):
            if name not in picked:
                picked.append(name)
        names = [n for n in self.tools if n in picked]  # registry order (stable prompts)
        return Selection(names, "auto", scores)


__all__ = ["CORE", "Selection", "ToolSelector"]
