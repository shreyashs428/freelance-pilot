"""Round 11: every tool that changes data must tell the web app what to refresh.

The web app refreshes its cached lists after a successful tool result by looking the tool up in
`frontend/src/lib/tools.ts` (`TOOL_META[name].invalidates`). A write tool missing there (as
`merge_prospects` was) leaves the pipeline showing a prospect the copilot just merged away.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from app.tools import REGISTRY

TOOLS_TS = Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib" / "tools.ts"


def _tool_meta() -> dict[str, str]:
    text = TOOLS_TS.read_text(encoding="utf-8")
    body = text[text.index("export const TOOL_META") :]
    body = body[: body.index("\n}\n")]
    entries: dict[str, str] = {}
    # Each entry starts on a line indented by two spaces: `  name: ...` and runs until the next one.
    starts = list(re.finditer(r"^  ([a-z_]+): ", body, re.M))
    for i, m in enumerate(starts):
        end = starts[i + 1].start() if i + 1 < len(starts) else len(body)
        entries[m.group(1)] = body[m.start() : end]
    return entries


@pytest.mark.skipif(not TOOLS_TS.exists(), reason="web app sources not present")
def test_every_write_and_confirm_tool_refreshes_the_web_app() -> None:
    meta = _tool_meta()
    writes = sorted(name for name, tool in REGISTRY.items() if tool.kind in ("write", "confirm"))
    missing = [name for name in writes if name not in meta]
    assert not missing, f"tools without an entry in frontend/src/lib/tools.ts: {missing}"
    silent = [name for name in writes if "invalidates:" not in meta[name]]
    assert not silent, f"write tools that refresh nothing in the web app: {silent}"


@pytest.mark.skipif(not TOOLS_TS.exists(), reason="web app sources not present")
def test_every_tool_has_a_label_in_the_web_app() -> None:
    meta = _tool_meta()
    assert sorted(set(REGISTRY) - set(meta)) == []
