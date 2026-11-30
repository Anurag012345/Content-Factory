"""Offline tests: Tavily and the LLM are replaced with fakes. Run: .venv/Scripts/python -m pytest api -q"""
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

from api import graph, main  # noqa: E402
from api.agents import brand, editor, research, strategist, writer  # noqa: E402
from api.db import Base, engine  # noqa: E402
from api.llm import Usage  # noqa: E402

# The test database is disposable: rebuild it so schema changes never need a migration here.
Base.metadata.drop_all(engine)
with engine.begin() as _c:
    for _t in ("checkpoints", "checkpoint_blobs", "checkpoint_writes", "checkpoint_migrations"):
        _c.exec_driver_sql(f"DROP TABLE IF EXISTS {_t}")

BRIEF = {"niche": "real estate", "goals": "more seller leads", "channels": ["blog", "linkedin"], "start_date": "2027-01-04"}
CLAIMS = [{"id": 1, "kind": "trend", "text": "Staged homes sell 10 days faster", "source_url": "https://a.test", "source_title": "A"},
          {"id": 2, "kind": "competitor_theme", "text": "Competitors post market reports", "source_url": "https://b.test", "source_title": "B"},
          {"id": 3, "kind": "keyword", "text": "sell my house fast", "source_url": "https://a.test", "source_title": "A"}]


@pytest.fixture(autouse=True)
def fakes(monkeypatch):
    draft = brand.BrandKitDraft(voice="Warm", audience="Home sellers", topics=["pricing"], banned_words=["cheap"],
                                dos=[], donts=[])
    monkeypatch.setattr(brand, "extract", lambda url, samples: (draft, Usage()))
    fake_embed = lambda texts, kind: [[0.1] * 768 for _ in texts]  # noqa: E731
    monkeypatch.setattr(main, "embed", fake_embed)
    monkeypatch.setattr(graph, "embed", fake_embed)

    def fake_research(brief, kit):
        claims = [dict(c) for c in CLAIMS]
        claims[0]["text"] += f" ({brief['goals']})"
        return {"summary": "s", "claims": claims, "queries": [], "citation_rate": 1.0}, Usage(tokens=10, cost_usd=0.01)
    monkeypatch.setattr(research, "run", fake_research)

    def fake_strategist(brief, kit, claims, note=""):
        return [{"slot_id": i, "date": f"2027-01-0{3 + i}", "channel": ch, "title": f"Post {i}{' ' + note if note else ''}",
                 "topic": "Staging", "angle": "Faster sales", "keyword": "home staging", "claim_ids": [1]}
                for i, ch in [(1, "blog"), (2, "linkedin"), (3, "blog")]], Usage(tokens=5)
    monkeypatch.setattr(strategist, "run", fake_strategist)

    def fake_write(item, kit, facts, samples, goals, previous=None, feedback=None):
        assert samples == ["Post one"]  # retrieved from the workspace's embedded samples
        body = "word " * 500 + ("Staged homes sell 10 days faster." if previous else "Prices rose 25% this year.")
        return writer.Draft(title=item["title"], body=body), Usage(tokens=7)
    monkeypatch.setattr(writer, "write", fake_write)
    monkeypatch.setattr(editor, "parse", lambda *a, **k: (editor.Review(
        voice=4, factual_support=4, clarity=5, cta=4, policy=5, notes=["tighten intro"]), Usage(tokens=3)))


def make_workspace(c, confirm=True):
    ws = c.post("/api/workspaces", json={"name": "Acme Realty", "samples": ["Post one"]}).json()
    assert ws["brand_kit"]["banned_words"] == ["cheap"] and ws["brand_kit"]["confirmed_at"] is None
    if confirm:
        kit = c.put(f"/api/workspaces/{ws['id']}/brand-kit", json={"voice": "Warm, direct", "audience": "Sellers"}).json()
        assert kit["confirmed_at"]
    return ws["id"]


def test_unconfirmed_brand_kit_blocks_run():
    with TestClient(main.app) as c:
        ws = make_workspace(c, confirm=False)
        assert c.post("/api/runs", json={"workspace_id": ws, "brief": BRIEF}).status_code == 409
        assert c.post("/api/runs", json={"workspace_id": "nope", "brief": BRIEF}).status_code == 404


