"use client";
// Run console: start a run for a client, review research claim by claim (checkpoint 1), watch it finish.
import { useEffect, useState } from "react";
import { api, lines, type Workspace } from "./api";

type Claim = { id: number; kind: string; text: string; source_url: string | null; source_title: string | null };
type Research = { summary: string; claims: Claim[]; citation_rate: number; queries: string[] };
type RunSummary = { id: string; status: string; created_at: string };
type RunDetail = RunSummary & {
  error: string | null;
  cost_usd: number;
  pending: { checkpoint: string; research: Research }[];
  state: { calendar?: { day: number; channel: string; topic: string }[]; research?: Research };
  steps: { agent: string; latency_ms: number; tokens: number; cost_usd: number; prompt_version: string }[];
};

const CHANNELS = ["blog", "linkedin", "email"];
const field = { width: "100%", boxSizing: "border-box" as const };

function ResearchReview({ run, onDone }: { run: RunDetail; onDone: () => void }) {
  const r = run.pending[0].research;
  const [rejected, setRejected] = useState<number[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const toggle = (id: number) => setRejected(rejected.includes(id) ? rejected.filter((x) => x !== id) : [...rejected, id]);
  const decide = (approved: boolean) =>
    api(`/runs/${run.id}/resume`, { approved, note, rejected_ids: approved ? rejected : [] }).then(onDone, (e) => setError(String(e)));

  return (
    <div style={{ border: "1px solid #ccc", padding: 12 }}>
      <h3 style={{ marginTop: 0 }}>Checkpoint 1: review research</h3>
      <p>{r.summary}</p>
      <p>Cited: {Math.round(r.citation_rate * 100)}% of claims. Untick a claim to drop it.</p>
      <ul style={{ listStyle: "none", padding: 0 }}>
        {r.claims.map((c) => (
          <li key={c.id} style={{ marginBottom: 8 }}>
            <label>
              <input type="checkbox" checked={!rejected.includes(c.id)} onChange={() => toggle(c.id)} />{" "}
              <small>[{c.kind.replace("_", " ")}]</small> {c.text}
            </label>{" "}
            {c.source_url ? (
              <a href={c.source_url} target="_blank" rel="noreferrer">{c.source_title || "source"}</a>
            ) : (
              <strong style={{ color: "crimson" }}>uncited</strong>
            )}
          </li>
        ))}
      </ul>
      <label htmlFor="note">Note for a re-run (used when you reject)</label>
      <input id="note" value={note} onChange={(e) => setNote(e.target.value)} style={field} />
      {error && <p role="alert" style={{ color: "crimson" }}>{error}</p>}
      <p style={{ display: "flex", gap: 8 }}>
        <button onClick={() => decide(true)}>Approve {r.claims.length - rejected.length} claims</button>
        <button onClick={() => decide(false)}>Reject and re-run research</button>
      </p>
    </div>
  );
}

export default function Home() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [form, setForm] = useState({ workspace_id: "", niche: "", goals: "", competitors: "", channels: CHANNELS });
  const [error, setError] = useState("");
  const ready = workspaces.filter((w) => w.brand_kit.confirmed_at);

  const refresh = () =>
    Promise.all([api("/runs").then(setRuns), run && api(`/runs/${run.id}`).then(setRun)])
      .then(() => setError(""), (e) => setError(String(e)));

  useEffect(() => { api<Workspace[]>("/workspaces").then(setWorkspaces, (e) => setError(String(e))); }, []);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 2000); // ponytail: polling; swap for SSE when agents stream steps
    return () => clearInterval(t);
  }, [run?.id]);

  const open = (id: string) => api(`/runs/${id}`).then(setRun, (e) => setError(String(e)));
  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    const { workspace_id, niche, goals, channels } = form;
    const r = await api("/runs", { workspace_id, brief: { niche, goals, channels, competitors: lines(form.competitors) } })
      .catch((err) => setError(String(err)));
    if (r) open(r.id);
  };
  const toggleChannel = (c: string) =>
    setForm({ ...form, channels: form.channels.includes(c) ? form.channels.filter((x) => x !== c) : [...form.channels, c] });

  return (
    <main>
      <h1>Runs</h1>
      {error && <p role="alert" style={{ color: "crimson" }}>{error}</p>}

      {ready.length === 0 ? (
        <p>No client with a confirmed brand kit yet. <a href="/workspaces">Add a client</a> first.</p>
      ) : (
        <form onSubmit={start} style={{ border: "1px solid #ccc", padding: 12 }}>
          <h2 style={{ marginTop: 0 }}>New run</h2>
          <p>
            <label htmlFor="ws">Client</label>
            <select id="ws" required value={form.workspace_id} onChange={(e) => setForm({ ...form, workspace_id: e.target.value })} style={field}>
              <option value="">Choose…</option>
              {ready.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </p>
          <p>
            <label htmlFor="niche">Niche</label>
            <input id="niche" required placeholder="e.g. residential real estate in Austin" value={form.niche}
              onChange={(e) => setForm({ ...form, niche: e.target.value })} style={field} />
          </p>
          <p>
            <label htmlFor="goals">Goals</label>
            <input id="goals" required placeholder="e.g. more seller leads this quarter" value={form.goals}
              onChange={(e) => setForm({ ...form, goals: e.target.value })} style={field} />
          </p>
          <p>
            <label htmlFor="competitors">Competitors (one per line, name or URL)</label>
            <textarea id="competitors" rows={3} value={form.competitors} onChange={(e) => setForm({ ...form, competitors: e.target.value })} style={field} />
          </p>
          <fieldset>
            <legend>Channels</legend>
            {CHANNELS.map((c) => (
              <label key={c} style={{ marginRight: 12 }}>
                <input type="checkbox" checked={form.channels.includes(c)} onChange={() => toggleChannel(c)} /> {c}
              </label>
            ))}
          </fieldset>
          <p><button disabled={!form.channels.length}>Start run</button></p>
        </form>
      )}

      <h2>Recent runs</h2>
      <ul>
        {runs.map((r) => (
          <li key={r.id}>
            <button onClick={() => open(r.id)}>{r.id.slice(0, 8)}</button> {r.status}
          </li>
        ))}
      </ul>

      {run && (
        <section>
          <h2>Run {run.id.slice(0, 8)}: {run.status}</h2>
          {run.status === "running" && <p>Agents working… (research takes up to a minute)</p>}
          {run.error && <p role="alert" style={{ color: "crimson" }}>Run failed: {run.error}</p>}
          {run.pending[0]?.checkpoint === "research" && <ResearchReview key={run.steps.length} run={run} onDone={() => open(run.id)} />}
          {run.state.calendar && (
            <>
              <h3>Calendar (stub until Phase 2)</h3>
              <ul>{run.state.calendar.map((c) => <li key={c.day}>Day {c.day} · {c.channel} · {c.topic}</li>)}</ul>
            </>
          )}
          <h3>Steps (total ${run.cost_usd.toFixed(3)})</h3>
          <ol>
            {run.steps.map((s, i) => (
              <li key={i}>{s.agent} · {s.prompt_version} · {(s.latency_ms / 1000).toFixed(1)} s · {s.tokens} tokens · ${s.cost_usd.toFixed(4)}</li>
            ))}
          </ol>
        </section>
      )}
    </main>
  );
}
