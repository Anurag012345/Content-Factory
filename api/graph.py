"""Run flow: research -> checkpoint 1 (human) -> plan. Strategist is still a stub until Phase 2."""
import time
from typing import TypedDict

from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .agents import research as research_agent
from .db import DB_URL, Session, Step
from .llm import Usage


class RunState(TypedDict, total=False):
    run_id: str
    tenant_id: str
    brief: dict  # {niche, goals, channels, competitors}
    brand_kit: dict
    research: dict
    approval: dict  # {approved, note, rejected_ids}
    calendar: list


def logged(agent, fn, prompt_version="v0"):
    """Wrap an agent node `fn(state) -> (update, Usage)` so every call is stored as a Step row."""
    def node(state: RunState):
        t = time.perf_counter()
        out, usage = fn(state)
        with Session() as s:
            s.add(Step(tenant_id=state["tenant_id"], run_id=state["run_id"], agent=agent,
                       input={"brief": state.get("brief"), "note": state.get("approval", {}).get("note")},
                       output=out, tokens=usage.tokens, cost_usd=usage.cost_usd, prompt_version=prompt_version,
                       latency_ms=int((time.perf_counter() - t) * 1000)))
            s.commit()
        return out
    return node


def research(state: RunState):
    brief = dict(state["brief"])
    if note := state.get("approval", {}).get("note"):  # re-run after a rejection
        brief["goals"] += f" (reviewer feedback on the previous research: {note})"
    out, usage = research_agent.run(brief, state.get("brand_kit", {}))
    return {"research": out}, usage


def checkpoint_research(state: RunState):
    # Pauses the run; the API resumes it with {"approved": bool, "note": str, "rejected_ids": [int]}
    d = interrupt({"checkpoint": "research", "research": state["research"]})
    if not d.get("approved"):
        return {"approval": d}
    rejected = set(d.get("rejected_ids", []))
    kept = [c for c in state["research"]["claims"] if c["id"] not in rejected]
    return {"approval": d, "research": {**state["research"], "claims": kept}}


def plan(state: RunState):
    # ponytail: stub calendar from accepted claims; real Strategist agent lands in Phase 2
    topics = [c for c in state["research"]["claims"] if c["kind"] != "keyword"]
    channels = state["brief"]["channels"]
    cal = [{"day": 1 + i * 3, "channel": channels[i % len(channels)], "topic": c["text"]} for i, c in enumerate(topics)]
    return {"calendar": cal}, Usage()


def build_graph(pool: ConnectionPool):
    g = StateGraph(RunState)
    g.add_node("research", logged("research", research, research_agent.PROMPT_VERSION))
    g.add_node("checkpoint_research", checkpoint_research)
    g.add_node("plan", logged("strategist", plan))
    g.add_edge(START, "research")
    g.add_edge("research", "checkpoint_research")
    # rejected -> re-run research with the reviewer's note
    g.add_conditional_edges("checkpoint_research", lambda s: "plan" if s["approval"].get("approved") else "research")
    g.add_edge("plan", END)
    saver = PostgresSaver(pool)
    saver.setup()
    return g.compile(checkpointer=saver)


def open_pool() -> ConnectionPool:
    return ConnectionPool(DB_URL, kwargs={"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row}, open=True)
