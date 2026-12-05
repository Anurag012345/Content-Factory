import os
from collections import defaultdict
from contextvars import ContextVar
import threading
from contextlib import asynccontextmanager
from datetime import date, datetime, time, timedelta, timezone
from typing import Annotated, Literal

from fastapi import BackgroundTasks, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from langgraph.types import Command
from pydantic import BaseModel, Field, HttpUrl
from sqlalchemy import func, select, update

from . import keys, metrics, publisher
from .agents import brand, editor
from .agents.web import check_public_url
from .db import (Approval, BrandKit, BrandSample, Campaign, ChannelConnection, ContentItem, Run, Session, Step,
                 Workspace, init_db)
from .graph import build_graph, open_pool, over_budget, rewrite_item
from .llm import embed

S = {}  # app singletons: graph, pool
TENANT: ContextVar[str] = ContextVar("tenant")  # set per request from the API key; unset = fail closed
# Items drafted at once. One local GPU serialises requests anyway; more just queues inside Ollama.
CONCURRENCY = int(os.getenv("PRODUCE_CONCURRENCY", "1"))
MAX_RERUNS = 3  # rejections per checkpoint per run; after that a human approves, trims or starts over
MAX_REWRITES = 3  # human-requested rewrites per post; after that a human edits it
POLL_SECONDS = int(os.getenv("PUBLISH_POLL_SECONDS", "30"))  # 0 = no poller (tests call publish_due directly)
PUBLISH_AT = time(9, 0, tzinfo=timezone.utc)  # ponytail: one posting time for every client; per-workspace timezone later


def poll(stop: threading.Event):
    while not stop.wait(POLL_SECONDS):
        try:
            publisher.publish_due()
        except Exception as e:  # keep polling; each item records its own publish error
            print(f"publisher tick failed: {type(e).__name__}: {e}")


@asynccontextmanager
async def lifespan(app):
    init_db()
    S["pool"] = open_pool()
    S["graph"] = build_graph(S["pool"])
    # ponytail: assumes one API process; anything still "publishing" at boot was cut off mid-send
    with Session() as s:
        s.execute(update(ContentItem).where(ContentItem.status == "publishing").values(
            status="failed", publish_error="interrupted by an API restart; check the channel before re-approving"))
        s.commit()
    stop = threading.Event()
    if POLL_SECONDS:
        threading.Thread(target=poll, args=(stop,), daemon=True).start()
    yield
    stop.set()
    S["pool"].close()


app = FastAPI(title="Content Factory API", lifespan=lifespan)


@app.middleware("http")
async def authenticate(request: Request, call_next):
    """Every /api route except health needs `Authorization: Bearer <agency key>`; the key decides the tenant."""
    if request.url.path.startswith("/api/") and request.url.path != "/api/health":
        tenant = keys.tenant_for(request.headers.get("authorization", "").removeprefix("Bearer ").strip())
        if not tenant:
            return JSONResponse({"detail": "missing or unknown API key"}, status_code=401)
        TENANT.set(tenant)
    return await call_next(request)


# ---------- schemas ----------

