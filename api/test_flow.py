"""Offline tests: Tavily and the LLM are replaced with fakes. Run: .venv/Scripts/python -m pytest api -q"""
import os

import httpx
import psycopg
import pytest
from fastapi.testclient import TestClient

# Own database so test rows never show up in the dev UI. Must run before api.db is imported.
TEST_DB = os.getenv("TEST_DATABASE_URL", "postgresql://postgres@127.0.0.1:5433/cf_test")
with psycopg.connect(psycopg.conninfo.make_conninfo(TEST_DB, dbname="postgres"), autocommit=True) as _c:
    if not _c.execute("SELECT 1 FROM pg_database WHERE datname = 'cf_test'").fetchone():
        _c.execute("CREATE DATABASE cf_test")
os.environ["DATABASE_URL"] = TEST_DB
os.environ["PUBLISH_POLL_SECONDS"] = "0"  # no background poller; tests call publish_due themselves
os.environ["TOKEN_KEY"] = "kJ0tH1nM3zq0d8x5P2Wm7cVbN4rT6yUiO9pAsDfGhJk="  # test-only Fernet key

from datetime import datetime, timezone  # noqa: E402

from api import graph, keys, main, publisher  # noqa: E402
from api.agents import brand, editor, research, strategist, writer  # noqa: E402
from api.db import Base, engine, init_db  # noqa: E402
from api.llm import Usage  # noqa: E402

# The test database is disposable: rebuild it so schema changes never need a migration here.
Base.metadata.drop_all(engine)
with engine.begin() as _c:
    for _t in ("checkpoints", "checkpoint_blobs", "checkpoint_writes", "checkpoint_migrations"):
        _c.exec_driver_sql(f"DROP TABLE IF EXISTS {_t}")
init_db()
AUTH = {"Authorization": f"Bearer {keys.issue('Demo Agency')[1]}"}
OTHER = {"Authorization": f"Bearer {keys.issue('Other Agency')[1]}"}


def client(headers=AUTH):
    return TestClient(main.app, headers=headers)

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
    with client() as c:
        ws = make_workspace(c, confirm=False)
        assert c.post("/api/runs", json={"workspace_id": ws, "brief": BRIEF}).status_code == 409
        assert c.post("/api/runs", json={"workspace_id": "nope", "brief": BRIEF}).status_code == 404


def test_full_flow_with_restart():
    with client() as c:  # background tasks run before the response returns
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

    with client() as c:  # "restart": new pool, new graph, state only in Postgres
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


def test_default_risky_claims_and_spelled_figures():
    pad = " ".join(["ok"] * 450)
    # risky claims are banned for every client, even with no banned words set; one flag per word
    d = writer.Draft(title="t", body=pad + " A risk-free, #1 cure. We guarantee it.")
    got = editor.checks(d, "blog", {}, [])
    assert [f.split('"')[1] for f in got] == ["guarantee", "risk-free", "cure", "#1"]
    # ...unless the client's own facts or samples use the word
    assert editor.checks(writer.Draft(title="t", body=pad + " Our money-back guarantee applies."), "blog", {},
                         [{"text": "We offer a money-back guarantee."}]) == []
    # a client who bans "guarantee" gets a single flag, not two
    assert len(editor.checks(d, "blog", {"banned_words": ["guarantee"]}, [])) == 4
    # spelled-out figures count like digits: >= 10 or any percentage; small bare numbers are ignored
    assert writer.numbers("ten percent of teams, five percent, twenty-five days, two hundred clients, "
                          "one tip, three ways, 5 percent, 12 per cent") == {"10", "5", "25", "200", "12"}
    flags = editor.checks(writer.Draft(title="t", body=pad + " Twenty-five days later."), "blog", {}, [])
    assert len(flags) == 1 and "25" in flags[0]
    assert editor.checks(writer.Draft(title="t", body=pad + " Twenty-five days later."), "blog", {},
                         [{"text": "Results in 25 days."}]) == []


def test_private_urls_are_blocked(monkeypatch):
    from .agents import web
    for bad in ["http://127.0.0.1/x", "http://localhost:8000/", "http://169.254.169.254/latest/meta-data",
                "http://10.0.0.5/hook", "ftp://example.com/x", "file:///etc/passwd"]:
        with pytest.raises(ValueError):
            web.check_public_url(bad)
    web.check_public_url("https://8.8.8.8/hook")  # public address
    web.check_public_url("https://does-not-resolve.test/hook")  # unresolvable: the request itself will fail
    # a public page that redirects to the metadata address is refused on the second hop
    calls = []

    def fake_get(url, **kw):
        calls.append(url)
        return httpx.Response(302, headers={"location": "http://169.254.169.254/"}, request=httpx.Request("GET", url))

    monkeypatch.setattr(web.httpx, "get", fake_get)
    with pytest.raises(ValueError):
        web.fetch_text("https://8.8.8.8/")
    assert calls == ["https://8.8.8.8/"]
    # saving a webhook that points inside the network is a 400, and the publisher refuses one too
    with client() as c:
        ws = make_workspace(c)
        r = c.put(f"/api/workspaces/{ws}/connections/blog", json={"url": "http://127.0.0.1:9/hook"})
        assert r.status_code == 400 and "private" in r.json()["detail"]
        assert c.get(f"/api/workspaces/{ws}/connections").json() == []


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


