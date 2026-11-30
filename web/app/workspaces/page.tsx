"use client";
// Client onboarding: create a workspace, review the extracted brand kit, edit and confirm it.
import { useEffect, useState } from "react";
import { api, lines, type BrandKit, type Workspace } from "../api";

const field = { width: "100%", boxSizing: "border-box" as const };

function KitEditor({ ws, onSaved }: { ws: Workspace; onSaved: () => void }) {
  const k = ws.brand_kit;
  const [f, setF] = useState({
    voice: k.voice, audience: k.audience, topics: k.topics.join("\n"), banned_words: k.banned_words.join("\n"),
    dos: k.dos.join("\n"), donts: k.donts.join("\n"),
  });
  const [error, setError] = useState("");
  const set = (key: keyof typeof f) => (e: React.ChangeEvent<HTMLTextAreaElement>) => setF({ ...f, [key]: e.target.value });

  const save = () =>
    api<BrandKit>(`/workspaces/${ws.id}/brand-kit`, {
      voice: f.voice, audience: f.audience, topics: lines(f.topics), banned_words: lines(f.banned_words),
      dos: lines(f.dos), donts: lines(f.donts),
    }, "PUT").then(onSaved, (e) => setError(String(e)));

  const box = (key: keyof typeof f, label: string, rows = 3) => (
    <p>
      <label htmlFor={`${ws.id}-${key}`}>{label}</label>
      <textarea id={`${ws.id}-${key}`} rows={rows} value={f[key]} onChange={set(key)} style={field} />
    </p>
  );
  return (
    <div>
      {box("voice", "Voice")}
      {box("audience", "Audience", 2)}
      {box("topics", "Topics (one per line)")}
      {box("banned_words", "Banned words (one per line)")}
      {box("dos", "Do (one per line)")}
      {box("donts", "Don't (one per line)")}
      {error && <p role="alert" style={{ color: "crimson" }}>{error}</p>}
      <button onClick={save}>{k.confirmed_at ? "Save changes" : "Confirm brand kit"}</button>
    </div>
  );
}

const CHANNELS = ["blog", "linkedin", "email"];

// Where approved posts go: a webhook per channel (Zapier, Make, a CMS endpoint). Stored encrypted, never shown again.
function Connections({ ws }: { ws: Workspace }) {
  const [list, setList] = useState<{ channel: string; created_at: string }[]>([]);
  const [f, setF] = useState({ channel: "blog", url: "", token: "" });
  const [error, setError] = useState("");
  const load = () => api(`/workspaces/${ws.id}/connections`).then(setList, (e) => setError(String(e)));
  useEffect(() => { load(); }, [ws.id]);
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    api(`/workspaces/${ws.id}/connections/${f.channel}`, { url: f.url, token: f.token }, "PUT")
      .then(() => { setF({ ...f, url: "", token: "" }); setError(""); load(); }, (err) => setError(String(err)));
  };
  return (
    <form onSubmit={save} style={{ marginTop: 12 }}>
      <h3>Publishing channels</h3>
      <p>Connected: {list.length ? list.map((c) => c.channel).join(", ") : "none yet"}. Saving a channel again replaces it.</p>
      <p style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "end" }}>
        <label>Channel<br />
          <select value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}>
            {CHANNELS.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label style={{ flex: "2 1 240px" }}>Webhook URL<br />
          <input type="url" required value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} style={field} />
        </label>
        <label style={{ flex: "1 1 160px" }}>Token (optional, sent as Bearer)<br />
          <input type="password" autoComplete="off" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} style={field} />
        </label>
        <button>Save channel</button>
      </p>
      {error && <p role="alert" style={{ color: "crimson" }}>{error}</p>}
    </form>
  );
}

export default function Workspaces() {
  const [list, setList] = useState<Workspace[]>([]);
  const [form, setForm] = useState({ name: "", url: "", samples: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const load = () => api<Workspace[]>("/workspaces").then((l) => { setList(l); setError(""); }, (e) => setError(String(e)));
  useEffect(() => { load(); }, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const samples = form.samples.split(/\n\s*---\s*\n/).map((s) => s.trim()).filter(Boolean);
      const ws = await api<Workspace>("/workspaces", { name: form.name, url: form.url || null, samples });
      setForm({ name: "", url: "", samples: "" });
      setOpen(ws.id);
      await load();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main>
      <h1>Clients</h1>
      <form onSubmit={create} style={{ border: "1px solid #ccc", padding: 12 }}>
        <h2 style={{ marginTop: 0 }}>Add a client</h2>
        <p>
          <label htmlFor="name">Client name</label>
          <input id="name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} style={field} />
        </p>
        <p>
          <label htmlFor="url">Website URL</label>
          <input id="url" type="url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} style={field} />
        </p>
        <p>
          <label htmlFor="samples">Sample posts (separate posts with a line containing ---)</label>
          <textarea id="samples" rows={6} value={form.samples} onChange={(e) => setForm({ ...form, samples: e.target.value })} style={field} />
        </p>
        <button disabled={busy}>{busy ? "Extracting brand kit…" : "Create and extract brand kit"}</button>
      </form>
      {error && <p role="alert" style={{ color: "crimson" }}>{error}</p>}

      <ul style={{ listStyle: "none", padding: 0 }}>
        {list.map((ws) => (
          <li key={ws.id} style={{ borderBottom: "1px solid #ddd", padding: "8px 0" }}>
            <button onClick={() => setOpen(open === ws.id ? null : ws.id)} aria-expanded={open === ws.id}>
              {ws.name}
            </button>{" "}
            {ws.brand_kit.confirmed_at ? "brand kit confirmed" : <strong>brand kit needs review</strong>}
            {open === ws.id && (
              <>
                <KitEditor key={ws.brand_kit.confirmed_at ?? "draft"} ws={ws} onSaved={load} />
                <Connections ws={ws} />
              </>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
