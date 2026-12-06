# Content Factory

A multi-agent platform that turns a client brief into an approved, scheduled 30-day content calendar (blog posts, LinkedIn posts and emails). Agents do the research, planning, writing and editing. People stay in the loop at two checkpoints and in an approval queue, and nothing is published without a human approving it.

Built with FastAPI, LangGraph, Postgres + pgvector and Next.js. Models run locally through Ollama by default, or through Claude.

## How it works

```
Brief ─► Research agent ─► Checkpoint 1 ─► Strategist ─► Checkpoint 2 ─► Writer ⇄ Editor ─► Approval queue ─► Publisher
         (Tavily + LLM,    review the      (30-day        review the       (per post,        edit, approve,      (client's webhook,
          cited claims)    claims)         calendar)      calendar)        up to 2 rewrites)  reject, rewrite)    09:00 UTC on its date)
```

| Step | What happens |
| --- | --- |
| **Research agent** | Searches the web with Tavily and returns claims, each with a source URL. Fetched pages are treated as data, never as instructions. You accept or reject claims at checkpoint 1. |
| **Strategist** | Code lays out the calendar slots (dates and channels from posts per month). The LLM fills each slot with a topic, angle, keyword and the claim ids it draws on. Code validates the slots and ids. You review the calendar at checkpoint 2. |
| **Writer** | Drafts one post per slot in the client's voice, guided by the 3 most similar brand samples (embedded locally with `nomic-embed-text`). It may only use figures from the approved facts. |
| **Editor** | Scores each draft 1 to 5 on voice, factual support, clarity, CTA and policy. Code checks then fail a draft whatever its score: banned words, figures not found in the facts, and length. A draft below 4 or with a failed check goes back to the Writer, at most 2 rewrites, then a human takes over. |
| **Approval queue** | Each post can be edited in place (the code checks re-run), approved, rejected, or sent back for a rewrite with a note. Every version and action is kept, and an edit voids an earlier approval. |
| **Publisher** | Sends each approved post to the client's webhook for its channel at 09:00 UTC on its date, claiming each post atomically so it is sent once. A failed send stays failed until re-approved. |

Runs live in LangGraph with a Postgres checkpointer, so a run paused at a checkpoint survives an API restart.

### Safety and multi-tenancy

- **Tenants:** each agency has an API key (only its hash is stored). The key decides which rows it can see, and every table has a `tenant_id`. A cross-tenant test checks that a second agency gets 404 on every route touching another agency's data.
- **Spend caps:** a run stops once it passes `RUN_TOKEN_CAP` or `RUN_COST_CAP_USD`. New runs, re-runs and rewrites are refused once a client reaches its monthly cap.
- **Credentials:** channel webhook URLs and tokens are encrypted (Fernet). Only `api/publisher.py` decrypts them, and they never appear in prompts.
- **Guardrails:** risky claims ("guarantee", "risk-free", "cure", ...) are banned for every client unless the client's own facts or samples use the word. Figures not backed by the facts are flagged, including spelled-out ones ("ten percent").
- **SSRF block:** webhook URLs and fetched pages that resolve to private or local addresses are refused on save, on publish and on every redirect hop. `ALLOW_PRIVATE_URLS=1` turns this off for local testing.

## Architecture

**System**

```mermaid
flowchart LR
    U[Agency user in browser] --> W["Next.js web app<br/>Runs, Dashboard, Clients, Metrics"]
    W -->|"/api proxy, adds agency key server-side"| A["FastAPI API<br/>key resolves tenant on every request"]
    A -->|start / resume run| G["LangGraph run<br/>see run graph below"]
    A --> P[("PostgreSQL + pgvector<br/>app tables + run checkpoints")]
    G --> P
    G --> M["Model provider<br/>Ollama qwen3:8b + nomic-embed-text, or Claude"]
    G --> T["Tavily search and page fetch<br/>SSRF-checked"]
    A -.->|poller, every 30 s| B[Publisher]
    B --> P
    B -->|"POST with Bearer token"| H["Client webhook<br/>Zapier, Make or own endpoint"]
```

**Run graph (LangGraph)**

