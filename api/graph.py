"""Phase 0 hello-world flow: research -> checkpoint 1 (human) -> plan. Agents are stubs; real ones land in Phase 1-2."""
import time
from typing import TypedDict

from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .db import DB_URL, Session, Step


class RunState(TypedDict, total=False):
    run_id: str
    tenant_id: str
    brief: str
    research: dict
    approval: dict
    calendar: list


def logged(agent, fn):
    """Wrap an agent node so every call is stored as a Step row."""
    def node(state: RunState):
        t = time.perf_counter()
        out = fn(state)
        with Session() as s:
            s.add(Step(tenant_id=state["tenant_id"], run_id=state["run_id"], agent=agent,
                       input={"brief": state.get("brief")}, output=out,
                       latency_ms=int((time.perf_counter() - t) * 1000)))
            s.commit()
        return out
    return node


def research(state: RunState):
    note = state.get("approval", {}).get("note")
    return {"research": {"summary": f"Stub research for: {state['brief']}" + (f" (revised: {note})" if note else ""),
                         "claims": [{"text": "Example claim", "source_url": "https://example.com"}]}}


def checkpoint_research(state: RunState):
    # Pauses the run; the API resumes it with {"approved": bool, "note": str}
    return {"approval": interrupt({"checkpoint": "research", "research": state["research"]})}


def plan(state: RunState):
    return {"calendar": [{"day": d, "channel": c, "topic": f"Topic {d}"}
                         for d, c in [(1, "blog"), (3, "linkedin"), (5, "email")]]}


def build_graph(pool: ConnectionPool):
    g = StateGraph(RunState)
    g.add_node("research", logged("research", research))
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
