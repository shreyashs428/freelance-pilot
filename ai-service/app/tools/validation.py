"""A small JSON-Schema validator covering the subset our tool schemas use.

Model-produced tool input is untrusted: we validate it before touching the backend so a
malformed or truncated call becomes a clean error result the model can correct.
"""

from __future__ import annotations

import math
import re
from functools import lru_cache
from typing import Any

_TYPES: dict[str, tuple[type, ...]] = {
    "string": (str,),
    "integer": (int,),
    "number": (int, float),
    "boolean": (bool,),
    "array": (list,),
    "object": (dict,),
    "null": (type(None),),
}


@lru_cache(maxsize=256)
def _pattern(pattern: str) -> re.Pattern[str]:
    r"""JSON Schema patterns are ECMA-262 regexes: there `$` only matches at the very end, while Python's `$`
    also matches before a trailing newline (so "abc\n" passed `^[a-z]+$`). An unescaped `$` becomes `\Z`."""
    return re.compile(re.sub(r"(?<!\\)\$", r"\\Z", pattern))


def _type_ok(value: Any, typ: str) -> bool:
    if typ in ("integer", "number") and isinstance(value, bool):
        return False
    if typ in ("integer", "number") and isinstance(value, float) and not math.isfinite(value):
        return False  # Python's json accepts NaN/Infinity; JSON (and the backend) does not
    if typ == "integer" and isinstance(value, float):
        return value.is_integer()
    return isinstance(value, _TYPES[typ])


def validate(value: Any, schema: dict[str, Any], path: str = "input") -> list[str]:
    """Return a list of human-readable problems (empty when valid)."""
    errors: list[str] = []
    types = schema.get("type")
    if types is not None:
        allowed = types if isinstance(types, list) else [types]
        if not any(_type_ok(value, t) for t in allowed):
            errors.append(f"{path} must be {' or '.join(allowed)}")
            return errors
    if value is None:
        return errors
    if "enum" in schema and value not in schema["enum"]:
        errors.append(f"{path} must be one of: {', '.join(map(str, schema['enum']))}")
    if isinstance(value, str):
        if "minLength" in schema and len(value) < schema["minLength"]:
            errors.append(f"{path} must not be empty" if schema["minLength"] == 1 else f"{path} is too short")
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            errors.append(f"{path} is longer than {schema['maxLength']} characters")
        if "pattern" in schema and not _pattern(schema["pattern"]).search(value):
            errors.append(f"{path} has an invalid format ('{value[:40]}')")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            errors.append(f"{path} must be >= {schema['minimum']}")
        if "maximum" in schema and value > schema["maximum"]:
            errors.append(f"{path} must be <= {schema['maximum']}")
    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            errors.append(f"{path} needs at least {schema['minItems']} item(s)")
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            errors.append(f"{path} allows at most {schema['maxItems']} items")
        item_schema = schema.get("items")
        if isinstance(item_schema, dict):
            for i, item in enumerate(value):
                errors.extend(validate(item, item_schema, f"{path}[{i}]"))
    if isinstance(value, dict):
        props: dict[str, Any] = schema.get("properties", {})
        for key in schema.get("required", []):
            if key not in value:
                errors.append(f"{path}.{key} is required")
        if schema.get("additionalProperties") is False:
            for key in value:
                if key not in props:
                    errors.append(f"{path}.{key} is not a known field")
        for key, sub in props.items():
            if key in value:
                errors.extend(validate(value[key], sub, f"{path}.{key}"))
        if "minProperties" in schema and len(value) < schema["minProperties"]:
            errors.append(f"{path} needs at least {schema['minProperties']} field(s)")
    return errors
