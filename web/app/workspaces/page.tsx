"use client";
// Client onboarding: create a workspace, review the extracted brand kit, edit and confirm it.
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CaretDown, Check, Globe, Plugs, Plus, Sparkle, UsersThree } from "@phosphor-icons/react";
import { api, lines, type BrandKit, type Workspace } from "../api";
import { Button, ChannelTag, Empty, ErrorNote, Field, PageHeader, Pill, Skeleton, cx } from "../_components/ui";

const spring = { type: "spring", stiffness: 100, damping: 20 } as const;

function KitEditor({ ws, onSaved }: { ws: Workspace; onSaved: () => void }) {
  const k = ws.brand_kit;
  const [f, setF] = useState({
    voice: k.voice, audience: k.audience, topics: k.topics.join("\n"), banned_words: k.banned_words.join("\n"),
    dos: k.dos.join("\n"), donts: k.donts.join("\n"),
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof f) => (e: React.ChangeEvent<HTMLTextAreaElement>) => setF({ ...f, [key]: e.target.value });

  const save = () => {
    setSaving(true);
    api<BrandKit>(`/workspaces/${ws.id}/brand-kit`, {
      voice: f.voice, audience: f.audience, topics: lines(f.topics), banned_words: lines(f.banned_words),
      dos: lines(f.dos), donts: lines(f.donts),
    }, "PUT").then(onSaved, (e) => setError(String(e))).finally(() => setSaving(false));
  };

  const box = (key: keyof typeof f, label: string, rows = 4, help?: string) => (
    <Field label={label} htmlFor={`${ws.id}-${key}`} help={help}>
      <textarea id={`${ws.id}-${key}`} rows={rows} className="input leading-relaxed" value={f[key]} onChange={set(key)} />
    </Field>
  );
  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="eyebrow">Brand kit</p>
        <p className="mt-1.5 text-sm text-zinc-600">Extracted from the samples. Every agent reads this before it writes.</p>
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-[3fr_2fr]">
        {box("voice", "Voice", 4)}
        {box("audience", "Audience", 4)}
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {box("topics", "Topics", 5, "One per line.")}
        {box("banned_words", "Banned words", 5, "One per line. The Editor flags any post that uses them.")}
        {box("dos", "Do", 5, "One per line.")}
        {box("donts", "Don't", 5, "One per line.")}
      </div>
      <ErrorNote>{error}</ErrorNote>
      <div>
        <Button variant={k.confirmed_at ? "primary" : "accent"} disabled={saving} onClick={save}>
          <Check size={16} weight="bold" />{k.confirmed_at ? "Save changes" : "Confirm brand kit"}
        </Button>
      </div>
    </div>
  );
}

const CHANNELS = ["blog", "linkedin", "email"];

// Where approved posts go: a webhook per channel (Zapier, Make, a CMS endpoint). Stored encrypted, never shown again.
function Connections({ ws }: { ws: Workspace }) {
  const [list, setList] = useState<{ channel: string; created_at: string }[] | null>(null);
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
    <form onSubmit={save} className="flex flex-col gap-5 border-t border-zinc-100 pt-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="eyebrow">Publishing channels</p>
          <p className="mt-1.5 max-w-[60ch] text-sm text-zinc-600">A webhook per channel. Tokens are encrypted and never shown again; saving a channel again replaces it.</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {list === null ? <Skeleton className="h-7 w-32" /> : CHANNELS.map((c) => {
            const on = list.some((x) => x.channel === c);
            return <Pill key={c} tone={on ? "accent" : "neutral"} live={on ? false : undefined} className={on ? "" : "opacity-60"}>
              {c === "linkedin" ? "LinkedIn" : c[0].toUpperCase() + c.slice(1)}{on ? "" : ": not connected"}</Pill>;
          })}
        </div>
      </div>
      <div className="grid grid-cols-1 items-end gap-4 md:grid-cols-[140px_2fr_1fr_auto]">
        <Field label="Channel" htmlFor={`${ws.id}-ch`}>
          <select id={`${ws.id}-ch`} className="input" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}>
            {CHANNELS.map((c) => <option key={c} value={c}>{c === "linkedin" ? "LinkedIn" : c[0].toUpperCase() + c.slice(1)}</option>)}
          </select>
        </Field>
        <Field label="Webhook URL" htmlFor={`${ws.id}-url`}>
          <input id={`${ws.id}-url`} type="url" required className="input" placeholder="https://hooks.zapier.com/..." value={f.url}
            onChange={(e) => setF({ ...f, url: e.target.value })} />
        </Field>
        <Field label="Token (optional)" htmlFor={`${ws.id}-tok`}>
          <input id={`${ws.id}-tok`} type="password" autoComplete="off" className="input" placeholder="Sent as Bearer" value={f.token}
            onChange={(e) => setF({ ...f, token: e.target.value })} />
        </Field>
        <Button variant="primary"><Plugs size={16} />Save channel</Button>
      </div>
      <ErrorNote>{error}</ErrorNote>
    </form>
  );
}

