"use client";
// Runs: every run for this agency as a filterable table, and a drawer to brief the agents for a new one.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, CaretRight, Flask, MagnifyingGlass, Plus, UsersThree, X } from "@phosphor-icons/react";
import { api, lines, type RunRow, type Workspace } from "./api";
import { Button, ChannelTag, Empty, ErrorNote, Field, PageHeader, RunStatus, Skeleton, cx } from "./_components/ui";
import { CHANNELS, ChannelPlan, ago, spring, when } from "./runs/parts";

const TABS: [string, string][] = [["all", "All"], ["waiting", "Needs review"], ["running", "Running"], ["done", "Done"], ["failed", "Failed"]];

// ---------- New run drawer ----------

function NewRun({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [form, setForm] = useState({ workspace_id: "", niche: "", goals: "", competitors: "", channels: CHANNELS, start_date: "" });
  const [freq, setFreq] = useState<Record<string, number>>({ blog: 4, linkedin: 8, email: 4 });
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const ready = workspaces?.filter((w) => w.brand_kit.confirmed_at) ?? [];

  useEffect(() => { api<Workspace[]>("/workspaces").then(setWorkspaces, (e) => setError(String(e))); }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    const { workspace_id, niche, goals, channels, start_date } = form;
    const frequency = Object.fromEntries(channels.map((c) => [c, freq[c]]));
    const brief = { niche, goals, channels, frequency, competitors: lines(form.competitors), ...(start_date && { start_date }) };
    setStarting(true);
    const r = await api("/runs", { workspace_id, brief }).catch((err) => setError(String(err)));
    setStarting(false);
    if (r) router.push(`/runs/${r.id}`);
  };
  const toggle = (c: string) =>
    setForm({ ...form, channels: form.channels.includes(c) ? form.channels.filter((x) => x !== c) : [...form.channels, c] });

  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-labelledby="new-run-title">
      <motion.div className="absolute inset-0 bg-zinc-950/20 backdrop-blur-[2px]" onClick={onClose}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.aside initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "spring", stiffness: 260, damping: 32 }}
        className="absolute inset-y-0 right-0 flex w-full max-w-[480px] flex-col border-l border-zinc-200 bg-zinc-50 shadow-[-24px_0_48px_-24px_rgba(24,24,27,0.18)]">
        <header className="flex items-start justify-between gap-4 border-b border-zinc-200 bg-white px-6 py-5">
          <div>
            <p className="eyebrow">New run</p>
            <h2 id="new-run-title" className="mt-1 text-lg font-semibold tracking-tight">Brief the agents</h2>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
            <X size={18} />
          </button>
        </header>

        {workspaces === null ? (
          <div className="flex flex-col gap-4 p-6"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-24" /></div>
        ) : ready.length === 0 ? (
          <div className="p-6">
            <Empty icon={<UsersThree size={20} weight="duotone" />} title="No client ready yet">
              A run needs a client with a confirmed brand kit. <Link href="/workspaces" className="font-medium text-accent-700 hover:underline">Add a client</Link> first.
            </Empty>
          </div>
        ) : (
          <form onSubmit={start} className="flex min-h-0 flex-1 flex-col">
            <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-6 py-6">
              <Field label="Client" htmlFor="ws">
                <select id="ws" required className="input" value={form.workspace_id} onChange={(e) => setForm({ ...form, workspace_id: e.target.value })}>
                  <option value="">Choose a client</option>
                  {ready.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </Field>
              <Field label="Niche" htmlFor="niche">
                <input id="niche" required className="input" placeholder="Residential real estate in Austin" value={form.niche}
                  onChange={(e) => setForm({ ...form, niche: e.target.value })} />
              </Field>
              <Field label="Goals" htmlFor="goals">
                <input id="goals" required className="input" placeholder="More seller leads this quarter" value={form.goals}
                  onChange={(e) => setForm({ ...form, goals: e.target.value })} />
              </Field>
              <Field label="Competitors" htmlFor="competitors" help="One per line, a name or a URL.">
                <textarea id="competitors" rows={3} className="input" value={form.competitors} onChange={(e) => setForm({ ...form, competitors: e.target.value })} />
              </Field>
              <Field label="Calendar start date" htmlFor="start" help="Leave empty to start tomorrow.">
                <input id="start" type="date" className="input" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
              </Field>
              <ChannelPlan channels={form.channels} freq={freq} toggle={toggle} setFreq={setFreq} />
              <ErrorNote>{error}</ErrorNote>
            </div>
            <footer className="flex items-center justify-between gap-3 border-t border-zinc-200 bg-white px-6 py-4">
              <p className="text-xs text-zinc-500">You review the research and the calendar before anything is written.</p>
              <Button variant="primary" disabled={!form.channels.length || starting} className="group shrink-0 pr-2">
                {starting ? "Starting" : "Start run"}
                <span className="grid size-6 place-items-center rounded-full bg-white/10 transition-transform duration-300 group-hover:translate-x-0.5">
                  <ArrowRight size={14} weight="bold" />
                </span>
              </Button>
            </footer>
          </form>
        )}
      </motion.aside>
    </div>
  );
}

