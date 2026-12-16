from __future__ import annotations

from typing import Any

import pytest

from app.tools import REGISTRY, status_for_batch
from app.tools.definitions import ACTIVITY_TYPE, FOLLOW_UP_CHANNEL, PROJECT_STATUS, PROSPECT_SOURCE, PROSPECT_STAGE, TASK_PRIORITY, TASK_STATUS
from app.tools.validation import validate

CONTRACT_READ = {"get_dashboard", "list_tasks", "get_task", "list_prospects", "get_prospect", "list_follow_ups", "list_projects", "list_time_entries", "search",
                 "search_knowledge",  # "Knowledge base + RAG (added)" section of the contract
                 "get_receivables", "list_invoices", "get_invoice", "get_unbilled_time",  # "Invoices (added)" section
                 "get_next_actions", "list_memories",  # "Agent memory, planning and next actions (Round 2)" section
                 "get_agenda", "get_notifications",  # "Daily productivity (Round 3)" section
                 "get_pipeline_analytics", "find_duplicate_prospects", "list_templates", "render_template",  # "CRM and pipeline intelligence (Round 4)"
                 "get_timesheet"}  # "Production readiness and finish (Round 5)"
CONTRACT_WRITE = {"create_task", "update_task", "complete_task", "create_subtasks", "create_prospect", "update_prospect", "move_prospect_stage",
                  "log_activity", "schedule_follow_up", "complete_follow_up", "create_project", "update_project", "start_timer", "stop_timer", "log_time",
                  "create_invoice", "update_invoice_status", "remember", "forget_memory", "reschedule_item"}
CONTRACT_CONFIRM = {"delete_task", "delete_prospect", "delete_project", "bulk_update_tasks", "delete_invoice", "merge_prospects"}
CONTRACT_LLM = {"draft_email", "plan_day", "generate_proposal"}
CONTRACT_META = {"update_plan"}


def test_registry_matches_contract_exactly() -> None:
    assert set(REGISTRY) == CONTRACT_READ | CONTRACT_WRITE | CONTRACT_CONFIRM | CONTRACT_LLM | CONTRACT_META


def test_confirmation_flags() -> None:
    assert {n for n, t in REGISTRY.items() if t.requires_confirmation} == CONTRACT_CONFIRM
    assert all(REGISTRY[n].confirm_summary is not None for n in CONTRACT_CONFIRM)
    assert {n for n, t in REGISTRY.items() if t.kind == "read"} == CONTRACT_READ
    assert {n for n, t in REGISTRY.items() if t.kind == "meta"} == CONTRACT_META


def _walk(schema: dict[str, Any], path: str) -> None:
    if schema.get("type") == "object" or "properties" in schema:
        assert schema.get("additionalProperties") is False, f"{path} must forbid extra properties"
        assert isinstance(schema.get("required"), list), f"{path} needs a required list"
        assert set(schema["required"]) <= set(schema.get("properties", {})), f"{path}: required not in properties"
        for key, sub in schema.get("properties", {}).items():
            assert "description" in sub or sub.get("type") in ("object", "array"), f"{path}.{key} needs a description"
            _walk(sub, f"{path}.{key}")
    if schema.get("type") == "array" or "items" in schema:
        _walk(schema["items"], f"{path}[]")


@pytest.mark.parametrize("name", sorted(REGISTRY))
def test_schema_is_strict_and_well_formed(name: str) -> None:
    tool = REGISTRY[name]
    assert tool.parameters["type"] == "object"
    assert len(tool.description) > 20
    assert tool.status.endswith("…")
    _walk(tool.parameters, name)


def _enum_of(schema: dict[str, Any]) -> list[Any]:
    return [v for v in schema["enum"] if v is not None]


def test_enums_match_contract() -> None:
    assert _enum_of(REGISTRY["list_tasks"].parameters["properties"]["status"]) == TASK_STATUS == ["todo", "in_progress", "review", "done"]
    assert _enum_of(REGISTRY["create_task"].parameters["properties"]["priority"]) == TASK_PRIORITY == ["low", "medium", "high", "urgent"]
    assert _enum_of(REGISTRY["move_prospect_stage"].parameters["properties"]["stage"]) == PROSPECT_STAGE
    assert _enum_of(REGISTRY["create_prospect"].parameters["properties"]["source"]) == PROSPECT_SOURCE
    assert set(_enum_of(REGISTRY["log_activity"].parameters["properties"]["type"])) == set(ACTIVITY_TYPE) - {"stage_change"}
    assert _enum_of(REGISTRY["schedule_follow_up"].parameters["properties"]["channel"]) == FOLLOW_UP_CHANNEL
    assert _enum_of(REGISTRY["create_project"].parameters["properties"]["status"]) == PROJECT_STATUS
    assert _enum_of(REGISTRY["list_invoices"].parameters["properties"]["status"]) == ["draft", "sent", "overdue", "paid", "outstanding"]
    assert _enum_of(REGISTRY["update_invoice_status"].parameters["properties"]["status"]) == ["draft", "sent", "paid"]


def test_validator_accepts_good_and_rejects_bad_input() -> None:
    schema = REGISTRY["create_task"].parameters
    assert validate({"title": "Write spec", "priority": "high", "dueDate": "2026-12-18", "tags": ["a"]}, schema) == []
    errors = validate({"priority": "critical", "dueDate": "18/12/2026", "bogus": 1}, schema)
    joined = " | ".join(errors)
    assert "title is required" in joined
    assert "priority must be one of" in joined
    assert "dueDate has an invalid format" in joined
    assert "bogus is not a known field" in joined
    assert validate({"title": "x", "estimateMinutes": True}, schema)  # bool is not an integer
    assert validate({"taskId": "t1", "dueDate": None}, REGISTRY["update_task"].parameters) == []


def test_status_lines_for_batches() -> None:
    assert status_for_batch(["list_prospects"]) == "Checking your pipeline…"
    assert status_for_batch(["list_tasks", "list_prospects"]) == "Looking at tasks and your pipeline…"
    assert status_for_batch(["create_task", "list_prospects"]).startswith("Working on")
    assert status_for_batch(["nope"]) == "Working on it…"
