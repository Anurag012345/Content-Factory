"""Run flow:
research -> checkpoint 1 (human) -> strategist -> checkpoint 2 (human) -> prepare -> produce_item x N (parallel)
Rejecting at a checkpoint re-runs the agent before it with the reviewer's note."""
import operator
import os
import time
import uuid
from datetime import date, datetime, timezone
from typing import Annotated, TypedDict

from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Send, interrupt
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from sqlalchemy import func, select

from .agents import editor, production, writer
from .agents import research as research_agent
from .agents import strategist as strategist_agent
from .db import DB_URL, BrandSample, Campaign, ContentItem, Run, Session, Step
from .llm import Usage, embed


class RunState(TypedDict, total=False):
    run_id: str
    tenant_id: str
    workspace_id: str
    brief: dict  # {niche, goals, channels, competitors, start_date, frequency}
    brand_kit: dict
    research: dict
    research_review: dict  # {approved, note, rejected_ids}
    calendar: list
    calendar_review: dict
    production: list  # one payload per item for produce_item
    produced: Annotated[list, operator.add]  # parallel produce_item branches append here


def log_step(state, agent, output, usage: Usage, latency_ms: int, prompt_version="v0", input=None):
    with Session() as s:
        s.add(Step(tenant_id=state["tenant_id"], run_id=state["run_id"], agent=agent, input=input or {},
                   output=output, tokens=usage.tokens, cost_usd=usage.cost_usd, prompt_version=prompt_version,
                   latency_ms=latency_ms))
        s.commit()


# Spend caps. Tokens matter on the local model (time, GPU); dollars matter on Claude. Checked before every agent call.
RUN_TOKENS = int(os.getenv("RUN_TOKEN_CAP", "300000"))  # a 16-post run used about 31k
RUN_USD = float(os.getenv("RUN_COST_CAP_USD", "10"))
MONTH_TOKENS = int(os.getenv("WORKSPACE_MONTHLY_TOKEN_CAP", "3000000"))
MONTH_USD = float(os.getenv("WORKSPACE_MONTHLY_COST_CAP_USD", "100"))


class OverBudget(RuntimeError):
    pass


def over_budget(run_id: str | None = None, ws_id: str | None = None) -> str | None:
    """Why this run (or a new run for ws_id) may not spend more, or None. Covers the run and its workspace's spend
    this calendar month."""
    with Session() as s:
        ws_id = ws_id or s.scalar(select(Campaign.workspace_id).join(Run, Run.campaign_id == Campaign.id)
                                  .where(Run.id == run_id))
        spent = select(func.coalesce(func.sum(Step.tokens), 0), func.coalesce(func.sum(Step.cost_usd), 0))
        run_tok, run_usd = s.execute(spent.where(Step.run_id == run_id)).one()
        month = datetime.now(timezone.utc).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        ws_tok, ws_usd = s.execute(spent.join(Run, Run.id == Step.run_id).join(Campaign, Campaign.id == Run.campaign_id)
                                   .where(Campaign.workspace_id == ws_id, Step.created_at >= month)).one()
    for used, cap, what in [(run_tok, RUN_TOKENS, "run token"), (run_usd, RUN_USD, "run cost"),
                            (ws_tok, MONTH_TOKENS, "client's monthly token"), (ws_usd, MONTH_USD, "client's monthly cost")]:
        if used >= cap:
            return f"{what} cap reached ({used:g} of {cap:g})"
    return None


def guard(run_id: str):
    if why := over_budget(run_id):
        raise OverBudget(why)


def logged(agent, fn, prompt_version="v0"):
    """Wrap an agent node `fn(state) -> (update, Usage)` so every call is stored as a Step row."""
    def node(state: RunState):
        guard(state["run_id"])
        t = time.perf_counter()
        out, usage = fn(state)
        log_step(state, agent, out, usage, int((time.perf_counter() - t) * 1000), prompt_version,
                 input={"brief": state.get("brief")})
        return out
    return node


def review_checkpoint(name: str, key: str, ids_key: str):
    """Human checkpoint: pause with state[key]; on approval drop the items the reviewer unticked."""
    def node(state: RunState):
        payload = state[key]
        d = interrupt({"checkpoint": name, key: payload})
        update = {f"{name}_review": d}
        if d.get("approved"):
            rejected = set(d.get("rejected_ids", []))
            if key == "research":
                update[key] = {**payload, "claims": [c for c in payload["claims"] if c["id"] not in rejected]}
            else:
                update[key] = [x for x in payload if x[ids_key] not in rejected]
        return update
    return node


def research(state: RunState):
    brief = dict(state["brief"])
    if note := state.get("research_review", {}).get("note"):  # re-run after a rejection
        brief["goals"] += f" (reviewer feedback on the previous research: {note})"
    out, usage = research_agent.run(brief, state.get("brand_kit", {}))
    return {"research": out}, usage


def strategist(state: RunState):
    note = state.get("calendar_review", {}).get("note", "")
    items, usage = strategist_agent.run(state["brief"], state["brand_kit"], state["research"]["claims"], note)
    return {"calendar": items}, usage