def test_full_flow_with_restart():
    with TestClient(main.app) as c:  # background tasks run before the response returns
        ws = make_workspace(c)
        run_id = c.post("/api/runs", json={"workspace_id": ws, "brief": BRIEF}).json()["id"]
        r = c.get(f"/api/runs/{run_id}").json()
        assert r["status"] == "waiting" and r["pending"][0]["checkpoint"] == "research"

        c.post(f"/api/runs/{run_id}/resume", json={"approved": False, "note": "more competitors"})
        r = c.get(f"/api/runs/{run_id}").json()
        assert "more competitors" in r["state"]["research"]["claims"][0]["text"]

        c.post(f"/api/runs/{run_id}/resume", json={"approved": True, "rejected_ids": [2]})
        r = c.get(f"/api/runs/{run_id}").json()
        assert [x["id"] for x in r["state"]["research"]["claims"]] == [1, 3]  # rejected claim dropped
        assert r["status"] == "waiting" and r["pending"][0]["checkpoint"] == "calendar"

        c.post(f"/api/runs/{run_id}/resume", json={"approved": False, "note": "v2"})  # re-plan
        r = c.get(f"/api/runs/{run_id}").json()
        assert r["pending"][0]["calendar"][0]["title"] == "Post 1 v2"

    with TestClient(main.app) as c:  # "restart": new pool, new graph, state only in Postgres
        assert c.post(f"/api/runs/{run_id}/resume", json={"approved": True, "rejected_ids": [3]}).status_code == 200
        r = c.get(f"/api/runs/{run_id}").json()
        assert r["status"] == "done" and r["error"] is None
        assert [i["slot_id"] for i in r["items"]] == [1, 2]  # slot 3 removed at checkpoint 2
        item = r["items"][0]
        # round 1 invented "25%" -> code check fails it; round 2 uses the fact's figure -> passes
        assert item["status"] == "in_review" and item["version"] == 2 and item["editor"]["passed"]
        assert len(item["editor"]["first"]["flags"]) == 1 and "the figure 25 is not in the facts" in item["editor"]["first"]["flags"][0]
        assert item["editor"]["first"]["score"] == 4.4
        # LinkedIn item is always too long for its channel -> stops after 3 rounds, unpassed, for a human
        li = r["items"][1]
        assert li["status"] == "in_review" and li["version"] == 3 and not li["editor"]["passed"]
        assert li["editor"]["flags"][0].startswith("Too long")
        agents = [s["agent"] for s in r["steps"]]
        assert agents[:4] == ["research", "research", "strategist", "strategist"] and agents.count("writer") == 2 + 3
        assert c.post(f"/api/runs/{run_id}/resume", json={"approved": True}).status_code == 409


def test_editor_checks():
    kit = {"banned_words": ["cheap", "guarantee"]}
    facts = [{"text": "Prices fell 3% and homes sold 10 days faster; median $450,000."}]
    d = writer.Draft(title="Why staging works", body=" ".join(["ok"] * 450) +
                     " Prices fell 3%, homes sold 10 days faster, median $450,000 in 2026. We guarantee 40 offers.")
    assert editor.checks(d, "blog", kit, facts) == [
        'Remove "guarantee" (banned word) and rephrase that sentence.',
        'Delete or rewrite "We guarantee 40 offers": the figure 40 is not in the facts or brand kit, so it may be invented.']
    # figures from the brand kit or the client's samples are allowed
    kit2 = {"dos": ["mention the 14-day free trial"]}
    d2 = writer.Draft(title="t", body=" ".join(["ok"] * 450) + " Try our 14-day trial or book a 20-minute call.")
    assert editor.checks(d2, "blog", kit2, [], ["Book a 20-minute discovery call."]) == []
    plural = writer.Draft(title="t", body=" ".join(["ok"] * 450) + " No guarantees.")
    assert editor.checks(plural, "blog", kit, []) == ['Remove "guarantees" (banned word) and rephrase that sentence.']
    assert writer.numbers("women in their 20s and 30's, the 1990s, $1,200, 3.5%, 45 days.") == {"1200", "3.5", "45"}
    assert editor.checks(writer.Draft(title="t", body="too short"), "linkedin", {}, [])[0].startswith("Too short")


def test_strategist_slots_and_validation(monkeypatch):
    s = strategist.slots(__import__("datetime").date(2027, 1, 1), ["blog", "email"], {"blog": 4, "email": 2})
    assert [x["slot_id"] for x in s] == [1, 2, 3, 4, 5, 6] and sum(x["channel"] == "blog" for x in s) == 4
    assert s[0]["date"] == "2027-01-01" and max(x["date"] for x in s) <= "2027-01-30"

    monkeypatch.undo()  # real strategist.run, fake model output
    entries = [strategist.Entry(slot_id=i, title="t", topic="x", angle="a", keyword="k", claim_ids=[1, 99])
               for i in (1, 1, 2, 3, 4, 5)]  # slot 6 missing, slot 1 repeated, claim 99 invented
    monkeypatch.setattr(strategist, "parse", lambda *a, **k: (strategist.CalendarOut(entries=entries), Usage()))
    items, _ = strategist.run({**BRIEF, "channels": ["blog", "email"], "frequency": {"blog": 4, "email": 2}}, {}, CLAIMS)
    assert [i["slot_id"] for i in items] == [1, 2, 3, 4, 5] and all(i["claim_ids"] == [1] for i in items)

    monkeypatch.setattr(strategist, "parse", lambda *a, **k: (strategist.CalendarOut(entries=entries[:2]), Usage()))
    with pytest.raises(RuntimeError, match="filled only"):
        strategist.run({**BRIEF, "channels": ["blog", "email"]}, {}, CLAIMS)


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
