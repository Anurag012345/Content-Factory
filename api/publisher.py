"""Publisher: the only code that decrypts channel credentials. It sends scheduled, due posts to the client's
webhook for that channel (Zapier, Make, a WordPress or CRM endpoint...). Credentials never reach a prompt."""
import json
import os
import pathlib
from datetime import datetime, timezone

import httpx
from cryptography.fernet import Fernet
from sqlalchemy import select, update

from .agents.web import check_public_url
from .db import Campaign, ChannelConnection, ContentItem, Run, Session

KEY_FILE = pathlib.Path(__file__).resolve().parent.parent / ".token_key"


def fernet() -> Fernet:
    """TOKEN_KEY from the environment, else a key file made once for local dev. Never a per-process key:
    that would make every stored credential unreadable after a restart."""
    key = os.getenv("TOKEN_KEY")
    if not key:
        if not KEY_FILE.exists():
            KEY_FILE.write_text(Fernet.generate_key().decode())
        key = KEY_FILE.read_text().strip()
    return Fernet(key)


def seal(url: str, token: str) -> str:
    return fernet().encrypt(json.dumps({"url": url, "token": token}).encode()).decode()


def publish(item_id: str) -> bool:
    """Claim one scheduled item and send it. Only a `scheduled` item can be claimed, and only once, so two pollers
    or a retry never post it twice. Returns True if this call published it."""
    with Session() as s:
        claimed = s.execute(update(ContentItem).where(ContentItem.id == item_id, ContentItem.status == "scheduled")
                            .values(status="publishing")).rowcount
        s.commit()
    if not claimed:
        return False
    with Session() as s:
        item = s.get(ContentItem, item_id)
        ws_id = s.scalar(select(Campaign.workspace_id).join(Run, Run.campaign_id == Campaign.id)
                         .where(Run.id == item.run_id))
        conn = s.scalar(select(ChannelConnection).where(ChannelConnection.tenant_id == item.tenant_id,
                                                        ChannelConnection.workspace_id == ws_id,
                                                        ChannelConnection.channel == item.channel))
        url = None
        try:
            if not conn:
                raise RuntimeError(f"no {item.channel} connection for this client")
            cred = json.loads(fernet().decrypt(conn.token_encrypted.encode()))
            url = cred["url"]
            check_public_url(url)  # re-checked here: DNS may have changed since the URL was saved
            headers = {"Authorization": f"Bearer {cred['token']}"} if cred["token"] else {}
            r = httpx.post(url, headers=headers, timeout=30, json={
                "channel": item.channel, "title": item.title, "body": item.body, "date": str(item.publish_on),
                "item_id": item.id, "version": item.version})
            r.raise_for_status()
            item.status, item.publish_error = "published", None
        except Exception as e:  # failed stays failed (no 30 s retry loop); a human re-approves to retry
            msg = str(e).replace(url, "<webhook>") if url else str(e)  # the URL is a secret; httpx errors quote it
            item.status, item.publish_error = "failed", f"{type(e).__name__}: {msg}"[:1000]
        s.commit()
        return item.status == "published"


def publish_due(now: datetime | None = None) -> int:
    """One poller tick: publish every scheduled item whose time has come. Returns how many went out."""
    now = now or datetime.now(timezone.utc)
    with Session() as s:
        ids = s.scalars(select(ContentItem.id).where(ContentItem.status == "scheduled",
                                                      ContentItem.scheduled_at <= now)).all()
    return sum(publish(i) for i in ids)
