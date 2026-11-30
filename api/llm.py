"""One place for Claude calls: model choice, structured output, refusal fallback, cost."""
from functools import cache
from typing import TypeVar

import anthropic
from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)

# Design doc: strong model for reasoning/writing, cheaper model for extraction.
STRONG = "claude-opus-5-5"
CHEAP = "claude-haiku-5-5"
PRICE = {STRONG: (4.00, 20.00), CHEAP: (0.10, 0.50)}  # USD per 1M input / output tokens


@cache
def client() -> anthropic.Anthropic:
    return anthropic.Anthropic()  # reads ANTHROPIC_API_KEY (or an `ant auth login` profile)


class Usage(BaseModel):
    tokens: int = 0
    cost_usd: float = 0.0

    def __add__(self, other: "Usage") -> "Usage":
        return Usage(tokens=self.tokens + other.tokens, cost_usd=self.cost_usd + other.cost_usd)


def parse(schema: type[T], system: str, prompt: str, model: str = STRONG, effort: str = "medium") -> tuple[T, Usage]:
    """Structured call: returns a validated `schema` instance plus token/cost usage."""
    extra = {}
    if model == STRONG:  # server-side refusal fallback (not available on Haiku)
        extra = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
    r = client().beta.messages.parse(
        model=model,
        max_tokens=16000,
        system=system,
        messages=[{"role": "user", "content": prompt}],
        output_format=schema,
        output_config={"effort": effort},
        **extra,
    )
    if r.stop_reason == "refusal":
        raise RuntimeError(f"model refused: {r.stop_details}")
    if r.stop_reason == "max_tokens":
        raise RuntimeError("output hit max_tokens")
    inp, out = PRICE.get(r.model, PRICE[model])
    # ponytail: ignores cache-read discounts; fine until prompt caching is added
    usage = Usage(tokens=r.usage.input_tokens + r.usage.output_tokens,
                  cost_usd=(r.usage.input_tokens * inp + r.usage.output_tokens * out) / 1e6)
    return r.parsed_output, usage
