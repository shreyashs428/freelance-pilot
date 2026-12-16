"""Service configuration, read from the environment and an optional `.env` file."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ProviderName = Literal["claude", "groq", "gemini"]

#: Order used when AI_PROVIDER=auto.
AUTO_ORDER: tuple[ProviderName, ...] = ("claude", "groq", "gemini")


class Settings(BaseSettings):
    """All tunables for the AI service. Every field maps to an UPPER_CASE env var."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # --- Providers ---------------------------------------------------------
    anthropic_api_key: str = ""
    claude_model: str = "claude-opus-5-5"
    #: Ask the Claude API to re-run a refused request on a fallback model server-side
    #: (beta `server-side-fallback-2026-07-01`, `fallbacks: "default"`).
    claude_server_fallback: bool = True
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-120b"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash"
    ai_provider: Literal["auto", "claude", "groq", "gemini"] = "auto"

    # --- Service -----------------------------------------------------------
    ai_service_key: str = ""
    backend_url: str = "http://localhost:3000/api"
    #: `development` allows an empty AI_SERVICE_KEY (with a warning); anything else rejects it.
    app_env: str = "development"
    log_level: str = "INFO"

    # --- Agent limits ------------------------------------------------------
    agent_max_steps: int = Field(default=8, ge=1, le=25)
    tool_timeout_seconds: float = 15.0
    provider_timeout_seconds: float = 120.0
    request_timeout_seconds: float = 300.0
    #: Largest request body accepted (bytes). The backend sends at most a conversation's recent history,
    #: so anything bigger is a bug or abuse and is answered with 413 before it is parsed.
    max_request_bytes: int = Field(default=2_000_000, ge=10_000, le=50_000_000)
    heartbeat_seconds: float = 15.0
    backend_timeout_seconds: float = 12.0

    # --- Knowledge base / RAG ---------------------------------------------
    rag_enabled: bool = True
    #: auto = Gemini embeddings if GEMINI_API_KEY, else Voyage if VOYAGE_API_KEY, else the local hashing embedder.
    embeddings_provider: Literal["auto", "gemini", "voyage", "local"] = "auto"
    gemini_embedding_model: str = "gemini-embedding-001"
    embedding_dimensions: int = Field(default=768, ge=64, le=3072)
    voyage_api_key: str = ""
    voyage_model: str = "voyage-3.5"
    rag_db_path: str = "./data/rag.sqlite"
    rag_top_k: int = Field(default=6, ge=1, le=20)
    rag_query_expansion: bool = True
    rag_rerank: Literal["auto", "llm", "heuristic", "off"] = "auto"
    rag_recency_half_life_days: float = Field(default=90.0, gt=0)
    rag_min_score: float = Field(default=0.3, ge=0.0, le=1.0)
    rag_context_tokens: int = Field(default=2400, ge=300, le=20000)
    rag_chunk_tokens: int = Field(default=350, ge=80, le=2000)
    rag_sync_throttle_seconds: float = Field(default=20.0, ge=0)
    rag_preretrieval_timeout_seconds: float = 12.0
    #: Retrieval result cache (0 disables). Entries are invalidated by any index change anyway.
    rag_cache_ttl_seconds: float = Field(default=180.0, ge=0)
    rag_cache_size: int = Field(default=512, ge=16, le=20000)

    # --- Agent intelligence --------------------------------------------------
    #: `auto` offers the model a relevant subset of tools per request (fewer tokens, better selection);
    #: `all` always offers every tool (maximal prompt-cache reuse).
    agent_tool_selection: Literal["auto", "all"] = "auto"
    agent_memory_enabled: bool = True
    agent_auto_title: bool = True
    agent_guardrails: bool = True

    @field_validator("ai_provider", "embeddings_provider", "rag_rerank", mode="before")
    @classmethod
    def _lower_provider(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("backend_url")
    @classmethod
    def _strip_slash(cls, value: str) -> str:
        return value.rstrip("/")

    # ----------------------------------------------------------------------
    def configured_providers(self) -> list[ProviderName]:
        """Providers that have a key, in fallback order (named provider first)."""
        keys: dict[ProviderName, str] = {
            "claude": self.anthropic_api_key,
            "groq": self.groq_api_key,
            "gemini": self.gemini_api_key,
        }
        order: list[ProviderName] = list(AUTO_ORDER)
        if self.ai_provider != "auto":
            order.remove(self.ai_provider)
            order.insert(0, self.ai_provider)
        return [name for name in order if keys[name].strip()]

    @property
    def ai_enabled(self) -> bool:
        return bool(self.configured_providers())

    @property
    def is_dev(self) -> bool:
        return self.app_env.strip().lower() in {"development", "dev", "local", "test"}

    def model_for(self, provider: ProviderName) -> str:
        return {"claude": self.claude_model, "groq": self.groq_model, "gemini": self.gemini_model}[provider]


@lru_cache
def get_settings() -> Settings:
    return Settings()
