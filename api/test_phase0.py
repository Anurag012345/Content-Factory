"""Phase 0 gate: a run pauses at checkpoint 1, survives an app restart, and resumes.
Run: .venv/Scripts/python -m pytest api -q"""
from fastapi.testclient import TestClient

from api.main import app


def test_pause_restart_resume():
    with TestClient(app) as c:  # background tasks run before the response returns
        run_id = c.post("/api/runs", json={"brief": "Spring launch"}).json()["id"]
        r = c.get(f"/api/runs/{run_id}").json()
        assert r["status"] == "waiting" and r["pending"][0]["checkpoint"] == "research"

        c.post(f"/api/runs/{run_id}/resume", json={"approved": False, "note": "more competitors"})
        r = c.get(f"/api/runs/{run_id}").json()
        assert r["status"] == "waiting" and "more competitors" in r["state"]["research"]["summary"]

    with TestClient(app) as c:  # "restart": new pool, new graph, state only in Postgres
        assert c.get(f"/api/runs/{run_id}").json()["status"] == "waiting"
        assert c.post(f"/api/runs/{run_id}/resume", json={"approved": True}).status_code == 200
        r = c.get(f"/api/runs/{run_id}").json()
        assert r["status"] == "done" and len(r["state"]["calendar"]) == 3
        assert [s["agent"] for s in r["steps"]] == ["research", "research", "strategist"]
        assert c.post(f"/api/runs/{run_id}/resume", json={"approved": True}).status_code == 409