export default function Workspaces() {
  const [list, setList] = useState<Workspace[] | null>(null);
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
      <PageHeader eyebrow="Workspaces" title="Clients">
        Each client gets a brand kit the agents follow, and the channels approved posts are sent to.
      </PageHeader>

      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="order-2 lg:order-1">
          {list === null ? (
            <div className="grid grid-cols-1 gap-2">{[0, 1, 2].map((k) => <Skeleton key={k} className="h-[72px] rounded-2xl" />)}</div>
          ) : list.length === 0 ? (
            <Empty icon={<UsersThree size={20} weight="duotone" />} title="No clients yet">
              Add a client with a few sample posts. The agents read them and draft a brand kit for you to confirm.
            </Empty>
          ) : (
            <motion.ul initial="hidden" animate="show" variants={{ show: { transition: { staggerChildren: 0.05 } } }} className="grid grid-cols-1 gap-2">
              {list.map((ws) => {
                const isOpen = open === ws.id;
                return (
                  <motion.li key={ws.id} layout variants={{ hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: spring } }}
                    className={cx("rounded-3xl border bg-white transition-shadow", isOpen ? "border-zinc-300 shadow-soft" : "border-zinc-200/80")}>
                    <button onClick={() => setOpen(isOpen ? null : ws.id)} aria-expanded={isOpen}
                      className="flex w-full items-center gap-4 px-5 py-4 text-left">
                      <span className="grid grid-cols-1 size-10 shrink-0 place-items-center rounded-2xl bg-zinc-900 font-mono text-sm font-medium text-white">
                        {ws.name.slice(0, 2).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-zinc-900">{ws.name}</span>
                        <span className="flex items-center gap-1 truncate text-xs text-zinc-500">
                          {ws.url && <><Globe size={12} />{ws.url.replace(/^https?:\/\//, "")}</>}
                        </span>
                      </span>
                      {ws.brand_kit.confirmed_at ? <Pill tone="accent" live={false}>Brand kit confirmed</Pill> : <Pill tone="amber" live>Needs review</Pill>}
                      <CaretDown size={16} className={cx("shrink-0 text-zinc-400 transition-transform duration-300", isOpen && "rotate-180")} />
                    </button>
                    <AnimatePresence initial={false}>
                      {isOpen && (
                        <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}
                          className="flex flex-col gap-6 border-t border-zinc-100 px-5 pb-6 pt-6">
                          <KitEditor key={ws.brand_kit.confirmed_at ?? "draft"} ws={ws} onSaved={load} />
                          <Connections ws={ws} />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.li>
                );
              })}
            </motion.ul>
          )}
        </section>

        <form onSubmit={create} className="panel order-1 flex flex-col gap-5 p-6 lg:sticky lg:top-8 lg:order-2">
          <div>
            <p className="eyebrow">New client</p>
            <h2 className="mt-1.5 text-lg font-semibold tracking-tight">Add a client</h2>
          </div>
          <Field label="Client name" htmlFor="name">
            <input id="name" required className="input" placeholder="Harbor & Pine Realty" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Website URL" htmlFor="url">
            <input id="url" type="url" className="input" placeholder="https://" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
          </Field>
          <Field label="Sample posts" htmlFor="samples" help={<>Paste a few past posts. Separate them with a line containing <code className="font-mono text-zinc-700">---</code></>}>
            <textarea id="samples" rows={7} className="input leading-relaxed" value={form.samples} onChange={(e) => setForm({ ...form, samples: e.target.value })} />
          </Field>
          <ErrorNote>{error}</ErrorNote>
          <Button variant="primary" disabled={busy} className="w-full">
            {busy ? <><Sparkle size={16} className="animate-breathe" />Extracting brand kit</> : <><Plus size={16} weight="bold" />Create and extract brand kit</>}
          </Button>
          {busy && <p className="text-xs text-zinc-500">The local model reads the samples; this takes about a minute.</p>}
        </form>
      </div>
    </main>
  );
}
