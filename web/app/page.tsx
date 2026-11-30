"use client";
// Run console: start a run for a client, review research claim by claim (checkpoint 1), watch it finish.
import { useEffect, useState } from "react";
import { api, lines, type Workspace } from "./api";

type Claim = { id: number; kind: string; text: string; source_url: string | null; source_title: string | null };
type Research = { summary: string; claims: Claim[]; citation_rate: number; queries: string[] };
type Slot = { slot_id: number; date: string; channel: string; title: string; topic: string; angle: string; keyword: string; claim_ids: number[] };
type Review = { score: number; scores: Record<string, number>; flags: string[]; notes: string[]; passed: boolean;
  rounds: number; first: { score: number; flags: string[] } };
type Item = { id: string; slot_id: number; date: string; channel: string; title: string; status: string; body: string;
  score: number | null; version: number; editor: Partial<Review>; plan: { keyword?: string; angle?: string } };
type RunSummary = { id: string; status: string; created_at: string };
type RunDetail = RunSummary & {
  error: string | null;
  cost_usd: number;
  tokens: number;
  items: Item[];
  pending: { checkpoint: string; research?: Research; calendar?: Slot[] }[];
  state: { research?: Research };
  steps: { agent: string; latency_ms: number; tokens: number; cost_usd: number; prompt_version: string }[];
};

const CHANNELS = ["blog", "linkedin", "email"];
const field = { width: "100%", boxSizing: "border-box" as const };

function ResearchReview({ run, onDone }: { run: RunDetail; onDone: () => void }) {
  const r = run.pending[0].research!;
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

function CalendarReview({ run, onDone }: { run: RunDetail; onDone: () => void }) {
  const cal = run.pending[0].calendar!;
  const [removed, setRemoved] = useState<number[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const toggle = (id: number) => setRemoved(removed.includes(id) ? removed.filter((x) => x !== id) : [...removed, id]);
  const decide = (approved: boolean) =>
    api(`/runs/${run.id}/resume`, { approved, note, rejected_ids: approved ? removed : [] }).then(onDone, (e) => setError(String(e)));
  const dates = [...new Set(cal.map((s) => s.date))];
  // ponytail: list grouped by date; month grid with drag-to-reschedule comes with the Phase 3 calendar view
  return (
    <div style={{ border: "1px solid #ccc", padding: 12 }}>
      <h3 style={{ marginTop: 0 }}>Checkpoint 2: review the calendar ({cal.length} posts)</h3>
      <p>Untick a post to drop it. Writing starts after you approve.</p>
      {dates.map((d) => (
        <div key={d}>
          <h4 style={{ marginBottom: 4 }}>{new Date(d + "T00:00").toDateString()}</h4>
          {cal.filter((s) => s.date === d).map((s) => (
            <label key={s.slot_id} style={{ display: "block", marginBottom: 6 }}>
              <input type="checkbox" checked={!removed.includes(s.slot_id)} onChange={() => toggle(s.slot_id)} />{" "}
              <small>[{s.channel}]</small> <strong>{s.title}</strong>: {s.angle}{" "}
              <small>(keyword: {s.keyword}; facts: {s.claim_ids.join(", ") || "none"})</small>
            </label>
          ))}
        </div>
      ))}
      <label htmlFor="cal-note">Note for a re-plan (used when you reject)</label>
      <input id="cal-note" value={note} onChange={(e) => setNote(e.target.value)} style={field} />
      {error && <p role="alert" style={{ color: "crimson" }}>{error}</p>}
      <p style={{ display: "flex", gap: 8 }}>
        <button onClick={() => decide(true)}>Approve {cal.length - removed.length} posts and start writing</button>
        <button onClick={() => decide(false)}>Reject and re-plan</button>
      </p>
    </div>
  );
}

function itemStatus(i: Item) {
  if (i.status === "draft") return "writing…";
  return i.editor.passed ? `passed ${i.score}/5` : `needs attention (${i.score}/5)`;
}

function Drafts({ items }: { items: Item[] }) {
  return (
    <>
      <h3>Drafts ({items.filter((i) => i.status !== "draft").length} of {items.length} done)</h3>
      {items.map((i) => (
        <details key={i.id} style={{ borderBottom: "1px solid #ddd", padding: "6px 0" }}>
          <summary>
            {i.date} · {i.channel} · <strong>{i.title}</strong> · {itemStatus(i)}
            {i.version > 1 && ` · ${i.version} rounds`}
          </summary>
          {i.editor.first && (
            <p><small>First draft: {i.editor.first.score}/5{i.editor.first.flags.length ? `, failed checks: ${i.editor.first.flags.join("; ")}` : ""}</small></p>
          )}
          {i.editor.scores && (
            <p><small>Latest scores: {Object.entries(i.editor.scores).map(([k, v]) => `${k.replace("_", " ")} ${v}`).join(", ")}</small></p>
          )}
          {!!i.editor.notes?.length && <ul>{i.editor.notes.map((n, k) => <li key={k}><small>{n}</small></li>)}</ul>}
          <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", background: "#f6f6f6", padding: 8 }}>{i.body || "(not written yet)"}</pre>
        </details>
      ))}
    </>
  );
}

export default function Home() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [form, setForm] = useState({ workspace_id: "", niche: "", goals: "", competitors: "", channels: CHANNELS, start_date: "" });
  const [freq, setFreq] = useState<Record<string, number>>({ blog: 4, linkedin: 8, email: 4 });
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
    const { workspace_id, niche, goals, channels, start_date } = form;
    const frequency = Object.fromEntries(channels.map((c) => [c, freq[c]]));
    const brief = { niche, goals, channels, frequency, competitors: lines(form.competitors), ...(start_date && { start_date }) };
    const r = await api("/runs", { workspace_id, brief })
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
          <p>
            <label htmlFor="start">Calendar start date (default: tomorrow)</label>
            <input id="start" type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} style={field} />
          </p>
          <fieldset>
            <legend>Channels and posts per 30 days</legend>
            {CHANNELS.map((c) => (
              <span key={c} style={{ marginRight: 16, whiteSpace: "nowrap" }}>
                <label>
                  <input type="checkbox" checked={form.channels.includes(c)} onChange={() => toggleChannel(c)} /> {c}
                </label>{" "}
                <input type="number" min={1} max={30} aria-label={`${c} posts per 30 days`} value={freq[c]}
                  disabled={!form.channels.includes(c)} onChange={(e) => setFreq({ ...freq, [c]: Number(e.target.value) })} style={{ width: 48 }} />
              </span>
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
          {run.status === "running" && <p>Agents working… (research and planning take about a minute; each post a minute or two)</p>}
          {run.error && <p role="alert" style={{ color: "crimson" }}>Run failed: {run.error}</p>}
          {run.pending[0]?.checkpoint === "research" && <ResearchReview key={run.steps.length} run={run} onDone={() => open(run.id)} />}
          {run.pending[0]?.checkpoint === "calendar" && <CalendarReview key={run.steps.length} run={run} onDone={() => open(run.id)} />}
          {run.items.length > 0 && <Drafts items={run.items} />}
          <h3>Steps ({run.tokens} tokens, ${run.cost_usd.toFixed(3)})</h3>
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
