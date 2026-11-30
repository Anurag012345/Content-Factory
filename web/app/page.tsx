"use client";
// Phase 0 run console: start a run, see it pause at checkpoint 1, approve or reject, watch it finish.
import { useEffect, useState } from "react";

type RunSummary = { id: string; status: string; created_at: string };
type RunDetail = RunSummary & {
  pending: { checkpoint: string; research: { summary: string } }[];
  state: { calendar?: { day: number; channel: string; topic: string }[] };
  steps: { agent: string; latency_ms: number; at: string }[];
};

const api = (path: string, body?: object) =>
  fetch(`/api${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${r.status} ${r.statusText}`))));

export default function Home() {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [brief, setBrief] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const refresh = () =>
    Promise.all([api("/runs").then(setRuns), run && api(`/runs/${run.id}`).then(setRun)])
      .then(() => setError(""), (e) => setError(String(e)));

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 2000); // ponytail: polling; swap for SSE when real agents stream steps
    return () => clearInterval(t);
  }, [run?.id]);

  const open = (id: string) => api(`/runs/${id}`).then(setRun).catch((e) => setError(String(e)));
  const start = async () => {
    const r = await api("/runs", { brief }).catch((e) => setError(String(e)));
    if (r) { setBrief(""); open(r.id); }
  };
  const decide = async (approved: boolean) => {
    await api(`/runs/${run!.id}/resume`, { approved, note }).catch((e) => setError(String(e)));
    setNote("");
    open(run!.id);
  };

  return (
    <main>
      <h1>Content Factory</h1>
      {error && <p role="alert" style={{ color: "crimson" }}>{error}</p>}

      <form onSubmit={(e) => { e.preventDefault(); start(); }}>
        <label htmlFor="brief">New run brief</label>
        <div style={{ display: "flex", gap: 8 }}>
          <input id="brief" value={brief} onChange={(e) => setBrief(e.target.value)} required style={{ flex: 1 }} />
          <button>Start run</button>
        </div>
      </form>

      <h2>Runs</h2>
      <ul>
        {runs.map((r) => (
          <li key={r.id}>
            <button onClick={() => open(r.id)}>{r.id.slice(0, 8)}</button> {r.status}
          </li>
        ))}
      </ul>

      {run && (
        <section>
          <h2>Run {run.id.slice(0, 8)} — {run.status}</h2>
          {run.pending.map((p) => (
            <div key={p.checkpoint} style={{ border: "1px solid #ccc", padding: 12 }}>
              <strong>Checkpoint: {p.checkpoint}</strong>
              <p>{p.research.summary}</p>
              <label htmlFor="note">Note (sent back on reject)</label>
              <input id="note" value={note} onChange={(e) => setNote(e.target.value)} style={{ width: "100%" }} />
              <p style={{ display: "flex", gap: 8 }}>
                <button onClick={() => decide(true)}>Approve</button>
                <button onClick={() => decide(false)}>Reject and re-run</button>
              </p>
            </div>
          ))}
          {run.state.calendar && (
            <ul>{run.state.calendar.map((c) => <li key={c.day}>Day {c.day} · {c.channel} · {c.topic}</li>)}</ul>
          )}
          <h3>Steps</h3>
          <ol>{run.steps.map((s, i) => <li key={i}>{s.agent} ({s.latency_ms} ms)</li>)}</ol>
        </section>
      )}
    </main>
  );
}
