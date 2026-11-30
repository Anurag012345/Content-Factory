# Content Factory

Multi-agent platform that turns a client brief into an approved 30-day content calendar. Build plan: [PLAN.md](PLAN.md).

**Status: Phase 3.** A run goes: Research agent (Tavily + LLM, cited claims) → checkpoint 1 (review claims) → Strategist (fills a 30-day calendar whose dates and counts code lays out) → checkpoint 2 (review the calendar) → Writer and Editor per post (draft, score, rewrite up to twice) → approval queue (edit in place, approve, reject, or ask the agents to rewrite; every version and action is kept) → publisher (each approved post goes to the client's webhook for that channel at 09:00 UTC on its date). Brand samples are embedded locally (`nomic-embed-text`) and the most similar ones guide each draft. Runs live in LangGraph with a Postgres checkpointer, so a paused run survives an API restart.

## Run locally (Windows, no Docker)

```powershell
python -m venv .venv
$env:DISABLE_SQLALCHEMY_CEXT = "1"   # see note below
.venv\Scripts\python -m pip install --no-binary sqlalchemy -r api\requirements.txt
.venv\Scripts\python -m api.devdb start
```

Models run locally through [Ollama](https://ollama.com) by default (`qwen3:8b`, fully on an 8 GB GPU at a 16k context). The API also needs a Tavily key for web search:

```powershell
ollama pull qwen3:8b
$env:TAVILY_API_KEY = "<your Tavily key>"
.venv\Scripts\python -m uvicorn api.main:app --port 8000
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `LLM_PROVIDER` | `ollama` | `anthropic` switches to Claude Opus 5.5 / Haiku 5.5 (needs `ANTHROPIC_API_KEY`) |
| `OLLAMA_MODEL` | `qwen3:8b` | any Ollama model that honours JSON-schema `format` |
| `OLLAMA_NUM_CTX` | `16384` | context window; calls that overflow it fail instead of being silently truncated |
| `OLLAMA_MAX_OUTPUT` | `4096` | output-token cap per call, so a repetition loop fails in about 2 minutes instead of filling the context |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Ollama server |
| `TOKEN_KEY` | key in `.token_key`, created on first use | Fernet key that encrypts channel webhook URLs and tokens. Set it in any shared or deployed environment; losing it makes stored channels unreadable |
| `PUBLISH_POLL_SECONDS` | `30` | how often the API publishes due posts; `0` turns the poller off |

`api.devdb start` runs Postgres 16 + pgvector on `127.0.0.1:5433`, with data in `.pgdata/`, using the binaries bundled with `pgserver`. It is a separate process, so it keeps running across API restarts. Stop it with `python -m api.devdb stop`. Set `DATABASE_URL` to use any other Postgres.

```powershell
cd web; pnpm install; pnpm dev
```

Open http://localhost:3000: add a client under **Clients**, confirm its brand kit, then start a run under **Runs**.

With Docker: `docker compose up` (Postgres, API and web together; the API reaches Ollama on the host).

## Tests and gates

Offline tests (fakes for Tavily and the LLM, own `cf_test` database):

```powershell
.venv\Scripts\python -m pytest api -q
```

Phase 1 gate: the Research agent cites at least 95% of its claims across the 5 seed briefs in `api/evals/briefs.json`. This calls Tavily (about 20 searches) and the configured model for real:

```powershell
.venv\Scripts\python -m api.evals.research_gate
```

Phase 2 gate: Strategist, Writer and Editor on fixed, synthetic research (`api/evals/writing_fixtures.json`), one post per channel. It passes when first drafts average at least 4/5 on the Editor rubric and at least 80% of first drafts pass the code checks (banned words, figures not in the facts, length). The rubric is scored by the same model that writes, so read the drafts in the report it saves to `api/evals/out/`:

```powershell
.venv\Scripts\python -m api.evals.writing_gate
```

Even at temperature 0 the local model varies by a post or two between runs, so judge a prompt change on the average of about three runs. Last result (writer-v5, three runs): 92%, 83% and 92% of first drafts passed the code checks, and 100% passed after rewrites.

`PRODUCE_CONCURRENCY` (default 1) sets how many posts are drafted at once. On one GPU, more just queue inside Ollama.

Phase 3 gate (full brief to scheduled calendar in under 2 h agent time and under 30 min human time), checked in the browser on 2026-11-30 with fixed research sources instead of Tavily: 16 posts planned, 4 dropped at checkpoint 2, 12 written (all passed on the first round), and in the queue 1 edited, 1 rewritten on request, 1 rejected, 11 approved. 3 were published to a local webhook straight away and 8 scheduled. Agent time was 3.7 min and the reviewing took about 3.5 min, though a person reading 12 posts properly would take longer.

Channels are webhooks: point one at Zapier or Make (to LinkedIn, Mailchimp, WordPress...) or at your own endpoint. It receives `{channel, title, body, date, item_id, version}` with the token as a Bearer header.

**Windows Smart App Control** blocks SQLAlchemy's unsigned compiled extensions and the venv's `pip.exe`. Hence `python -m pip` and the pure-Python SQLAlchemy build above. Tavily is called over plain HTTP because `tavily-python` needs a native tokenizer.

## Layout

```
api/main.py             FastAPI routes: workspaces, brand kit, channels, runs, checkpoints, approval queue; publish poller
api/graph.py            LangGraph flow: research -> checkpoint 1 -> strategist -> checkpoint 2 -> produce per post
api/llm.py              LLM calls: Ollama (default) or Claude, structured output, cost
api/agents/brand.py     brand-kit extraction
api/agents/research.py  Research agent (Tavily search + LLM)
api/agents/web.py       Tavily search and page fetch
api/agents/strategist.py calendar slots (code) filled with topics (LLM)
api/agents/writer.py    drafts one post per channel rules
api/agents/editor.py    rubric scores (LLM) + banned-word, figure and length checks (code)
api/agents/production.py write -> review -> rewrite loop for one post
api/evals/              seed briefs, fixtures and the Phase 1 and 2 gates
api/publisher.py        sends scheduled, due posts to channel webhooks; the only code that decrypts credentials
api/db.py               SQLAlchemy models (every table has tenant_id)
api/devdb.py            start/stop the local dev Postgres
web/app/                Next.js: runs console, clients page (proxies /api to FastAPI)
```
