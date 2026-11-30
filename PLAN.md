# Content Factory — Build Plan

Source design: "Content Factory: Multi-Agent Marketing Platform – Project Scope" (Claude Doc).
Goal: one client goes from brief → approved, scheduled 30-day calendar (blog, LinkedIn, email) with 2 human checkpoints, < $0.50 per approved item.

## Decisions (cuts vs. the design doc, on purpose)

| Design doc says | Build this first | Add the full version when |
| --- | --- | --- |
| LangGraph **or** Claude Agent SDK | **LangGraph** — `interrupt()` gives the 2 checkpoints, Postgres checkpointer gives resume/re-run of one step | never needs to change |
| Redis + Celery/RQ workers | Run the graph in an async FastAPI background task; LangGraph `Send` for parallel drafting | runs > a few minutes or > 1 concurrent user (pilot) |
| Clerk / Auth0 | NextAuth (email magic link) + `tenant_id` on every row | white-label / SSO is requested |
| S3 bucket | Local `uploads/` folder behind one `storage.py` | first deploy |
| Langfuse + Sentry | `steps` table (tokens, cost, latency, prompt version) shown in Run console | Phase 4 |
| Designer agent generates images | Text-only image briefs | after the pilot gate |
| LinkedIn + CMS + email | **Email (Resend) or WordPress only**; copy-to-clipboard export as fallback | LinkedIn API access is approved (apply in week 1) |

Models: local `qwen3:8b` via Ollama for every agent (free, runs on the RTX 4060), with Claude available via `LLM_PROVIDER=anthropic` for quality comparisons. Embeddings: local `nomic-embed-text` (768 dims) in Phase 2.

## Repo layout

```
api/            FastAPI app
  main.py       routes
  db.py         SQLAlchemy models + pgvector
  graph.py      LangGraph: orchestrator + all agent nodes
  agents/       one file per agent prompt + output schema (Pydantic)
  tools/        search, fetch, publish
  evals/        golden set + rubric runner
web/            Next.js + Tailwind
docker-compose.yml   postgres(pgvector) + api + web
```

## Phases (each ends at a gate — don't start the next until it passes)

### Phase 0 — Skeleton (week 1)
- docker-compose with Postgres + pgvector; FastAPI `/health`; Next.js app talking to it.
- Data model: `Agency, Workspace, BrandKit, BrandSample(embedding), Campaign, Run, Step, ContentItem, Approval`. Every table has `tenant_id`.
- Hello-world LangGraph: 2 nodes + 1 `interrupt()` + Postgres checkpointer, resumed via an API call.
- Collect 5 real/realistic briefs + sample posts (seed of the golden set). Apply for LinkedIn API.
- **Gate:** a run pauses, survives an API restart, and resumes from the UI.

### Phase 1 — Brand kit + Research (weeks 2–3)
- Workspace onboarding: URL + sample posts → Haiku extracts draft brand kit → user edits/confirms.
- Store sample posts. (Embedding them moved to Phase 2, where the Writer first reads them; use local `nomic-embed-text`, 768 dims.)
- Research agent: web search + page fetch → structured JSON (`claims[]` each with `source_url`). Fetched pages are treated as data; this agent has no publish tools.
- Research view with accept/reject per item → **Checkpoint 1**.
- **Gate:** 5 seed briefs produce research with ≥ 95% claims cited.

### Phase 2 — Strategist + Writer/Editor loop (weeks 4–5)
- Code lays out the calendar slots (dates × channels from posts-per-month); the Strategist fills each slot with topic, angle, keyword and the claim ids it draws on. Code validates slots and ids. → **Checkpoint 2** (list grouped by date; month grid with drag-to-reschedule moves to Phase 3).
- Writer drafts each item via `Send` fan-out (concurrency 1 by default: one local GPU), with the 3 most similar brand samples (local `nomic-embed-text`, embedded in one batch per run).
- Editor scores on the 5-point rubric (voice, facts, clarity, CTA, policy); code checks banned words, figures not in the facts, and length, and fails a draft regardless of score. Score < 4 or a failed check → rewrite, max 2 rounds, then hand to human.
- **Gate:** first-draft rubric avg ≥ 4/5 **and** ≥ 80% of first drafts pass the code checks, on synthetic fixed research for the 5 seed briefs; tokens and seconds per item measured. The rubric is self-scored by the same 8B model, so it is uncalibrated until Phase 4's human-scored set; spot-check the saved drafts.

### Phase 3 — Approval queue + Publisher (week 6) ✅
- Approval queue: draft beside score, inline edit (re-runs the code checks), approve/reject/rewrite, version history, audit log (Approval rows). An edit voids an earlier approval.
- Publisher accepts only `status=scheduled` and claims each item atomically, so it is sent once; only it decrypts channel credentials (Fernet, never in prompts). Channels are webhooks (Zapier/Make/own endpoint); native LinkedIn/Mailchimp/WordPress adapters can wait until a pilot client needs one.
- Scheduling: a 30 s poller thread in the API publishes due items (09:00 UTC on the post's date). A failed publish stays failed until re-approved.
- Run console: live step list, agent time and tokens per run. "Re-run one step" = the queue's rewrite (one Writer + Editor round with the reviewer's note); research and calendar re-runs are the checkpoint rejects.
- Calendar month grid with drag-to-reschedule: not built; the queue lists posts by date. Add if pilots ask.
- **Gate:** full brief → scheduled calendar end-to-end in < 2 h agent time, < 30 min human time.

### Phase 4 — Evals, guardrails, deploy (weeks 7–8)
- Golden set to 20–30 briefs; `python -m api.evals` runs it and prints score/cost/latency per prompt version. LLM judge calibrated on ~50 human scores.
- Cross-tenant read test, spend caps per run/workspace, retry ceiling.
- Add Redis worker + Langfuse/Sentry here if needed; deploy (Fly.io/Render) with a public demo link.
- **Gate:** eval suite green, live link, 2-min demo video.

### Phase 5 — Pilot (weeks 9–12)
- 2–3 agencies, real clients, 4 weeks. Track approval rate, edit distance, cost per item.
- Built: `api/metrics.py`, `GET /api/metrics` and the **Metrics** page show, per client: approval rate (approved out of decided), how many were approved untouched, words changed by reviewers (difflib word diff between the agents' last version and the approved one), and tokens and $ per post. `python -m api.metrics [days]` shows every agency for the operator.
- Needs first: the deploy (Phase 4) or one deployment per agency, since the web app acts as one agency (one `CF_API_KEY` per web deployment).
- Onboarding per agency: `python -m api.keys "<Agency>"` → set `CF_API_KEY` for its web deployment → it adds clients, confirms brand kits, connects channel webhooks (Zapier/Make).
- Weekly: `python -m api.metrics 7`, read 5 approved and all rejected posts per agency, note what reviewers changed; turn repeat edits into Writer/Editor prompt changes and check them with `python -m api.evals` before shipping.
- Proposed targets (to confirm): approval rate ≥ 70%, words changed ≤ 20%, ≥ 30% of posts approved untouched by week 4; cost per post tracked, not targeted, until Claude vs local is decided.
- Phase-2 modules (client portal, analytics, white-label, Stripe) only on pilot feedback.

## Thin 4–6 week cut (if time is short)
Phases 0–3 with: no Designer, email/CMS only, no parallel workers, evals = the 5 seed briefs.

## Open questions
- Niche for the first 3 months (real estate / SaaS / e-commerce)?
- Search + keyword provider (cost decides: e.g. Tavily/Brave + a cheap SEO API)?
- College timeline: is 8 weeks realistic, or take the thin cut?