```mermaid
flowchart LR
    S([Brief]) --> R[Research agent]
    R --> C1{{"Checkpoint 1<br/>review claims"}}
    C1 -->|approved| ST[Strategist]
    C1 -.->|rejected with note| R
    ST --> C2{{"Checkpoint 2<br/>review calendar"}}
    C2 -.->|rejected with note| ST
    C2 -->|approved| PR[Prepare<br/>embed, pick brand samples]
    PR -->|"Send, one per post"| W[Writer]
    W --> E[Editor<br/>rubric + code checks]
    E -->|"fails, up to 2 rewrites"| W
    E -->|passes| Q[(Approval queue)]
    Q --> HU{{"Human<br/>edit, approve, reject, rewrite"}}
    HU -->|approved| PB[Publisher]
```

The two checkpoint nodes call `interrupt()`. LangGraph saves the run to Postgres and waits, and the API resumes it when a person submits a review.

- **Web app:** a Next.js front end with no database of its own. It proxies `/api` to FastAPI and holds the agency key server-side, so the key never reaches the browser.
- **API:** FastAPI owns all state changes. It resolves the tenant from the API key on every request, starts and resumes runs, serves the approval queue, and runs the publish poller as a background thread.
- **Orchestration:** one LangGraph graph per run. The run's id is the LangGraph thread id. Each checkpoint calls `interrupt()`, which stops the graph and saves its state to Postgres. The API resumes it when a person submits a review, so a paused run survives an API restart. Posts are drafted in parallel with `Send`, with concurrency 1 by default because there is one local GPU.
- **Agents:** the Research agent, Strategist, Writer and Editor are plain functions that take a Pydantic output schema. The model fills the schema through JSON-schema structured output, and code validates the result. The Editor's checks and the Strategist's calendar slots are code, not prompts.
- **Models:** `api/llm.py` is the only module that talks to a model. It picks Ollama or Claude from `LLM_PROVIDER`, returns token and cost usage for every call. The graph checks the spend caps against that usage before every agent call. Embeddings always run locally with `nomic-embed-text`, for both providers.
- **Audit trail:** every agent call is a row in `steps` (agent, prompt version, tokens, cost, latency). Every checkpoint decision and every approve, edit, reject or rewrite is a row in `approvals`. Every content version is kept in the post's history.
- **Tenancy:** every table has a `tenant_id`, and one helper fetches rows and returns 404 for another tenant's id.
- **Publishing:** only the publisher reads channel credentials. It claims each due post atomically, so a post is sent at most once, and it POSTs to the client's webhook for that channel.

### Key design choices

| Choice | Why |
| --- | --- |
| LangGraph with a Postgres checkpointer | `interrupt()` gives the two human checkpoints, and resuming or re-running one step comes for free |
| Calendar layout and content checks in code | dates, counts, banned words and figure checks are exact, so they should not depend on a model |
| Local model by default | free to run, and a single 8 GB GPU is enough. Claude is one environment variable away |
| Webhook channels | one adapter covers LinkedIn, Mailchimp, WordPress and more through Zapier or Make |
| Background task and poller instead of Redis and Celery | enough for one user at a time. Add a worker when runs get long or concurrent. See [PLAN.md](PLAN.md) |

## Results

All numbers below come from files in this repo or from runs described in `PLAN.md`. Nothing here is a projection.

### Writing eval (golden set)

Strategist, Writer and Editor on fixed synthetic research for 20 briefs (`api/evals/writing_fixtures.json`, 42 posts, one per channel), run on `qwen3:8b` locally. The raw log is [`api/evals/history.jsonl`](api/evals/history.jsonl), one line per run.

| Run | Prompts (writer / editor) | First-draft score (of 5) | Clean first drafts | Pass after rewrites | Tokens / post | Secs / post | Gate |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-11-30 | writer-v5 / editor-v2 | 4.69 | 88% | 95% | 2,345 | 17 | pass |
| 2026-12-05 | writer-v6 / editor-v3 | 4.65 | 86% | 98% | 2,463 | 17 | pass |

- **Gate:** first drafts average at least 4/5 on the Editor rubric **and** at least 80% of first drafts pass the code checks.
- **Clean first draft:** passes all code checks (banned words, invented figures, length) without a rewrite.
- **Pass after rewrites:** share of posts that pass once the Editor's rewrite loop (at most 2 rewrites) has run.
- **Variance:** even at temperature 0 the local model varies by a post or two between runs, so judge a prompt change on the average of about three runs.
- **Caveat:** the rubric score is given by the same model that writes, so it is only a hint until calibrated against people (see below). The clean-draft rate comes from code and does not have this problem.

