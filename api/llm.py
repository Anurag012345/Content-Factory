"""One place for LLM calls: provider, model choice, structured output, cost.

LLM_PROVIDER=ollama (default): local model via Ollama, free.
LLM_PROVIDER=anthropic: Claude via the Anthropic API (needs ANTHROPIC_API_KEY).
"""
import os
from functools import cache
from typing import TypeVar

import httpx
from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)

PROVIDER = os.getenv("LLM_PROVIDER", "ollama")
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen3:8b")
NUM_CTX = int(os.getenv("OLLAMA_NUM_CTX", "16384"))  # 16k fits fully on an 8 GB GPU with qwen3:8b

# Design doc: strong model for reasoning/writing, cheaper model for extraction.
# ponytail: one local model for both roles; split when a second local model earns its VRAM
if PROVIDER == "anthropic":
    STRONG, CHEAP = "claude-opus-5-5", "claude-haiku-5-5"
else:
    STRONG = CHEAP = OLLAMA_MODEL
PRICE = {"claude-opus-5-5": (4.00, 20.00), "claude-haiku-5-5": (0.10, 0.50)}  # USD per 1M input / output tokens


class Usage(BaseModel):
    tokens: int = 0
    cost_usd: float = 0.0

    def __add__(self, other: "Usage") -> "Usage":
        return Usage(tokens=self.tokens + other.tokens, cost_usd=self.cost_usd + other.cost_usd)


def parse(schema: type[T], system: str, prompt: str, model: str = STRONG, effort: str = "medium") -> tuple[T, Usage]:
    """Structured call: returns a validated `schema` instance plus token/cost usage."""
    if PROVIDER == "anthropic":
        return _parse_claude(schema, system, prompt, model, effort)
    return _parse_ollama(schema, system, prompt, model)


MAX_OUTPUT = int(os.getenv("OLLAMA_MAX_OUTPUT", "4096"))  # longest real output (900-word blog) is ~1.5k


def _parse_ollama(schema, system, prompt, model):
    r = httpx.post(f"{OLLAMA_URL}/api/chat", timeout=600, json={
        "model": model,
        "stream": False,
        "think": False,  # qwen3 thinking costs minutes on this GPU; the schema does the structuring
        "format": schema.model_json_schema(),  # Ollama constrains decoding to this JSON schema
        "options": {"num_ctx": NUM_CTX, "temperature": 0, "num_predict": MAX_OUTPUT},
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
    })
    r.raise_for_status()
    d = r.json()
    # Ollama silently drops the start of a prompt that does not fit; fail loudly instead
    if d.get("done_reason") == "length" and d.get("eval_count", 0) >= MAX_OUTPUT:
        raise RuntimeError(f"model output hit the {MAX_OUTPUT}-token cap (likely a repetition loop); "
                           f"it ended: {d['message']['content'][-300:]!r}")
    if d.get("prompt_eval_count", 0) + d.get("eval_count", 0) >= NUM_CTX or d.get("done_reason") == "length":
        raise RuntimeError(f"prompt plus output exceed the {NUM_CTX}-token context; raise OLLAMA_NUM_CTX or shorten the input")
    usage = Usage(tokens=d.get("prompt_eval_count", 0) + d.get("eval_count", 0))
    return schema.model_validate_json(d["message"]["content"]), usage


EMBED_MODEL = os.getenv("EMBED_MODEL", "nomic-embed-text")  # 768 dims; local for both providers


def embed(texts: list[str], kind: str) -> list[list[float]]:
    """Embed texts in one call. kind = "document" (stored samples) or "query" (what to search for);
    nomic-embed-text expects that task prefix."""
    if not texts:
        return []
    r = httpx.post(f"{OLLAMA_URL}/api/embed", timeout=300,
                   json={"model": EMBED_MODEL, "input": [f"search_{kind}: {t}" for t in texts]})
    r.raise_for_status()
    return r.json()["embeddings"]


@cache
def _claude():
    import anthropic

    return anthropic.Anthropic()  # reads ANTHROPIC_API_KEY (or an `ant auth login` profile)


def _parse_claude(schema, system, prompt, model, effort):
    extra = {}
    if model == "claude-opus-5-5":  # server-side refusal fallback (not available on Haiku)
        extra = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
    r = _claude().beta.messages.parse(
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
