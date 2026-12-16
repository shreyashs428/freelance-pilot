"""Provider-neutral message format and the provider interface."""

from __future__ import annotations

import abc
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Literal, Union

Role = Literal["user", "assistant", "tool"]


@dataclass
class ToolCall:
    id: str
    name: str
    input: dict[str, Any]


@dataclass
class ToolResult:
    tool_call_id: str
    name: str
    content: str  # compact JSON string fed to the model
    is_error: bool = False


@dataclass
class ChatMessage:
    """One turn. `tool` turns carry every result of one assistant tool batch.

    `raw` keeps a provider's native content (e.g. Claude thinking blocks, Gemini thought
    signatures) so it can be replayed unchanged to the same provider within the loop.
    """

    role: Role
    content: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    tool_results: list[ToolResult] = field(default_factory=list)
    raw: dict[str, Any] = field(default_factory=dict)


@dataclass
class ToolSpec:
    name: str
    description: str
    parameters: dict[str, Any]


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    #: Prompt tokens served from the provider's prompt cache (Claude), for cost observability.
    cache_read_tokens: int = 0


StopReason = Literal["end", "tool_use", "max_tokens"]


@dataclass
class TextDelta:
    text: str


@dataclass
class TurnComplete:
    message: ChatMessage
    stop: StopReason
    usage: Usage = field(default_factory=Usage)


StreamChunk = Union[TextDelta, TurnComplete]


class Provider(abc.ABC):
    """A chat model with tool calling. Implementations raise `ProviderError` on failure."""

    name: str
    model: str
    label: str

    @abc.abstractmethod
    def stream_turn(
        self, system: str, messages: list[ChatMessage], tools: list[ToolSpec]
    ) -> AsyncIterator[StreamChunk]:
        """Yield `TextDelta`s, then exactly one `TurnComplete`."""

    @abc.abstractmethod
    async def complete_json(self, system: str, prompt: str) -> str:
        """One structured call; returns the raw model text, expected to hold a JSON object."""

    async def aclose(self) -> None:  # pragma: no cover - default no-op
        return None


LABELS = {"claude": "Claude", "groq": "Groq", "gemini": "Gemini"}