class NewWorkspace(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    url: HttpUrl | None = None
    samples: list[str] = Field(default=[], max_length=20)


class BrandKitIn(BaseModel):
    voice: str
    audience: str
    topics: list[str] = []
    banned_words: list[str] = []
    dos: list[str] = []
    donts: list[str] = []


class Brief(BaseModel):
    niche: str = Field(min_length=1)
    goals: str = Field(min_length=1)
    channels: list[Literal["blog", "linkedin", "email"]] = Field(default=["blog", "linkedin", "email"], min_length=1)
    competitors: list[str] = Field(default=[], max_length=5)
    start_date: date = Field(default_factory=lambda: date.today() + timedelta(days=1))
    frequency: dict[str, Annotated[int, Field(ge=1, le=30)]] = {}  # posts per month per channel; defaults in strategist


class NewRun(BaseModel):
    workspace_id: str
    brief: Brief


class ItemAction(BaseModel):
    action: Literal["edit", "approve", "reject", "rewrite"]
    title: str | None = Field(default=None, max_length=300)
    body: str | None = Field(default=None, max_length=50_000)
    note: str = Field(default="", max_length=2000)  # reason, or instructions for a rewrite


class Connection(BaseModel):
    url: HttpUrl  # webhook that receives {channel, title, body, date, item_id, version}
    token: str = Field(default="", max_length=4000)  # sent as a Bearer header


class Decision(BaseModel):
    approved: bool
    note: str = ""
    rejected_ids: list[int] = []


# ---------- helpers ----------

def cfg(run_id):
    return {"configurable": {"thread_id": run_id}}


def owned(s, model, id_, lock=False):
    """Fetch a row of this tenant or 404 (the one tenant check every route goes through).
    lock=True holds the row (SELECT ... FOR UPDATE) until commit, so the publisher cannot claim it mid-change."""
    row = s.get(model, id_, with_for_update=lock)
    if not row or row.tenant_id != TENANT.get():
        raise HTTPException(404, f"{model.__name__.lower()} not found")
    return row


def kit_dict(k: BrandKit) -> dict:
    return {"voice": k.voice, "audience": k.audience, **k.rules,
            "confirmed_at": k.confirmed_at and k.confirmed_at.isoformat()}


def advance(run_id: str, payload):
    """Run the graph until it pauses or ends, then record the status."""
    # ponytail: in-process background task; a crash mid-step leaves status=running. Move to a worker queue in Phase 4.
    status, error = "failed", None
    try:
        S["graph"].invoke(payload, {**cfg(run_id), "max_concurrency": CONCURRENCY})
        status = "waiting" if S["graph"].get_state(cfg(run_id)).next else "done"
    except Exception as e:
        error = f"{type(e).__name__}: {e}"[:2000]
        raise
    finally:
        with Session() as s:
            run = s.get(Run, run_id)
            run.status, run.error = status, error
            s.commit()


# ---------- routes ----------

@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/workspaces")
def list_workspaces():
    with Session() as s:
        rows = s.execute(select(Workspace, BrandKit).join(BrandKit, BrandKit.workspace_id == Workspace.id)
                         .where(Workspace.tenant_id == TENANT.get()).order_by(Workspace.created_at.desc()))
        return [{"id": w.id, "name": w.name, "url": w.url, "brand_kit": kit_dict(k)} for w, k in rows]


@app.post("/api/workspaces")
def create_workspace(body: NewWorkspace):
    """Create a client workspace and extract a draft brand kit (unconfirmed) from its site and samples."""
    url = str(body.url) if body.url else ""
    try:
        draft, _ = brand.extract(url, body.samples)
        vectors = embed(body.samples, "document")  # the Writer retrieves similar samples later
    except Exception as e:
        raise HTTPException(502, f"brand kit extraction failed: {type(e).__name__}: {e}")
    with Session() as s:
        ws = Workspace(tenant_id=TENANT.get(), name=body.name, url=url)
        s.add(ws)
        s.flush()
        kit = BrandKit(tenant_id=TENANT.get(), workspace_id=ws.id, voice=draft.voice, audience=draft.audience,
                       rules=draft.model_dump(exclude={"voice", "audience"}))
        s.add(kit)
        s.add_all(BrandSample(tenant_id=TENANT.get(), workspace_id=ws.id, body=t, embedding=v)
                  for t, v in zip(body.samples, vectors))
        s.commit()
        return {"id": ws.id, "name": ws.name, "url": url, "brand_kit": kit_dict(kit)}


@app.put("/api/workspaces/{ws_id}/brand-kit")
def confirm_brand_kit(ws_id: str, body: BrandKitIn):
    """Save the human-edited brand kit and mark it confirmed."""
    with Session() as s:
        owned(s, Workspace, ws_id)
        kit = s.scalar(select(BrandKit).where(BrandKit.workspace_id == ws_id))
        kit.voice, kit.audience = body.voice, body.audience
        kit.rules = body.model_dump(exclude={"voice", "audience"})
        kit.confirmed_at = datetime.now(timezone.utc)
        s.commit()
        return kit_dict(kit)


@app.get("/api/workspaces/{ws_id}/connections")
def list_connections(ws_id: str):
    with Session() as s:
        owned(s, Workspace, ws_id)
        rows = s.scalars(select(ChannelConnection).where(ChannelConnection.workspace_id == ws_id))
        return [{"channel": c.channel, "created_at": c.created_at} for c in rows]  # never the URL or token


@app.put("/api/workspaces/{ws_id}/connections/{channel}")
def save_connection(ws_id: str, channel: Literal["blog", "linkedin", "email"], body: Connection):
    with Session() as s:
        owned(s, Workspace, ws_id)
        try:
            check_public_url(str(body.url))
        except ValueError as e:
            raise HTTPException(400, str(e))
        conn = s.scalar(select(ChannelConnection).where(ChannelConnection.workspace_id == ws_id,
                                                        ChannelConnection.channel == channel))
        if not conn:
            conn = ChannelConnection(tenant_id=TENANT.get(), workspace_id=ws_id, channel=channel)
            s.add(conn)
        conn.token_encrypted = publisher.seal(str(body.url), body.token)
        s.commit()
        return {"channel": channel, "created_at": conn.created_at}


def production_payload(run_id: str, slot_id: int) -> dict:
    """What the Writer and Editor saw for this item (facts, samples, kit), from the run's graph state."""
    return next(p for p in S["graph"].get_state(cfg(run_id)).values["production"] if p["item"]["slot_id"] == slot_id)


# action -> statuses it is allowed from. draft = agents still writing; publishing and published are final.
ALLOWED = {"edit": {"in_review", "rejected", "scheduled", "failed"}, "approve": {"in_review", "failed"},
           "reject": {"in_review", "scheduled", "failed"}, "rewrite": {"in_review", "rejected", "failed"}}


@app.post("/api/items/{item_id}")
def act_on_item(item_id: str, a: ItemAction, bg: BackgroundTasks):
    """The approval queue: edit, approve (schedules it), reject, or ask the agents to rewrite."""
    with Session() as s:
        item = owned(s, ContentItem, item_id, lock=True)
        if item.status not in ALLOWED[a.action]:
            raise HTTPException(409, f"cannot {a.action} an item that is {item.status}")
        if a.action == "edit":
            if a.body is None and a.title is None:
                raise HTTPException(422, "edit needs a title or body")
            p = production_payload(item.run_id, item.slot_id)
            item.keep_version("human")
            if a.title is not None:
                item.title = a.title
            if a.body is not None:
                item.body = a.body
            flags = editor.checks(editor.Draft(title=item.title, body=item.body), item.channel,
                                  p["kit"], p["facts"], p["samples"])
            item.editor = {**item.editor, "flags": flags, "edited": True}
            item.status, item.scheduled_at = "in_review", None  # an edit voids any approval: re-approve what goes out
        elif a.action == "approve":
            ws_id = s.scalar(select(Campaign.workspace_id).join(Run, Run.campaign_id == Campaign.id)
                             .where(Run.id == item.run_id))
            if not s.scalar(select(ChannelConnection.id).where(ChannelConnection.workspace_id == ws_id,
                                                               ChannelConnection.channel == item.channel)):
                raise HTTPException(409, f"connect a {item.channel} channel for this client first")
            item.scheduled_at = max(datetime.combine(item.publish_on, PUBLISH_AT), datetime.now(timezone.utc))
            item.status, item.publish_error = "scheduled", None
        elif a.action == "reject":
            item.status, item.scheduled_at = "rejected", None
        else:
            done = s.scalar(select(func.count()).select_from(Approval).where(
                Approval.content_item_id == item.id, Approval.detail["action"].as_string() == "rewrite"))
            if done >= MAX_REWRITES:
                raise HTTPException(409, f"already rewritten {done} times; edit it by hand instead")
            if why := over_budget(item.run_id):
                raise HTTPException(429, why)
            item.status = "draft"  # agents are on it; the queue shows "writing..."
        s.add(Approval(tenant_id=item.tenant_id, run_id=item.run_id, content_item_id=item.id, checkpoint="item",
                       approved=a.action == "approve", note=a.note,
                       detail={"action": a.action, "version": item.version}))
        s.commit()
        run_id, slot_id = item.run_id, item.slot_id
    if a.action == "rewrite":
        bg.add_task(rewrite_item, production_payload(run_id, slot_id), item_id, a.note)
    return {"id": item_id, "status": item.status, "version": item.version, "scheduled_at": item.scheduled_at}


@app.get("/api/metrics")
def pilot_metrics(days: int = 30):
    """Approval rate, edit share and cost per post for this agency's clients."""
    return metrics.report(TENANT.get(), max(1, min(days, 365)))


@app.get("/api/dashboard")
def dashboard(days: int = 30):
    """Activity for this agency: run and post counts, a daily series, agent load, editor scores, upcoming posts."""
    return metrics.dashboard(TENANT.get(), max(1, min(days, 365)))


@app.get("/api/runs")
def list_runs():
    with Session() as s:
        runs = s.execute(select(Run, Campaign.brief, Workspace.name).join(Campaign, Campaign.id == Run.campaign_id)
                         .join(Workspace, Workspace.id == Campaign.workspace_id)
                         .where(Run.tenant_id == TENANT.get()).order_by(Run.created_at.desc()).limit(50)).all()
        ids = [r.id for r, _, _ in runs]
        posts = defaultdict(lambda: defaultdict(int))
        for rid, st, n in s.execute(select(ContentItem.run_id, ContentItem.status, func.count())
                                    .where(ContentItem.run_id.in_(ids)).group_by(ContentItem.run_id, ContentItem.status)):
            posts[rid][st] = n
        cost = dict(s.execute(select(Step.run_id, func.sum(Step.cost_usd)).where(Step.run_id.in_(ids))
                              .group_by(Step.run_id)).all())
        return [{"id": r.id, "status": r.status, "created_at": r.created_at, "client": client,
                 "niche": brief.get("niche", ""), "channels": brief.get("channels", []),
                 "posts": sum(posts[r.id].values()), "to_review": posts[r.id]["in_review"],
                 "approved": sum(posts[r.id][k] for k in metrics.APPROVED), "cost_usd": round(cost.get(r.id) or 0, 4)}
                for r, brief, client in runs]


@app.post("/api/runs")
def start_run(body: NewRun, bg: BackgroundTasks):
    with Session() as s:
        owned(s, Workspace, body.workspace_id)
        kit = s.scalar(select(BrandKit).where(BrandKit.workspace_id == body.workspace_id))
        if not kit.confirmed_at:
            raise HTTPException(409, "confirm the brand kit before starting a run")
        if why := over_budget(ws_id=body.workspace_id):
            raise HTTPException(429, why)
        brief = body.brief.model_dump(mode="json")
        camp = Campaign(tenant_id=TENANT.get(), workspace_id=body.workspace_id, brief=brief)
        s.add(camp)
        s.flush()
        run = Run(tenant_id=TENANT.get(), campaign_id=camp.id)
        s.add(run)
        s.commit()
    bg.add_task(advance, run.id, {"run_id": run.id, "tenant_id": TENANT.get(), "workspace_id": body.workspace_id,
                                  "brief": brief, "brand_kit": kit_dict(kit)})
    return {"id": run.id, "status": run.status}


@app.get("/api/runs/{run_id}")
def read_run(run_id: str):
    with Session() as s:
        run = owned(s, Run, run_id)
        camp = s.get(Campaign, run.campaign_id)
        client = s.get(Workspace, camp.workspace_id).name
        steps = s.scalars(select(Step).where(Step.run_id == run_id).order_by(Step.created_at))
        steps = [{"agent": st.agent, "latency_ms": st.latency_ms, "tokens": st.tokens, "cost_usd": st.cost_usd,
                  "prompt_version": st.prompt_version, "at": st.created_at} for st in steps]
        audit = {}
        for ap in s.scalars(select(Approval).where(Approval.run_id == run_id, Approval.content_item_id.is_not(None))
                            .order_by(Approval.created_at)):
            audit.setdefault(ap.content_item_id, []).append({"action": ap.detail.get("action"), "note": ap.note,
                                                             "version": ap.detail.get("version"), "at": ap.created_at})
        items = [{"id": i.id, "slot_id": i.slot_id, "date": i.publish_on, "channel": i.channel, "title": i.title,
                  "plan": i.plan, "status": i.status, "body": i.body, "score": i.score, "version": i.version,
                  "editor": i.editor, "history": i.history or [], "scheduled_at": i.scheduled_at,
                  "publish_error": i.publish_error, "audit": audit.get(i.id, [])}
                 for i in s.scalars(select(ContentItem).where(ContentItem.run_id == run_id)
                                    .order_by(ContentItem.publish_on, ContentItem.slot_id))]
    snap = S["graph"].get_state(cfg(run_id))
    pending = [i.value for t in snap.tasks for i in t.interrupts]
    state = {k: v for k, v in snap.values.items() if k != "production"}  # per-item payloads are large and internal
    return {"id": run.id, "status": run.status, "error": run.error, "pending": pending, "state": state,
            "created_at": run.created_at, "client": client, "brief": camp.brief,
            "items": items, "steps": steps, "cost_usd": sum(st["cost_usd"] for st in steps),
            "tokens": sum(st["tokens"] for st in steps), "latency_ms": sum(st["latency_ms"] for st in steps)}


@app.post("/api/runs/{run_id}/resume")
def resume_run(run_id: str, d: Decision, bg: BackgroundTasks):
    with Session() as s:
        run = owned(s, Run, run_id)
        if run.status != "waiting":
            raise HTTPException(409, f"run is {run.status}, not waiting")
        checkpoint = S["graph"].get_state(cfg(run_id)).tasks[0].interrupts[0].value["checkpoint"]
        if not d.approved:
            rejected = s.scalar(select(func.count()).select_from(Approval).where(
                Approval.run_id == run_id, Approval.checkpoint == checkpoint, Approval.approved.is_(False)))
            if rejected >= MAX_RERUNS:
                raise HTTPException(409, f"{checkpoint} was already re-run {rejected} times; approve (untick what "
                                         "you don't want) or start a new run with a sharper brief")
            if why := over_budget(run_id):
                raise HTTPException(429, why)
        s.add(Approval(tenant_id=run.tenant_id, run_id=run_id, checkpoint=checkpoint, approved=d.approved,
                       note=d.note, detail={"rejected_ids": d.rejected_ids}))
        run.status = "running"
        s.commit()
    bg.add_task(advance, run_id, Command(resume=d.model_dump()))
    return {"id": run_id, "status": "running"}
