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


if __name__ == "__main__":
    days = int(sys.argv[1]) if len(sys.argv) > 1 else 30
    pct = lambda x, d=0: "-" if x is None else f"{x:.{d}%}"  # noqa: E731
    print(f"Last {days} days\n{'agency':<20} {'client':<24} {'posts':>5} {'decided':>7} {'approved':>8} {'untouched':>9} "
          f"{'edited':>6} {'tok/post':>8} {'$/post':>7}")
    for r in report(days=days):
        print(f"{r['agency'][:20]:<20} {r['client'][:24]:<24} {r['posts']:>5} {r['decided']:>7} "
              f"{pct(r['approval_rate']):>8} {r['approved_untouched']:>9} {pct(r['edit_share'], 1):>6} "
              f"{r['tokens_per_post']:>8} {r['usd_per_post']:>7.4f}")
