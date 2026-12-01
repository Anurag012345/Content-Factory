"""Pilot metrics per client: approval rate, how much reviewers edit, and cost per post.

    python -m api.metrics            # every agency, last 30 days (operator view)
    python -m api.metrics 7          # last 7 days

Approved = scheduled, published, or failed to publish (a human approved it either way).
Edit share = fraction of words a human changed between the agents' last text and the approved text (0 = untouched).
"""
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher

from sqlalchemy import func, select

from .db import Agency, Approval, Campaign, ContentItem, Run, Session, Step, Workspace

APPROVED = {"scheduled", "publishing", "published", "failed"}


def edit_share(item: ContentItem) -> float:
    """The first human edit stored the agents' text in history; compare it with what was approved."""
    agent = next((h for h in item.history or [] if h["by"] == "human"), None)
    if not agent:
        return 0.0
    before, after = f"{agent['title']} {agent['body']}".split(), f"{item.title} {item.body}".split()
    return 1 - SequenceMatcher(None, before, after, autojunk=False).ratio()


def report(tenant_id: str | None = None, days: int = 30) -> list[dict]:
    since = datetime.now(timezone.utc) - timedelta(days=days)
    q = (select(ContentItem, Agency.name, Workspace.name, Run.id)
         .join(Run, Run.id == ContentItem.run_id).join(Campaign, Campaign.id == Run.campaign_id)
         .join(Workspace, Workspace.id == Campaign.workspace_id).join(Agency, Agency.id == ContentItem.tenant_id)
         .where(ContentItem.created_at >= since, ContentItem.status != "draft"))
    if tenant_id:
        q = q.where(ContentItem.tenant_id == tenant_id)
    with Session() as s:
        rows = s.execute(q).all()
        run_ids = {r[3] for r in rows}
        spend = {rid: (tok, usd) for rid, tok, usd in s.execute(
            select(Step.run_id, func.sum(Step.tokens), func.sum(Step.cost_usd))
            .where(Step.run_id.in_(run_ids)).group_by(Step.run_id))}
        touched = {cid for (cid,) in s.execute(
            select(Approval.content_item_id).where(Approval.content_item_id.in_([r[0].id for r in rows]),
                                                   Approval.detail["action"].as_string().in_(["edit", "rewrite"])))}

    groups = defaultdict(list)
    for item, agency, client, run_id in rows:
        groups[(agency, client)].append((item, run_id))
    out = []
    for (agency, client), items in sorted(groups.items()):
        decided = [i for i, _ in items if i.status in APPROVED | {"rejected"}]
        approved = [i for i in decided if i.status in APPROVED]
        runs = {rid for _, rid in items}
        tokens = sum(spend.get(r, (0, 0))[0] or 0 for r in runs)
        usd = sum(spend.get(r, (0, 0))[1] or 0 for r in runs)
        out.append({
            "agency": agency, "client": client, "posts": len(items), "decided": len(decided),
            "approved": len(approved),
            "approval_rate": round(len(approved) / len(decided), 2) if decided else None,
            "approved_untouched": sum(i.id not in touched for i in approved),
            "edit_share": round(sum(map(edit_share, approved)) / len(approved), 3) if approved else None,
            "tokens_per_post": round(tokens / len(items)), "usd_per_post": round(usd / len(items), 4),
        })
    return out