def prepare(state: RunState):
    """Gather what each Writer call needs. All query embeddings go in one batch so Ollama swaps models once."""
    claims = {c["id"]: c for c in state["research"]["claims"] if c["kind"] != "keyword"}
    vectors = embed([f'{i["topic"]}. {i["angle"]}' for i in state["calendar"]], "query")
    payloads = []
    with Session() as s:
        for item, v in zip(state["calendar"], vectors):
            samples = s.scalars(select(BrandSample.body)
                                .where(BrandSample.workspace_id == state["workspace_id"],
                                       BrandSample.tenant_id == state["tenant_id"],
                                       BrandSample.embedding.is_not(None))
                                .order_by(BrandSample.embedding.cosine_distance(v)).limit(3)).all()
            facts = [claims[i] for i in item["claim_ids"] if i in claims] or list(claims.values())[:5]
            payloads.append({"run_id": state["run_id"], "tenant_id": state["tenant_id"], "item": item,
                             "kit": state["brand_kit"], "facts": facts, "samples": samples,
                             "goals": state["brief"]["goals"]})
    return {"production": payloads}


def item_id(run_id: str, slot_id: int) -> str:
    """Deterministic, so a retried branch updates its row instead of adding a second one."""
    return uuid.uuid5(uuid.NAMESPACE_URL, f"{run_id}/{slot_id}").hex


def produce_item(p: dict):
    item, iid = p["item"], item_id(p["run_id"], p["item"]["slot_id"])
    guard(p["run_id"])
    with Session() as s:
        s.merge(ContentItem(id=iid, tenant_id=p["tenant_id"], run_id=p["run_id"], slot_id=item["slot_id"],
                            publish_on=date.fromisoformat(item["date"]), channel=item["channel"], title=item["title"],
                            plan={k: item[k] for k in ("topic", "angle", "keyword", "claim_ids")}, status="draft"))
        s.commit()

    def on_round(draft, rev, rnd, first):
        with Session() as s:
            row = s.get(ContentItem, iid)
            row.title, row.body, row.score, row.version = draft.title, draft.body, rev["score"], rnd
            row.editor = {**rev, "first": first, "rounds": rnd}
            s.commit()

    out = production.produce(item, p["kit"], p["facts"], p["samples"], p["goals"],
                             log=lambda *a: log_step(p, *a), on_round=on_round)
    with Session() as s:
        s.get(ContentItem, iid).status = "in_review"  # passed or not, a human looks next (Phase 3 queue)
        s.commit()
    return {"produced": [{"slot_id": item["slot_id"], "item_id": iid, "score": out["review"]["score"],
                          "passed": out["review"]["passed"], "rounds": out["rounds"]}]}


def rewrite_item(p: dict, iid: str, note: str):
    """One Writer + Editor round a human asked for (the queue's "rewrite"). The old text goes to history."""
    error = None
    try:
        with Session() as s:
            row = s.get(ContentItem, iid)
            prev = writer.Draft(title=row.title, body=row.body)
            feedback = ([note] if note else []) + row.editor.get("notes", [])
        t = time.perf_counter()
        draft, u = writer.write(p["item"], p["kit"], p["facts"], p["samples"], p["goals"], previous=prev, feedback=feedback)
        log_step(p, "writer", {"slot_id": p["item"]["slot_id"], "rewrite": True, "title": draft.title}, u,
                 int((time.perf_counter() - t) * 1000), writer.PROMPT_VERSION, input={"note": note})
        t = time.perf_counter()
        rev, u = editor.review(draft, p["item"], p["kit"], p["facts"], p["goals"], p["samples"])
        log_step(p, "editor", {"slot_id": p["item"]["slot_id"], "rewrite": True, **rev}, u,
                 int((time.perf_counter() - t) * 1000), editor.PROMPT_VERSION)
        with Session() as s:
            row = s.get(ContentItem, iid)
            row.keep_version("agents")
            row.title, row.body, row.score = draft.title, draft.body, rev["score"]
            row.editor = {**rev, "first": row.editor.get("first"), "rounds": row.editor.get("rounds", 0) + 1}
            s.commit()
    except Exception as e:
        error = f"rewrite failed, text unchanged: {type(e).__name__}: {e}"[:500]
        raise
    finally:  # back to the queue either way, with the reason if the model call failed
        with Session() as s:
            row = s.get(ContentItem, iid)
            row.status = "in_review"
            row.editor = {**row.editor, "rewrite_error": error}
            s.commit()


def fan_out(state: RunState):
    return [Send("produce_item", p) for p in state["production"]] or END


def build_graph(pool: ConnectionPool):
    g = StateGraph(RunState)
    g.add_node("research", logged("research", research, research_agent.PROMPT_VERSION))
    g.add_node("checkpoint_research", review_checkpoint("research", "research", "id"))
    g.add_node("strategist", logged("strategist", strategist, strategist_agent.PROMPT_VERSION))
    g.add_node("checkpoint_calendar", review_checkpoint("calendar", "calendar", "slot_id"))
    g.add_node("prepare", prepare)
    g.add_node("produce_item", produce_item)
    g.add_edge(START, "research")
    g.add_edge("research", "checkpoint_research")
    g.add_conditional_edges("checkpoint_research",
                            lambda s: "strategist" if s["research_review"].get("approved") else "research")
    g.add_edge("strategist", "checkpoint_calendar")
    g.add_conditional_edges("checkpoint_calendar",
                            lambda s: "prepare" if s["calendar_review"].get("approved") else "strategist")
    g.add_conditional_edges("prepare", fan_out, ["produce_item", END])
    g.add_edge("produce_item", END)
    saver = PostgresSaver(pool)
    saver.setup()
    return g.compile(checkpointer=saver)


def open_pool() -> ConnectionPool:
    return ConnectionPool(DB_URL, kwargs={"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row}, open=True)