### End-to-end run (Phase 3 gate)

Checked in the browser on 2026-11-30 with fixed research sources instead of Tavily. Gate: brief to scheduled calendar in under 2 h agent time and under 30 min human time.

| Measure | Result |
| --- | --- |
| Posts planned / dropped at checkpoint 2 / written | 16 / 4 / 12 |
| Written posts that passed on the first round | 12 of 12 |
| Queue outcome | 11 approved (1 of them edited, 1 rewritten on request), 1 rejected |
| Published straight away / scheduled | 3 / 8 |
| Agent time | 3.7 min |
| Human review time | about 3.5 min (a person reading 12 posts properly would take longer) |
| Tokens for a 16-post run | about 31k |

### Pilot metrics (per client)

The **Metrics** page, `GET /api/metrics` and `python -m api.metrics [days]` (operator view, every agency) report these over a time window (30 days by default). No pilot has run yet, so there is no real-client data to quote. The targets are proposals in [PLAN.md](PLAN.md).

| Metric | Definition | Proposed target |
| --- | --- | --- |
| Approval rate | approved posts out of decided posts (approved + rejected). "Approved" means scheduled, publishing, published or failed to publish, since a human approved it either way. | at least 70% |
| Approved untouched | approved posts with no human edit or rewrite request | at least 30% by week 4 |
| Edit share | fraction of words a reviewer changed between the agents' last text and the approved text (word-level diff, 0 = untouched), averaged over approved posts | at most 20% |
| Tokens per post | tokens spent on the run's steps, divided by its posts | tracked, no target |
| Cost per post | dollars spent on the run's steps, divided by its posts (local models cost $0) | tracked, no target |

The **Dashboard** page adds run and post counts, a daily activity series, load per agent, editor score distribution and upcoming posts (`GET /api/dashboard`).

### Still to do

- **Research gate** (at least 95% of claims cited across the 5 seed briefs in `api/evals/briefs.json`): the runner exists (`python -m api.evals.research_gate`), but no result is recorded in the repo. It calls Tavily (about 20 searches) and the configured model for real.
- **Judge calibration:** needs at least 50 human-scored drafts. The Editor counts as calibrated when its scores are on average within 0.75 of yours and it agrees with you on pass/fail (4 or more) for at least 80% of them.
- **Deploy**, then a pilot with 2 to 3 agencies.

## Run locally (Windows, no Docker)