def dashboard(tenant_id: str, days: int = 30) -> dict:
    """One tenant's activity over the last `days`: counts, a zero-filled daily series, agent load and editor scores."""
    since = datetime.now(timezone.utc) - timedelta(days=days)
    with Session() as s:
        runs = s.execute(select(Run.id, Run.status, Run.created_at)
                         .where(Run.tenant_id == tenant_id, Run.created_at >= since)).all()
        items = s.execute(select(ContentItem, Workspace.name).join(Run, Run.id == ContentItem.run_id)
                          .join(Campaign, Campaign.id == Run.campaign_id).join(Workspace, Workspace.id == Campaign.workspace_id)
                          .where(ContentItem.tenant_id == tenant_id, ContentItem.created_at >= since)).all()
        steps = s.execute(select(Step.agent, Step.latency_ms, Step.tokens, Step.cost_usd, Step.created_at)
                          .where(Step.tenant_id == tenant_id, Step.created_at >= since)).all()
        approvals = s.execute(select(Approval.created_at, Approval.detail)
                              .where(Approval.tenant_id == tenant_id, Approval.created_at >= since,
                                     Approval.content_item_id.is_not(None))).all()

    today = datetime.now(timezone.utc).date()
    daily = {today - timedelta(days=k): {"runs": 0, "posts": 0, "approved": 0, "rejected": 0, "tokens": 0, "cost_usd": 0.0}
             for k in range(days - 1, -1, -1)}

    def bump(when, key, n=1):
        if (d := daily.get(when.astimezone(timezone.utc).date())) is not None:
            d[key] += n

    for _, _, at in runs:
        bump(at, "runs")
    for item, _ in items:
        bump(item.created_at, "posts")
    for at, detail in approvals:
        if detail.get("action") in ("approve", "reject"):
            bump(at, "approved" if detail["action"] == "approve" else "rejected")
    agents = defaultdict(lambda: {"steps": 0, "ms": 0, "tokens": 0, "cost_usd": 0.0})
    for agent, ms, tok, usd, at in steps:
        a = agents[agent]
        a["steps"] += 1
        a["ms"] += ms
        a["tokens"] += tok
        a["cost_usd"] += usd
        bump(at, "tokens", tok)
        bump(at, "cost_usd", usd)

    def bucket(score):
        return min(5, max(1, round(score))) - 1

    first, final, rubric, rounds = [0] * 5, [0] * 5, defaultdict(list), []
    status, channels = defaultdict(int), defaultdict(lambda: defaultdict(int))
    for item, _ in items:
        status[item.status] += 1
        channels[item.channel][item.status] += 1
        e = item.editor or {}
        if item.status == "draft" or e.get("score") is None:
            continue
        final[bucket(e["score"])] += 1
        if (f := e.get("first")) and f.get("score") is not None:
            first[bucket(f["score"])] += 1
        for k, v in (e.get("scores") or {}).items():
            rubric[k].append(v)
        rounds.append(e.get("rounds") or 1)

    upcoming = sorted(((i, ws) for i, ws in items if i.status == "scheduled" and i.scheduled_at),
                      key=lambda x: x[0].scheduled_at)
    return {
        "days": days,
        "runs": {st: sum(r[1] == st for r in runs) for st in ("running", "waiting", "done", "failed")},
        "items": dict(status),
        "channels": {c: dict(v) for c, v in sorted(channels.items())},
        "daily": [{"date": d.isoformat(), **v, "cost_usd": round(v["cost_usd"], 4)} for d, v in daily.items()],
        "agents": [{"agent": k, "steps": v["steps"], "avg_ms": round(v["ms"] / v["steps"]), "total_ms": v["ms"],
                    "tokens": v["tokens"], "cost_usd": round(v["cost_usd"], 4)} for k, v in agents.items()],
        "scores": {"first": first, "final": final,
                   "rubric": {k: round(sum(v) / len(v), 2) for k, v in rubric.items()},
                   "avg_rounds": round(sum(rounds) / len(rounds), 2) if rounds else None},
        "upcoming": [{"id": i.id, "run_id": i.run_id, "title": i.title, "channel": i.channel, "client": ws,
                      "scheduled_at": i.scheduled_at} for i, ws in upcoming[:6]],
        "totals": {"tokens": sum(r[2] for r in steps), "cost_usd": round(sum(r[3] for r in steps), 4),
                   "agent_ms": sum(r[1] for r in steps)},
    }


if __name__ == "__main__":
    days = int(sys.argv[1]) if len(sys.argv) > 1 else 30
    pct = lambda x, d=0: "-" if x is None else f"{x:.{d}%}"  # noqa: E731
    print(f"Last {days} days\n{'agency':<20} {'client':<24} {'posts':>5} {'decided':>7} {'approved':>8} {'untouched':>9} "
          f"{'edited':>6} {'tok/post':>8} {'$/post':>7}")
    for r in report(days=days):
        print(f"{r['agency'][:20]:<20} {r['client'][:24]:<24} {r['posts']:>5} {r['decided']:>7} "
              f"{pct(r['approval_rate']):>8} {r['approved_untouched']:>9} {pct(r['edit_share'], 1):>6} "
              f"{r['tokens_per_post']:>8} {r['usd_per_post']:>7.4f}")