// ---------- Table ----------

function Progress({ r }: { r: RunRow }) {
  if (!r.posts) return <span className="text-xs text-zinc-400">No posts yet</span>;
  const rest = r.posts - r.approved - r.to_review;
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-1.5 w-24 gap-[2px] overflow-hidden rounded-full bg-zinc-100" aria-hidden>
        {r.approved > 0 && <span className="bg-accent-600" style={{ flexGrow: r.approved }} />}
        {r.to_review > 0 && <span className="bg-amber-400" style={{ flexGrow: r.to_review }} />}
        {rest > 0 && <span className="bg-zinc-300" style={{ flexGrow: rest }} />}
      </div>
      <span className="font-mono text-xs text-zinc-600">{r.approved}/{r.posts}</span>
    </div>
  );
}

export default function Runs() {
  const router = useRouter();
  const [runs, setRuns] = useState<RunRow[] | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("all");
  const [q, setQ] = useState("");
  const [drawer, setDrawer] = useState(false);
  useEffect(() => { if (new URLSearchParams(location.search).get("new") === "1") setDrawer(true); }, []);

  useEffect(() => {
    const load = () => api<RunRow[]>("/runs").then((r) => { setRuns(r); setError(""); }, (e) => setError(String(e)));
    load();
    const t = setInterval(load, 4000); // ponytail: polling; SSE when agents stream steps
    return () => clearInterval(t);
  }, []);

  const count = (s: string) => runs?.filter((r) => s === "all" || r.status === s).length ?? 0;
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (runs ?? []).filter((r) => (tab === "all" || r.status === tab)
      && (!needle || [r.id, r.client, r.niche].some((x) => x.toLowerCase().includes(needle))));
  }, [runs, tab, q]);

  return (
    <main>
      <PageHeader eyebrow="Workspace" title="Runs"
        actions={<Button variant="primary" onClick={() => setDrawer(true)} className="self-start"><Plus size={16} weight="bold" />New run</Button>}>
        Each run researches, plans and writes a month of posts for one client. Open a run to review its checkpoints and approve posts.
      </PageHeader>
      {error && <div className="mb-6"><ErrorNote>{error}</ErrorNote></div>}

      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex gap-1 overflow-x-auto rounded-full border border-zinc-200 bg-white p-1" role="tablist" aria-label="Filter runs by status">
          {TABS.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={cx("relative flex shrink-0 items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                tab === k ? "text-white" : "text-zinc-600 hover:text-zinc-900")}>
              {tab === k && <motion.span layoutId="run-tab" className="absolute inset-0 rounded-full bg-zinc-900" transition={{ type: "spring", stiffness: 300, damping: 30 }} />}
              <span className="relative">{label}</span>
              <span className={cx("relative font-mono text-[10px]", tab === k ? "text-zinc-300" : "text-zinc-400")}>{count(k)}</span>
            </button>
          ))}
        </div>
        <label className="relative md:w-72">
          <span className="sr-only">Search runs</span>
          <MagnifyingGlass size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input className="input rounded-full pl-10" placeholder="Search client, niche or run ID" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>

      {runs === null ? (
        <div className="panel flex flex-col gap-3 p-5">{[0, 1, 2, 3].map((k) => <Skeleton key={k} className="h-12" />)}</div>
      ) : runs.length === 0 ? (
        <Empty icon={<Flask size={20} weight="duotone" />} title="No runs yet">
          Start a run to brief the agents for a client. <button onClick={() => setDrawer(true)} className="font-medium text-accent-700 hover:underline">New run</button>
        </Empty>
      ) : (
        <div className="panel overflow-x-auto">
          <table className="w-full min-w-[880px] text-sm">
            <thead>
              <tr className="whitespace-nowrap border-b border-zinc-100 text-left text-xs text-zinc-500">
                <th className="px-5 py-3.5 font-medium">Run</th>
                <th className="px-5 py-3.5 font-medium">Client</th>
                <th className="px-5 py-3.5 font-medium">Status</th>
                <th className="px-5 py-3.5 font-medium">Approved</th>
                <th className="px-5 py-3.5 text-right font-medium">To review</th>
                <th className="px-5 py-3.5 text-right font-medium">Cost</th>
                <th className="px-5 py-3.5 text-right font-medium">Started</th>
                <th className="w-10" />
              </tr>
            </thead>
            <motion.tbody initial="hidden" animate="show" variants={{ show: { transition: { staggerChildren: 0.03 } } }} className="divide-y divide-zinc-100">
              {shown.map((r) => (
                <motion.tr key={r.id} variants={{ hidden: { opacity: 0 }, show: { opacity: 1, transition: spring } }}
                  onClick={() => router.push(`/runs/${r.id}`)} className="group cursor-pointer transition-colors hover:bg-zinc-50/80">
                  <td className="px-5 py-4">
                    <Link href={`/runs/${r.id}`} onClick={(e) => e.stopPropagation()} className="font-mono text-sm text-zinc-900 hover:underline">{r.id.slice(0, 8)}</Link>
                    <p className="mt-0.5 max-w-[30ch] truncate text-xs text-zinc-500">{r.niche}</p>
                  </td>
                  <td className="px-5 py-4">
                    <p className="font-medium text-zinc-900">{r.client}</p>
                    <p className="mt-1 flex gap-3">{r.channels.map((c) => <ChannelTag key={c} channel={c} />)}</p>
                  </td>
                  <td className="px-5 py-4"><RunStatus status={r.status} /></td>
                  <td className="px-5 py-4"><Progress r={r} /></td>
                  <td className="px-5 py-4 text-right font-mono">{r.to_review ? <span className="text-amber-700">{r.to_review}</span> : <span className="text-zinc-400">0</span>}</td>
                  <td className="px-5 py-4 text-right font-mono text-zinc-700">${r.cost_usd.toFixed(3)}</td>
                  <td className="whitespace-nowrap px-5 py-4 text-right text-xs text-zinc-500" title={when(r.created_at)}>{ago(r.created_at)}</td>
                  <td className="pr-4"><CaretRight size={14} weight="bold" className="text-zinc-300 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-700" /></td>
                </motion.tr>
              ))}
            </motion.tbody>
          </table>
          {shown.length === 0 && <p className="px-5 py-10 text-center text-sm text-zinc-500">No runs match this filter.</p>}
        </div>
      )}

      <AnimatePresence>{drawer && <NewRun onClose={() => setDrawer(false)} />}</AnimatePresence>
    </main>
  );
}