def test_approval_queue_and_publisher(monkeypatch):
    sent = []

    def fake_post(url, headers=None, json=None, timeout=None):
        sent.append((url, headers, json))
        if "broken" in url:
            raise RuntimeError(f"could not reach {url}")
        return type("R", (), {"raise_for_status": lambda self: None})()
    monkeypatch.setattr(publisher.httpx, "post", fake_post)

    with client() as c:
        ws = make_workspace(c)
        run_id = c.post("/api/runs", json={"workspace_id": ws, "brief": BRIEF}).json()["id"]
        c.post(f"/api/runs/{run_id}/resume", json={"approved": True})
        c.post(f"/api/runs/{run_id}/resume", json={"approved": True})
        blog, li = c.get(f"/api/runs/{run_id}").json()["items"][:2]
        act = lambda item, **a: c.post(f"/api/items/{item['id']}", json=a)  # noqa: E731

        # approving needs a channel connection; the stored credentials never come back out
        assert act(blog, action="approve").status_code == 409
        c.put(f"/api/workspaces/{ws}/connections/blog", json={"url": "https://hooks.test/blog", "token": "s3cret"})
        listed = c.get(f"/api/workspaces/{ws}/connections").text
        assert "s3cret" not in listed and "hooks.test" not in listed and '"blog"' in listed

        r = act(blog, action="approve", note="good").json()
        assert r["status"] == "scheduled" and r["scheduled_at"].startswith("2027-01-04T09:00")
        assert publisher.publish_due(datetime(2027, 1, 4, 8, tzinfo=timezone.utc)) == 0  # not due yet
        assert publisher.publish_due(datetime(2027, 1, 5, tzinfo=timezone.utc)) == 1
        assert publisher.publish_due(datetime(2027, 1, 5, tzinfo=timezone.utc)) == 0  # claimed once, sent once
        assert len(sent) == 1 and sent[0][1] == {"Authorization": "Bearer s3cret"} and sent[0][2]["channel"] == "blog"
        assert act(blog, action="edit", body="x").status_code == 409  # published is final

        # in_review is never published; an edit after approval voids it and keeps the old version
        c.put(f"/api/workspaces/{ws}/connections/linkedin", json={"url": "https://broken.test/hook"})
        act(li, action="approve")
        r = act(li, action="edit", body="Prices rose 25% this year.").json()
        assert r["status"] == "in_review" and r["scheduled_at"] is None and r["version"] == li["version"] + 1
        assert publisher.publish_due(datetime(2027, 2, 1, tzinfo=timezone.utc)) == 0 and len(sent) == 1
        item = c.get(f"/api/runs/{run_id}").json()["items"][1]
        assert item["history"][0]["body"] == li["body"] and "figure 25" in item["editor"]["flags"][0]  # edit re-checked
        assert [a["action"] for a in item["audit"]] == ["approve", "edit"]

        # rewrite = one more Writer + Editor round on request
        act(item, action="rewrite", note="use the staging fact")
        item = c.get(f"/api/runs/{run_id}").json()["items"][1]
        assert item["status"] == "in_review" and "10 days faster" in item["body"] and len(item["history"]) == 2

        # a failed webhook marks the item failed without leaking the URL, and is not retried by the poller
        act(item, action="approve")
        assert publisher.publish_due(datetime(2027, 2, 1, tzinfo=timezone.utc)) == 0
        item = c.get(f"/api/runs/{run_id}").json()["items"][1]
        assert item["status"] == "failed" and "broken.test" not in item["publish_error"]
        assert publisher.publish_due(datetime(2027, 2, 1, tzinfo=timezone.utc)) == 0 and len(sent) == 2


def test_tenants_are_isolated():
    with client() as a, client(OTHER) as b, client({}) as anon:
        ws = make_workspace(a)
        run_id = a.post("/api/runs", json={"workspace_id": ws, "brief": BRIEF}).json()["id"]
        a.post(f"/api/runs/{run_id}/resume", json={"approved": True})
        a.post(f"/api/runs/{run_id}/resume", json={"approved": True})
        item_id = a.get(f"/api/runs/{run_id}").json()["items"][0]["id"]

        assert anon.get("/api/workspaces").status_code == 401
        assert client({"Authorization": "Bearer nope"}).get("/api/runs").status_code == 401
        assert anon.get("/api/health").status_code == 200

        # the other agency sees none of it and can change none of it
        assert ws not in b.get("/api/workspaces").text and run_id not in b.get("/api/runs").text
        assert b.get(f"/api/runs/{run_id}").status_code == 404
        assert b.get("/api/dashboard").json()["runs"] == {"running": 0, "waiting": 0, "done": 0, "failed": 0}
        assert a.get("/api/dashboard").json()["items"]["in_review"] >= 1
        assert b.post(f"/api/runs/{run_id}/resume", json={"approved": True}).status_code == 404
        assert b.put(f"/api/workspaces/{ws}/brand-kit", json={"voice": "x", "audience": "y"}).status_code == 404
        assert b.get(f"/api/workspaces/{ws}/connections").status_code == 404
        assert b.put(f"/api/workspaces/{ws}/connections/blog", json={"url": "https://evil.test"}).status_code == 404
        assert b.post(f"/api/items/{item_id}", json={"action": "reject"}).status_code == 404
        assert b.post("/api/runs", json={"workspace_id": ws, "brief": BRIEF}).status_code == 404
        assert a.get(f"/api/runs/{run_id}").json()["items"][0]["status"] == "in_review"  # untouched