Prerequisites: Python 3.11+, Node 22 with pnpm, [Ollama](https://ollama.com), and a [Tavily](https://tavily.com) key for web search.

```powershell
python -m venv .venv
$env:DISABLE_SQLALCHEMY_CEXT = "1"   # see the Windows note below
.venv\Scripts\python -m pip install --no-binary sqlalchemy -r api\requirements.txt
.venv\Scripts\python -m api.devdb start
```

`api.devdb start` runs Postgres 16 + pgvector on `127.0.0.1:5433`, with data in `.pgdata/`, using the binaries bundled with `pgserver`. It is a separate process, so it keeps running across API restarts. Stop it with `python -m api.devdb stop`. Set `DATABASE_URL` to use any other Postgres.

Start the models and the API (`qwen3:8b` fits fully on an 8 GB GPU at a 16k context):

```powershell
ollama pull qwen3:8b
ollama pull nomic-embed-text
$env:TAVILY_API_KEY = "<your Tavily key>"
.venv\Scripts\python -m uvicorn api.main:app --port 8000
```

Issue an API key for your agency. Only its hash is stored, so copy it now. Running it again replaces the key:

```powershell
.venv\Scripts\python -m api.keys "Demo Agency"
```

Put it in `web/.env.local` (git-ignored) as `CF_API_KEY=<key>`. The web server adds it to every `/api` call, so it never reaches the browser. Anyone who can open the web app acts as that agency, so it is one agency per web deployment until user login is added.

```powershell
cd web; pnpm install; pnpm dev
```

Open http://localhost:3000, add a client under **Clients**, confirm its brand kit, then start a run under **Runs**.

With Docker: `docker compose up` starts Postgres, the API and the web app together (the API reaches Ollama on the host). Set `TOKEN_KEY` first.

### Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `LLM_PROVIDER` | `ollama` | `anthropic` switches to Claude Opus 5.5 / Haiku 5.5 (needs `ANTHROPIC_API_KEY`) |
| `OLLAMA_MODEL` | `qwen3:8b` | any Ollama model that honours JSON-schema `format` |
| `OLLAMA_NUM_CTX` | `16384` | context window. Calls that overflow it fail instead of being silently truncated |
| `OLLAMA_MAX_OUTPUT` | `4096` | output-token cap per call, so a repetition loop fails in about 2 minutes instead of filling the context |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Ollama server |
| `TAVILY_API_KEY` | none | web search for the Research agent |
| `DATABASE_URL` | local dev Postgres | any Postgres with pgvector |
| `TOKEN_KEY` | key in `.token_key`, created on first use | Fernet key that encrypts channel webhook URLs and tokens. Set it in any shared or deployed environment. Losing it makes stored channels unreadable |
| `PUBLISH_POLL_SECONDS` | `30` | how often the API publishes due posts. `0` turns the poller off |
| `PRODUCE_CONCURRENCY` | `1` | posts drafted at once. On one GPU, more just queue inside Ollama |
| `RUN_TOKEN_CAP` / `RUN_COST_CAP_USD` | `300000` / `10` | one run stops (status failed, reason shown) once it has used this much |
| `WORKSPACE_MONTHLY_TOKEN_CAP` / `WORKSPACE_MONTHLY_COST_CAP_USD` | `3000000` / `100` | per client per calendar month |
| `ALLOW_PRIVATE_URLS` | off | `1` allows private and local webhook URLs (local testing only) |

### Channels

Channels are webhooks. Point one at Zapier or Make (to LinkedIn, Mailchimp, WordPress and so on) or at your own endpoint. It receives `{channel, title, body, date, item_id, version}` with the token as a Bearer header.

### Windows note

Windows Smart App Control blocks SQLAlchemy's unsigned compiled extensions and the venv's `pip.exe`. Hence `python -m pip` and the pure-Python SQLAlchemy build above. Tavily is called over plain HTTP because `tavily-python` needs a native tokenizer.

## Tests and evals

Offline tests (fakes for Tavily and the LLM, own `cf_test` database):

```powershell
.venv\Scripts\python -m pytest api -q
```

Writing eval (about 20 minutes, appends a line to `api/evals/history.jsonl` and prints the last 10 runs):

```powershell
.venv\Scripts\python -m api.evals
.venv\Scripts\python -m api.evals --limit 5   # quick check
```

Each run also saves the drafts (`api/evals/out/writing-gate-*.md`) and a `-human.csv` beside them. Read the drafts, put your own 1 to 5 score in `human_score`, then:

```powershell
.venv\Scripts\python -m api.evals.calibrate
```

Research gate (calls Tavily and the model for real):

```powershell
.venv\Scripts\python -m api.evals.research_gate
```

## Layout

```
api/main.py              FastAPI routes: workspaces, brand kit, channels, runs, checkpoints, approval queue; publish poller
api/graph.py             LangGraph flow: research -> checkpoint 1 -> strategist -> checkpoint 2 -> produce per post
api/llm.py               LLM calls: Ollama (default) or Claude, structured output, cost
api/agents/brand.py      brand-kit extraction
api/agents/research.py   Research agent (Tavily search + LLM)
api/agents/web.py        Tavily search and page fetch
api/agents/strategist.py calendar slots (code) filled with topics (LLM)
api/agents/writer.py     drafts one post per channel rules
api/agents/editor.py     rubric scores (LLM) + banned-word, figure and length checks (code)
api/agents/production.py write -> review -> rewrite loop for one post
api/evals/               golden set, writing eval, research gate, judge calibration
api/publisher.py         sends scheduled, due posts to channel webhooks; the only code that decrypts credentials
api/keys.py              agency API keys (hashed); the key decides the tenant
api/metrics.py           pilot metrics per client and the dashboard data
api/db.py                SQLAlchemy models (every table has tenant_id)
api/devdb.py             start/stop the local dev Postgres
web/app/                 Next.js (Tailwind, Geist, Framer Motion): Runs, Dashboard, Clients, Metrics; proxies /api to FastAPI
web/middleware.ts        adds the agency key to /api calls server-side
PLAN.md                  build plan, phases and gates, pilot runbook
```
