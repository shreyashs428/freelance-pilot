"""Round 15 (bug round 10): the final sweep — the suite runs the same whatever the shell exports."""

from __future__ import annotations

import os

import pytest

from app.config import Settings
from tests.conftest import make_settings


def test_conftest_removed_setting_variables_from_the_environment() -> None:
    # Popped once at collection time, so `app.main`'s import-time app and every Settings() start clean.
    assert not [name for name in Settings.model_fields if name.upper() in os.environ]


def test_make_settings_ignores_provider_keys_exported_in_the_shell(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-from-the-shell")
    monkeypatch.setenv("GEMINI_API_KEY", "gemini-from-the-shell")
    monkeypatch.setenv("EMBEDDINGS_PROVIDER", "voyage")
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("RAG_TOP_K", "2")
    s = make_settings()
    assert s.configured_providers() == []
    assert s.ai_enabled is False
    assert s.embeddings_provider == "auto" and s.gemini_api_key == ""
    assert s.is_dev and s.rag_top_k == 6
    # Overrides still win.
    assert make_settings(groq_api_key="g").configured_providers() == ["groq"]
