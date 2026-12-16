"""Scripted evaluation of the agent's deterministic decision layers.

Without calling an LLM we can still measure the parts that decide *what the model gets to see*:

- **Tool selection recall**: for each scenario, are all the tools a correct answer needs among the
  tools offered to the model? (A missing tool is an unrecoverable failure; extra tools only cost
  tokens.) Also reports the mean number of tools offered (the token saving) and per-scenario misses.
- **Plan detection**: does `needs_plan` fire exactly for multi-step requests?

Run `python -m app.evals` to print the report; `tests/test_agent_eval.py` enforces thresholds so a
change to tool descriptions, triggers or the planner can't silently regress them.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..planning import needs_plan
from ..tools.registry import REGISTRY
from ..tools.selector import ToolSelector

SCENARIOS = Path(__file__).with_name("scenarios.json")


@dataclass
class EvalReport:
    scenarios: int = 0
    tool_recall: float = 0.0
    perfect_selection: float = 0.0
    mean_tools_offered: float = 0.0
    total_tools: int = 0
    fallback_rate: float = 0.0
    plan_accuracy: float = 0.0
    misses: list[dict[str, Any]] = field(default_factory=list)
    plan_errors: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return self.__dict__.copy()


def load_scenarios(path: Path = SCENARIOS) -> list[dict[str, Any]]:
    return json.loads(path.read_text(encoding="utf-8"))


def evaluate(scenarios: list[dict[str, Any]] | None = None, selector: ToolSelector | None = None) -> EvalReport:
    scenarios = scenarios if scenarios is not None else load_scenarios()
    selector = selector or ToolSelector(REGISTRY.values())
    report = EvalReport(scenarios=len(scenarios), total_tools=len(REGISTRY))
    expected_total = found_total = perfect = offered = fallbacks = plan_ok = 0
    for sc in scenarios:
        sel = selector.select(sc["message"], entity_type=sc.get("entityType"))
        offered += sel.size
        fallbacks += sel.mode == "fallback"
        expected = [t for t in sc.get("tools", []) if t in REGISTRY]
        missing = [t for t in expected if t not in sel.names]
        expected_total += len(expected)
        found_total += len(expected) - len(missing)
        perfect += not missing
        if missing:
            report.misses.append({"id": sc["id"], "missing": missing, "offered": sel.size})
        hint = needs_plan(sc["message"])
        if hint.needed == bool(sc.get("plan")):
            plan_ok += 1
        else:
            report.plan_errors.append(f"{sc['id']}: expected plan={bool(sc.get('plan'))}, got {hint.needed} ({hint.reason})")
    n = max(1, len(scenarios))
    report.tool_recall = round(found_total / max(1, expected_total), 4)
    report.perfect_selection = round(perfect / n, 4)
    report.mean_tools_offered = round(offered / n, 2)
    report.fallback_rate = round(fallbacks / n, 4)
    report.plan_accuracy = round(plan_ok / n, 4)
    return report


def main() -> None:  # pragma: no cover - CLI
    r = evaluate()
    print(f"Scenarios:            {r.scenarios}")
    print(f"Tool recall:          {r.tool_recall:.1%}  (all needed tools offered in {r.perfect_selection:.1%} of scenarios)")
    print(f"Tools offered (mean): {r.mean_tools_offered} of {r.total_tools}  (fallback to all: {r.fallback_rate:.1%})")
    print(f"Plan detection:       {r.plan_accuracy:.1%}")
    for m in r.misses:
        print(f"  miss  {m['id']}: {', '.join(m['missing'])} (offered {m['offered']})")
    for e in r.plan_errors:
        print(f"  plan  {e}")


__all__ = ["EvalReport", "evaluate", "load_scenarios", "main"]
