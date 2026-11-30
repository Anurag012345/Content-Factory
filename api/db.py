import os
from datetime import date, datetime, timezone
from uuid import uuid4

from pgvector.sqlalchemy import Vector
from sqlalchemy import JSON, Date, DateTime, Float, ForeignKey, Integer, String, Text, create_engine, func, select, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

# Plain postgresql:// URI (psycopg/LangGraph style). Default = `python -m api.devdb start`.
DB_URL = os.getenv("DATABASE_URL", "postgresql://postgres@127.0.0.1:5433/postgres")
engine = create_engine(DB_URL.replace("postgresql://", "postgresql+psycopg://", 1))
Session = sessionmaker(engine, expire_on_commit=False)


def uid() -> str:
    return uuid4().hex


class Base(DeclarativeBase):
    pass


class Agency(Base):  # the tenant
    __tablename__ = "agencies"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    name: Mapped[str]
    api_key_hash: Mapped[str | None] = mapped_column(String(64), unique=True)  # sha256 of the key, see api/keys.py


class Tenanted:
    """Every row carries tenant_id so every query can filter on it."""
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=uid)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("agencies.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Workspace(Tenanted, Base):  # one per client
    __tablename__ = "workspaces"
    name: Mapped[str]
    url: Mapped[str] = mapped_column(Text, default="")


class BrandKit(Tenanted, Base):
    __tablename__ = "brand_kits"
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id"), unique=True)
    voice: Mapped[str] = mapped_column(Text, default="")
    audience: Mapped[str] = mapped_column(Text, default="")
    rules: Mapped[dict] = mapped_column(JSON, default=dict)  # topics, banned_words, dos, donts
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # set when a human confirms the draft


class BrandSample(Tenanted, Base):
    __tablename__ = "brand_samples"
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id"), index=True)
    body: Mapped[str] = mapped_column(Text)
    embedding: Mapped[list[float] | None] = mapped_column(Vector(768))  # nomic-embed-text


class ChannelConnection(Tenanted, Base):
    __tablename__ = "channel_connections"
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id"), index=True)
    channel: Mapped[str]  # blog | linkedin | email, same names as content items
    token_encrypted: Mapped[str | None] = mapped_column(Text)  # Fernet({"url", "token"}); webhook URLs are secrets too


class Campaign(Tenanted, Base):
    __tablename__ = "campaigns"
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id"), index=True)
    brief: Mapped[dict] = mapped_column(JSON)


class Run(Tenanted, Base):  # id doubles as the LangGraph thread_id
    __tablename__ = "runs"
    campaign_id: Mapped[str] = mapped_column(ForeignKey("campaigns.id"), index=True)
    status: Mapped[str] = mapped_column(default="running")  # running | waiting | done | failed
    error: Mapped[str | None] = mapped_column(Text)


class Step(Tenanted, Base):
    __tablename__ = "steps"
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), index=True)
    agent: Mapped[str]
    input: Mapped[dict] = mapped_column(JSON, default=dict)
    output: Mapped[dict] = mapped_column(JSON, default=dict)
    tokens: Mapped[int] = mapped_column(Integer, default=0)
    cost_usd: Mapped[float] = mapped_column(Float, default=0)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    prompt_version: Mapped[str] = mapped_column(default="v0")


class ContentItem(Tenanted, Base):
    __tablename__ = "content_items"
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), index=True)
    slot_id: Mapped[int] = mapped_column(Integer, default=0)
    publish_on: Mapped[date | None] = mapped_column("date", Date)
    channel: Mapped[str]
    title: Mapped[str] = mapped_column(Text, default="")
    plan: Mapped[dict] = mapped_column(JSON, default=dict)  # topic, angle, keyword, claim_ids from the Strategist
    # draft (agents writing) | in_review | rejected | scheduled | publishing | published | failed
    status: Mapped[str] = mapped_column(default="draft")
    body: Mapped[str] = mapped_column(Text, default="")
    score: Mapped[float | None]
    version: Mapped[int] = mapped_column(Integer, default=1)
    editor: Mapped[dict] = mapped_column(JSON, default=dict)  # latest review, first-draft review, flags, passed
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    history: Mapped[list] = mapped_column(JSON, default=list)  # earlier versions: {version, title, body, by, at}
    publish_error: Mapped[str | None] = mapped_column(Text)

    def keep_version(self, by: str):
        """Push the current text to history before it changes (reassigned: SQLAlchemy misses in-place JSON edits)."""
        self.history = [*(self.history or []), {"version": self.version, "title": self.title, "body": self.body,
                                                "by": by, "at": datetime.now(timezone.utc).isoformat()}]
        self.version += 1


class Approval(Tenanted, Base):  # audit log for checkpoints and item approvals
    __tablename__ = "approvals"
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), index=True)
    content_item_id: Mapped[str | None] = mapped_column(ForeignKey("content_items.id"))
    checkpoint: Mapped[str]  # research | calendar | item
    approved: Mapped[bool]
    note: Mapped[str] = mapped_column(Text, default="")
    detail: Mapped[dict] = mapped_column(JSON, default=dict)  # e.g. rejected claim ids


def init_db() -> str:
    """Create tables (ponytail: create_all, add Alembic once there is data worth migrating) and return the demo tenant id."""
    with engine.begin() as c:
        c.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    Base.metadata.create_all(engine)
    with engine.begin() as c:  # create_all never alters existing tables; columns added after Phase 2
        c.execute(text("ALTER TABLE content_items ADD COLUMN IF NOT EXISTS history JSON DEFAULT '[]'"))
        c.execute(text("ALTER TABLE content_items ADD COLUMN IF NOT EXISTS publish_error TEXT"))
        c.execute(text("ALTER TABLE agencies ADD COLUMN IF NOT EXISTS api_key_hash VARCHAR(64) UNIQUE"))
    with Session() as s:
        agency = s.scalar(select(Agency).where(Agency.name == "Demo Agency"))
        if not agency:
            agency = Agency(name="Demo Agency")
            s.add(agency)
            s.commit()
        return agency.id
