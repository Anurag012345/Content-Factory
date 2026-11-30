# Content Factory

Multi-agent platform that turns a client brief into an approved 30-day content calendar. Build plan: [PLAN.md](PLAN.md).

**Status: Phase 0** — skeleton. Stub agents (research → human checkpoint → strategist) on LangGraph with a Postgres checkpointer, so a paused run survives an API restart.

## Run locally (Windows, no Docker)

```powershell
python -m venv .venv
$env:DISABLE_SQLALCHEMY_CEXT = "1"   # see note below
.venv\Scripts\python -m pip install --no-binary sqlalchemy -r api\requirements.txt
.venv\Scripts\python -m api.devdb start
.venv\Scripts\python -m uvicorn api.main:app --port 8000
```

`api.devdb start` runs Postgres 16 + pgvector on `127.0.0.1:5433`, with data in `.pgdata/`, using the binaries bundled with `pgserver`. It is a separate process, so it keeps running across API restarts. Stop it with `python -m api.devdb stop`. Set `DATABASE_URL` to use any other Postgres.

```powershell
cd web; pnpm install; pnpm dev
```

Open http://localhost:3000.

With Docker: `docker compose up` (Postgres, API and web together).

Test (Phase 0 gate: pause → restart → resume):

```powershell
.venv\Scripts\python -m pytest api -q
```

**Windows Smart App Control** blocks SQLAlchemy's unsigned compiled extensions and the venv's `pip.exe`. Hence `python -m pip` and the pure-Python SQLAlchemy build above.

## Layout

```
api/main.py    FastAPI routes (/api/runs, /api/runs/{id}/resume)
api/graph.py   LangGraph flow and agent nodes
api/db.py      SQLAlchemy models (every table has tenant_id)
api/devdb.py   start/stop the local dev Postgres
web/app/       Next.js run console (proxies /api to FastAPI)
```
