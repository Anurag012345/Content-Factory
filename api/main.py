from contextlib import asynccontextmanager

from fastapi import BackgroundTasks, FastAPI, HTTPException
from langgraph.types import Command
from pydantic import BaseModel
from sqlalchemy import select

from .db import Approval, Campaign, Run, Session, Step, Workspace, init_db
from .graph import build_graph, open_pool

S = {}  # app singletons: tenant, graph, pool


@asynccontextmanager
async def lifespan(app):
    S["tenant"] = init_db()  # ponytail: single demo tenant until auth lands (Phase 4)
    S["pool"] = open_pool()
    S["graph"] = build_graph(S["pool"])
    yield
    S["pool"].close()


app = FastAPI(title="Content Factory API", lifespan=lifespan)


class NewRun(BaseModel):
    brief: str


class Decision(BaseModel):
    approved: bool
    note: str = ""


def cfg(run_id):
    return {"configurable": {"thread_id": run_id}}


def advance(run_id: str, payload):
    """Run the graph until it pauses or ends, then record the status."""
    # ponytail: in-process background task; a crash mid-step leaves status=running. Move to a worker queue in Phase 4.
    try:
        S["graph"].invoke(payload, cfg(run_id))
        status = "waiting" if S["graph"].get_state(cfg(run_id)).next else "done"
    except Exception:
        status = "failed"
        raise
    finally:
        with Session() as s:
            s.get(Run, run_id).status = status
            s.commit()


def get_run(s, run_id) -> Run:
    run = s.get(Run, run_id)
    if not run or run.tenant_id != S["tenant"]:
        raise HTTPException(404, "run not found")
    return run


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/runs")
def list_runs():
    with Session() as s:
        runs = s.scalars(select(Run).where(Run.tenant_id == S["tenant"]).order_by(Run.created_at.desc()).limit(20))
        return [{"id": r.id, "status": r.status, "created_at": r.created_at} for r in runs]


@app.post("/api/runs")
def start_run(body: NewRun, bg: BackgroundTasks):
    with Session() as s:
        ws = s.scalar(select(Workspace).where(Workspace.tenant_id == S["tenant"]))
        camp = Campaign(tenant_id=S["tenant"], workspace_id=ws.id, brief={"text": body.brief})
        s.add(camp)
        s.flush()
        run = Run(tenant_id=S["tenant"], campaign_id=camp.id)
        s.add(run)
        s.commit()
    bg.add_task(advance, run.id, {"run_id": run.id, "tenant_id": S["tenant"], "brief": body.brief})
    return {"id": run.id, "status": run.status}


@app.get("/api/runs/{run_id}")
def read_run(run_id: str):
    with Session() as s:
        run = get_run(s, run_id)
        steps = s.scalars(select(Step).where(Step.run_id == run_id).order_by(Step.created_at))
        steps = [{"agent": st.agent, "output": st.output, "latency_ms": st.latency_ms, "at": st.created_at} for st in steps]
    snap = S["graph"].get_state(cfg(run_id))
    pending = [i.value for t in snap.tasks for i in t.interrupts]
    return {"id": run.id, "status": run.status, "next": list(snap.next), "pending": pending,
            "state": snap.values, "steps": steps}


@app.post("/api/runs/{run_id}/resume")
def resume_run(run_id: str, d: Decision, bg: BackgroundTasks):
    with Session() as s:
        run = get_run(s, run_id)
        if run.status != "waiting":
            raise HTTPException(409, f"run is {run.status}, not waiting")
        checkpoint = S["graph"].get_state(cfg(run_id)).tasks[0].interrupts[0].value["checkpoint"]
        s.add(Approval(tenant_id=run.tenant_id, run_id=run_id, checkpoint=checkpoint, approved=d.approved, note=d.note))
        run.status = "running"
        s.commit()
    bg.add_task(advance, run_id, Command(resume=d.model_dump()))
    return {"id": run_id, "status": "running"}