def test_calibrate_report():
    from api.evals import calibrate
    pairs = [(5.0, 4.0)] * 30 + [(4.0, 4.0)] * 18 + [(5.0, 3.0)] * 2  # mean gap 0.68, 48/50 agree on pass/fail
    ok, line = calibrate.report(pairs)
    assert ok and "50 drafts" in line and "agreement 96%" in line and "higher" in line
    assert not calibrate.report(pairs[:10])[0]  # too few


def test_spend_caps_and_retry_ceilings(monkeypatch):
    with client() as c:
        ws = make_workspace(c)
        # research may be re-run 3 times; the 4th rejection is refused
        run_id = c.post("/api/runs", json={"workspace_id": ws, "brief": BRIEF}).json()["id"]
        for _ in range(3):
            assert c.post(f"/api/runs/{run_id}/resume", json={"approved": False, "note": "again"}).status_code == 200
        assert c.post(f"/api/runs/{run_id}/resume", json={"approved": False}).status_code == 409

        # a human may ask for 3 rewrites of a post, then edits it by hand
        c.post(f"/api/runs/{run_id}/resume", json={"approved": True})
        c.post(f"/api/runs/{run_id}/resume", json={"approved": True})
        item_id = c.get(f"/api/runs/{run_id}").json()["items"][0]["id"]
        for _ in range(3):
            assert c.post(f"/api/items/{item_id}", json={"action": "rewrite"}).status_code == 200
        assert c.post(f"/api/items/{item_id}", json={"action": "rewrite"}).status_code == 409

        # a run stops when its token cap is reached, with the reason recorded
        monkeypatch.setattr(graph, "RUN_TOKENS", 10)  # research uses 10 tokens, so the strategist is refused
        run2 = c.post("/api/runs", json={"workspace_id": ws, "brief": BRIEF}).json()["id"]
        with pytest.raises(graph.OverBudget):  # TestClient re-raises background-task errors; the API only logs them
            c.post(f"/api/runs/{run2}/resume", json={"approved": True})
        r = c.get(f"/api/runs/{run2}").json()
        assert r["status"] == "failed" and "run token cap reached" in r["error"]

        # the client's monthly cap blocks new runs before they start
        monkeypatch.setattr(graph, "MONTH_USD", 0.01)  # research costs $0.01 per call in the fakes
        r = c.post("/api/runs", json={"workspace_id": ws, "brief": BRIEF})
        assert r.status_code == 429 and "monthly cost cap" in r.json()["detail"]


def test_pilot_metrics(monkeypatch):
    monkeypatch.setattr(publisher.httpx, "post", lambda *a, **k: type("R", (), {"raise_for_status": lambda self: None})())
    with client(OTHER) as c:  # its own agency, so other tests' rows don't count
        ws = make_workspace(c)
        run_id = c.post("/api/runs", json={"workspace_id": ws, "brief": BRIEF}).json()["id"]
        c.post(f"/api/runs/{run_id}/resume", json={"approved": True})
        c.post(f"/api/runs/{run_id}/resume", json={"approved": True})
        blog, li = c.get(f"/api/runs/{run_id}").json()["items"][:2]
        c.put(f"/api/workspaces/{ws}/connections/blog", json={"url": "https://hooks.test/blog"})
        # change 1 word in 10 of the title + body, then approve; reject the other post
        words = f"{blog['title']} {blog['body']}".split()
        new_body = " ".join(["changed" if k % 10 == 0 else w for k, w in enumerate(words)][len(blog["title"].split()):])
        c.post(f"/api/items/{blog['id']}", json={"action": "edit", "body": new_body})
        assert c.post(f"/api/items/{blog['id']}", json={"action": "approve"}).status_code == 200
        c.post(f"/api/items/{li['id']}", json={"action": "reject"})

        [m] = c.get("/api/metrics").json()
        assert (m["posts"], m["decided"], m["approved"], m["approval_rate"], m["approved_untouched"]) == (3, 2, 1, 0.5, 0)  # 3 written, 1 still in review
        assert 0.08 < m["edit_share"] < 0.12  # 1 word in 10 replaced
        assert m["usd_per_post"] == 0.0033  # one research call at $0.01, shared by 3 posts
