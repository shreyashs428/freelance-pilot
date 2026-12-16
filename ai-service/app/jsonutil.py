"""Helpers for pulling JSON out of model text and keeping payloads compact."""

from __future__ import annotations

import json
import re
from typing import Any

_FENCE = re.compile(r"```(?:json|JSON)?\s*(.*?)```", re.DOTALL)


def _scan_objects(text: str) -> list[str]:
    """Return balanced `{...}` substrings in order, respecting strings and escapes."""
    found: list[str] = []
    depth = 0
    start = -1
    in_str = False
    escape = False
    for i, ch in enumerate(text):
        if in_str:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            if depth > 0:
                in_str = True
        elif ch == "{":
            if depth == 0:
                start = i
            depth += 1
        elif ch == "}" and depth > 0:
            depth -= 1
            if depth == 0 and start >= 0:
                found.append(text[start : i + 1])
                start = -1
    return found


def extract_json_object(text: str) -> dict[str, Any]:
    """Parse the first JSON object found in messy model output.

    Handles code fences, prose around the JSON, trailing commas and smart quotes used as
    delimiters. Raises ValueError when nothing parseable is found.
    """
    if not text or not text.strip():
        raise ValueError("empty model output")
    candidates: list[str] = []
    stripped = text.strip()
    if stripped.startswith("{"):
        candidates.append(stripped)
    for block in _FENCE.findall(text):
        candidates.extend(_scan_objects(block))
    candidates.extend(_scan_objects(text))
    for cand in candidates:
        for variant in (cand, _repair(cand)):
            try:
                value = json.loads(variant)
            except ValueError:
                continue
            if isinstance(value, dict):
                return value
    raise ValueError("no JSON object found in model output")


def _repair(text: str) -> str:
    text = re.sub(r",\s*([}\]])", r"\1", text)  # trailing commas
    text = text.replace("“", '"').replace("”", '"')
    return text


def dumps_compact(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), default=str)
