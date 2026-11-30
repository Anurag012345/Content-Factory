"""Offline tests: Tavily and Claude are replaced with fakes. Run: .venv/Scripts/python -m pytest api -q"""
import os

import psycopg
import pytest
from fastapi.testclient import TestClient

# Own database so test rows never show up in the dev UI. Must run before api.db is imported.
TEST_DB = os.getenv("TEST_DATABASE_URL", "postgresql://postgres@127.0.0.1:5433/cf_test")
with psycopg.connect(psycopg.conninfo.make_conninfo(TEST_DB, dbname="postgres"), autocommit=True) as _c:
    if not _c.execute("SELECT 1 FROM pg_database WHERE datname = 'cf_test'").fetchone():
        _c.execute("CREATE DATABASE cf_test")
os.environ["DATABASE_URL"] = TEST_DB

from api.agents import brand, research  # noqa: E402
from api.llm import Usage  # noqa: E402
from api.main import app  # noqa: E402

BRIEF = {"niche": "real estate", "goals": "more seller leads", "channels": ["blog", "linkedin"]}


@pytest.fixture(autouse=True)
def fakes(monkeypatch):
    draft = brand.BrandKitDraft(voice="Warm", audience="Home sellers", topics=["pricing"], banned_words=["cheap"],
                                dos=[], donts=[])
    monkeypatch.setattr(brand, "extract", lambda url, samples: (draft, Usage()))

    def fake_run(brief, kit):
        claims = [{"id": 1, "kind": "trend", "text": f"Trend for {brief['goals']}", "source_url": "https://a.test", "source_title": "A"},
                  {"id": 2, "kind": "competitor_theme", "text": "Competitors post market reports", "source_url": "https://b.test", "source_title": "B"},
                  {"id": 3, "kind": "keyword", "text": "sell my house fast", "source_url": "https://a.test", "source_title": "A"}]
        return {"summary": "s", "claims": claims, "queries": [], "citation_rate": 1.0}, Usage(tokens=10, cost_usd=0.01)
    monkeypatch.setattr(research, "run", fake_run)


def make_workspace(c, confirm=True):
    ws = c.post("/api/workspaces", json={"name": "Acme Realty", "samples": ["Post one"]}).json()
    assert ws["brand_kit"]["banned_words"] == ["cheap"] and ws["brand_kit"]["confirmed_at"] is None
    if confirm:
        kit = c.put(f"/api/workspaces/{ws['id']}/brand-kit", json={"voice": "Warm, direct", "audience": "Sellers"}).json()
        assert kit["confirmed_at"]
    return ws["id"]


def test_unconfirmed_brand_kit_blocks_run():
    with TestClient(app) as c:
        ws = make_workspace(c, confirm=False)
        assert c.post("/api/runs", json={"workspace_id": ws, "brief": BRIEF}).status_code == 409
        assert c.post("/api/runs", json={"workspace_id": "nope", "brief": BRIEF}).status_code == 404


def test_pause_reject_restart_approve():
    with TestClient(app) as c:  # background tasks run before the response returns
        ws = make_workspace(c)
        run_id = c.post("/api/runs", json={"workspace_id": ws, "brief": BRIEF}).json()["id"]
        r = c.get(f"/api/runs/{run_id}").json()
        assert r["status"] == "waiting" and r["pending"][0]["checkpoint"] == "research"

        c.post(f"/api/runs/{run_id}/resume", json={"approved": False, "note": "more competitors"})
        r = c.get(f"/api/runs/{run_id}").json()
        assert r["status"] == "waiting" and "more competitors" in r["state"]["research"]["claims"][0]["text"]

    with TestClient(app) as c:  # "restart": new pool, new graph, state only in Postgres
        assert c.post(f"/api/runs/{run_id}/resume", json={"approved": True, "rejected_ids": [2]}).status_code == 200
        r = c.get(f"/api/runs/{run_id}").json()
        assert r["status"] == "done"
        assert [x["id"] for x in r["state"]["research"]["claims"]] == [1, 3]  # rejected claim dropped
        assert [x["topic"] for x in r["state"]["calendar"]] == ["Trend for more seller leads (reviewer feedback on the previous research: more competitors)"]
        assert [s["agent"] for s in r["steps"]] == ["research", "research", "strategist"]
        assert r["cost_usd"] == pytest.approx(0.02)
        assert c.post(f"/api/runs/{run_id}/resume", json={"approved": True}).status_code == 409


def test_research_citation_mapping(monkeypatch):
    """Claims citing a real source get its URL; source_id 0 or out of range counts as uncited."""
    monkeypatch.undo()  # use the real research.run, fake only its I/O
    monkeypatch.setattr(research, "search", lambda q: [{"title": "T", "url": "https://x.test", "content": "c"}])
    out = research.ResearchOut(summary="s", claims=[
        research.Claim(kind="trend", text="ok", source_id=1),
        research.Claim(kind="trend", text="none", source_id=0),
        research.Claim(kind="keyword", text="bad id", source_id=9)])
    monkeypatch.setattr(research, "parse", lambda *a, **k: (out, Usage()))
    res, _ = research.run(BRIEF, {})
    assert [c["source_url"] for c in res["claims"]] == ["https://x.test", None, None]
    assert res["citation_rate"] == pytest.approx(1 / 3)


def test_ollama_parse(monkeypatch):
    """Schema-validated output, token usage, and a loud error when the prompt overflows the context."""
    from api import llm

    class R:
        def __init__(self, d): self.d = d
        def raise_for_status(self): pass
        def json(self): return self.d

    ok = {"message": {"content": '{"summary": "s", "claims": []}'}, "prompt_eval_count": 100, "eval_count": 20, "done_reason": "stop"}
    monkeypatch.setattr(llm.httpx, "post", lambda *a, **k: R(ok))
    out, usage = llm._parse_ollama(research.ResearchOut, "sys", "prompt", "m")
    assert out.summary == "s" and usage.tokens == 120 and usage.cost_usd == 0

    full = {**ok, "prompt_eval_count": llm.NUM_CTX}
    monkeypatch.setattr(llm.httpx, "post", lambda *a, **k: R(full))
    with pytest.raises(RuntimeError, match="context"):
        llm._parse_ollama(research.ResearchOut, "sys", "prompt", "m")
