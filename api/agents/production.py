"""Writer/Editor loop for one calendar item: draft, review, rewrite until it passes or rounds run out."""
import time
from typing import Callable

from . import editor, writer

MAX_ROUNDS = 3  # first draft + 2 rewrites, then a human takes over


def produce(item: dict, kit: dict, facts: list[dict], samples: list[str], goals: str,
            log: Callable[..., None] = lambda *a, **k: None,
            on_round: Callable[..., None] = lambda *a, **k: None) -> dict:
    """Returns {draft, review, rounds, first}. `log(agent, output, usage, latency_ms, prompt_version)` records a step;
    `on_round(draft, review, round, first)` lets the caller persist progress after every round."""
    draft = rev = first = None
    for rnd in range(1, MAX_ROUNDS + 1):
        t = time.perf_counter()
        draft, u = writer.write(item, kit, facts, samples, goals,
                                previous=draft if rnd > 1 else None, feedback=rev["notes"] if rev else None)
        log("writer", {"slot_id": item["slot_id"], "round": rnd, "title": draft.title}, u,
            int((time.perf_counter() - t) * 1000), writer.PROMPT_VERSION)
        t = time.perf_counter()
        rev, u = editor.review(draft, item, kit, facts, goals, samples)
        log("editor", {"slot_id": item["slot_id"], "round": rnd, **rev}, u,
            int((time.perf_counter() - t) * 1000), editor.PROMPT_VERSION)
        first = first or {"score": rev["score"], "scores": rev["scores"], "flags": rev["flags"]}
        on_round(draft, rev, rnd, first)
        if rev["passed"]:
            break
    return {"draft": draft, "review": rev, "rounds": rnd, "first": first}
