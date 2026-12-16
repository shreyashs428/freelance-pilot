from __future__ import annotations

import pytest

from app.jsonutil import extract_json_object


@pytest.mark.parametrize("text,expected", [
    ('{"a": 1}', {"a": 1}),
    ('Sure! Here it is:\n```json\n{"a": 1, "b": [1,2]}\n```\nHope that helps.', {"a": 1, "b": [1, 2]}),
    ('Result: {"summary": "uses {braces} inside", "n": 2} trailing', {"summary": "uses {braces} inside", "n": 2}),
    ('{"a": 1,}', {"a": 1}),
    ('{"a": [1, 2,],}', {"a": [1, 2]}),
    ('noise {not json} then {"ok": true}', {"ok": True}),
    ('{"quote": "he said \\"hi\\" {x}"}', {"quote": 'he said "hi" {x}'}),
    ('```\n{"nested": {"deep": {"x": 1}}}\n```', {"nested": {"deep": {"x": 1}}}),
])
def test_extracts_first_object_from_messy_text(text: str, expected: dict) -> None:
    assert extract_json_object(text) == expected


@pytest.mark.parametrize("text", ["", "   ", "no json here", "[1, 2, 3]", '{"unterminated": '])
def test_raises_when_no_object(text: str) -> None:
    with pytest.raises(ValueError):
        extract_json_object(text)
