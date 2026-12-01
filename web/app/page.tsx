"use client";
// Run console: start a run, review research (checkpoint 1) and the calendar (checkpoint 2), then approve each post.
import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowClockwise, ArrowRight, CalendarBlank, CaretRight, Check, Minus, Plus, CheckCircle, ClockCounterClockwise, Flask, Lightning,
  LinkSimple, PaperPlaneTilt, PencilSimpleLine, Play, Stack, UsersThree, X,
} from "@phosphor-icons/react";
import { api, lines, type Workspace } from "./api";
import { Button, ChannelTag, Empty, ErrorNote, Field, PageHeader, Pill, RunStatus, Skeleton, cx, type Tone } from "./_components/ui";

type Claim = { id: number; kind: string; text: string; source_url: string | null; source_title: string | null };
type Research = { summary: string; claims: Claim[]; citation_rate: number; queries: string[] };
type Slot = { slot_id: number; date: string; channel: string; title: string; topic: string; angle: string; keyword: string; claim_ids: number[] };
type Review = { score: number; scores: Record<string, number>; flags: string[]; notes: string[]; passed: boolean;
  rounds: number; first: { score: number; flags: string[] } };
type Item = { id: string; slot_id: number; date: string; channel: string; title: string; status: string; body: string;
  score: number | null; version: number; editor: Partial<Review> & { edited?: boolean; rewrite_error?: string | null }; plan: { keyword?: string; angle?: string };
  history: { version: number; title: string; body: string; by: string; at: string }[];
  audit: { action: string; note: string; version: number; at: string }[];
  scheduled_at: string | null; publish_error: string | null };
type RunSummary = { id: string; status: string; created_at: string };
type RunDetail = RunSummary & {
  error: string | null;
  cost_usd: number;
  latency_ms: number;
  tokens: number;
  items: Item[];
  pending: { checkpoint: string; research?: Research; calendar?: Slot[] }[];
  state: { research?: Research };
  steps: { agent: string; latency_ms: number; tokens: number; cost_usd: number; prompt_version: string }[];
};

const CHANNELS = ["blog", "linkedin", "email"];
const spring = { type: "spring", stiffness: 100, damping: 20 } as const;
const list = { show: { transition: { staggerChildren: 0.05 } } };
const rise = { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: spring } };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const day = (d: string) => new Date(d + "T00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

// ---------- Pipeline ----------

const STAGES = [
  { label: "Research", icon: Flask },
  { label: "You review sources", icon: CheckCircle, human: true },
  { label: "Strategist plans", icon: CalendarBlank },
  { label: "You review calendar", icon: CheckCircle, human: true },
  { label: "Writer and Editor", icon: PencilSimpleLine },
  { label: "You approve posts", icon: PaperPlaneTilt, human: true },
];

function stage(run: RunDetail) {
  if (run.status === "done") return STAGES.length;
  if (run.pending[0]?.checkpoint === "research") return 1;
  if (run.pending[0]?.checkpoint === "calendar") return 3;
  if (run.items.length) return run.items.some((i) => i.status === "draft") ? 4 : 5;
  if (run.steps.some((s) => s.agent.startsWith("strateg"))) return 4;
  return run.state.research ? 2 : 0;
}

function Pipeline({ run }: { run: RunDetail }) {
  const at = stage(run);
  return (
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-6">
      {STAGES.map(({ label, icon: Icon, human }, k) => {
        const done = k < at, now = k === at && run.status !== "failed";
        return (
          <li key={label} className={cx("relative overflow-hidden rounded-2xl border px-3.5 py-3 transition-colors duration-500",
            done ? "border-zinc-200 bg-white" : now ? "border-accent-500/40 bg-accent-50/60" : "border-dashed border-zinc-200 bg-transparent")}>
            <div className="flex items-center justify-between">
              <Icon size={18} weight="duotone" className={done ? "text-zinc-700" : now ? "text-accent-700" : "text-zinc-400"} />
              {done ? <Check size={14} weight="bold" className="text-accent-600" />
                : now && <span className="size-2 rounded-full bg-accent-500 animate-breathe" aria-hidden />}
            </div>
            <p className={cx("mt-3 text-xs font-medium leading-snug", done || now ? "text-zinc-900" : "text-zinc-400")}>{label}</p>
            <p className="mt-0.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">{human ? "Checkpoint" : "Agent"}</p>
            {now && run.status === "running" && (
              <motion.span className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-accent-500"
                initial={{ scaleX: 0 }} animate={{ scaleX: [0, 1, 0], originX: [0, 0, 1] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }} />
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ---------- Checkpoints ----------

function Decision({ id, note, setNote, error, label, children }:
  { id: string; note: string; setNote: (v: string) => void; error: string; label: string; children: React.ReactNode }) {
  return (
    <div className="mt-6 flex flex-col gap-4 border-t border-zinc-100 pt-6">
      <Field label={label} htmlFor={id} help="Only sent when you reject. Tell the agent what to do differently.">
        <input id={id} className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. focus on first-time sellers" />
      </Field>
      <ErrorNote>{error}</ErrorNote>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function Tick({ on, onChange, children }: { on: boolean; onChange: () => void; children: React.ReactNode }) {
  return (
    <label className={cx("group flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition-all duration-200",
      on ? "border-zinc-200 bg-white hover:border-zinc-300" : "border-dashed border-zinc-200 bg-zinc-50 opacity-60")}>
      <input type="checkbox" className="peer sr-only" checked={on} onChange={onChange} />
      <span className={cx("mt-0.5 grid size-5 shrink-0 place-items-center rounded-md border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent-500/40",
        on ? "border-accent-600 bg-accent-600 text-white" : "border-zinc-300 bg-white")}>
        {on && <Check size={12} weight="bold" />}
      </span>
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}

function useDecision(run: RunDetail, onDone: () => void) {
  const [rejected, setRejected] = useState<number[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const toggle = (id: number) => setRejected(rejected.includes(id) ? rejected.filter((x) => x !== id) : [...rejected, id]);
  const decide = (approved: boolean) => {
    setBusy(true);
    api(`/runs/${run.id}/resume`, { approved, note, rejected_ids: approved ? rejected : [] })
      .then(onDone, (e) => setError(String(e))).finally(() => setBusy(false));
  };
  return { rejected, toggle, note, setNote, error, busy, decide };
}

function ResearchReview({ run, onDone }: { run: RunDetail; onDone: () => void }) {
  const r = run.pending[0].research!;
  const d = useDecision(run, onDone);
  const cited = Math.round(r.citation_rate * 100);
  return (
    <section className="panel p-6 md:p-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="eyebrow">Checkpoint 1</p>
          <h3 className="mt-1.5 text-xl font-semibold tracking-tight">Review the research</h3>
          <p className="mt-2 max-w-[65ch] text-sm leading-relaxed text-zinc-600">{r.summary}</p>
        </div>
        <div className="shrink-0 rounded-2xl bg-zinc-50 px-4 py-3 text-right">
          <p className="font-mono text-2xl font-medium tracking-tight">{cited}<span className="text-base text-zinc-400">%</span></p>
          <p className="text-xs text-zinc-500">claims with a source</p>
        </div>
      </div>
      <p className="mt-6 text-xs text-zinc-500">Untick a claim to keep it out of every post.</p>
      <motion.div variants={list} initial="hidden" animate="show" className="mt-3 grid grid-cols-1 gap-2">
        {r.claims.map((c) => (
          <motion.div key={c.id} variants={rise}>
            <Tick on={!d.rejected.includes(c.id)} onChange={() => d.toggle(c.id)}>
              <span className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">{c.kind.replace("_", " ")}</span>
              <span className="block text-sm leading-relaxed text-zinc-800">{c.text}</span>
              {c.source_url ? (
                <a href={c.source_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
                  className="mt-1.5 inline-flex items-center gap-1 text-xs text-accent-700 hover:underline">
                  <LinkSimple size={12} />{c.source_title || "source"}
                </a>
              ) : <Pill tone="rose" className="mt-1.5">Uncited</Pill>}
            </Tick>
          </motion.div>
        ))}
      </motion.div>
      <Decision id="note" label="Note for a re-run" note={d.note} setNote={d.setNote} error={d.error}>
        <Button variant="accent" disabled={d.busy} onClick={() => d.decide(true)}>
          <Check size={16} weight="bold" />Approve {r.claims.length - d.rejected.length} claims
        </Button>
        <Button disabled={d.busy} onClick={() => d.decide(false)}><ArrowClockwise size={16} />Reject and re-run research</Button>
      </Decision>
    </section>
  );
}

function CalendarReview({ run, onDone }: { run: RunDetail; onDone: () => void }) {
  const cal = run.pending[0].calendar!;
  const d = useDecision(run, onDone);
  const dates = [...new Set(cal.map((s) => s.date))];
  return (
    <section className="panel p-6 md:p-8">
      <p className="eyebrow">Checkpoint 2</p>
      <h3 className="mt-1.5 text-xl font-semibold tracking-tight">Review the calendar</h3>
      <p className="mt-2 text-sm text-zinc-600">{cal.length} posts planned. Untick a post to drop it. Writing starts after you approve.</p>
      <div className="mt-6 grid grid-cols-1 gap-6">
        {dates.map((date) => (
          <div key={date} className="grid grid-cols-1 gap-3 md:grid-cols-[120px_1fr]">
            <p className="pt-3.5 font-mono text-xs text-zinc-500">{day(date)}</p>
            <div className="grid grid-cols-1 gap-2">
              {cal.filter((s) => s.date === date).map((s) => (
                <Tick key={s.slot_id} on={!d.rejected.includes(s.slot_id)} onChange={() => d.toggle(s.slot_id)}>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><ChannelTag channel={s.channel} />
                    <span className="font-mono text-[11px] text-zinc-400">{s.keyword}</span></span>
                  <span className="mt-1 block text-sm font-medium text-zinc-900">{s.title}</span>
                  <span className="mt-0.5 block text-sm leading-relaxed text-zinc-600">{s.angle}</span>
                  <span className="mt-1.5 block font-mono text-[11px] text-zinc-400">Facts: {s.claim_ids.join(", ") || "none"}</span>
                </Tick>
              ))}
            </div>
          </div>
        ))}
      </div>
      <Decision id="cal-note" label="Note for a re-plan" note={d.note} setNote={d.setNote} error={d.error}>
        <Button variant="accent" disabled={d.busy} onClick={() => d.decide(true)}>
          <Play size={16} weight="fill" />Approve {cal.length - d.rejected.length} posts and start writing
        </Button>
        <Button disabled={d.busy} onClick={() => d.decide(false)}><ArrowClockwise size={16} />Reject and re-plan</Button>
      </Decision>
    </section>
  );
}

// ---------- Approval queue ----------

function itemStatus(i: Item): [string, Tone, boolean?] {
  switch (i.status) {
    case "draft": return ["Writing", "blue", true];
    case "scheduled": return [`Scheduled ${when(i.scheduled_at!)}`, "neutral"];
    case "publishing": return ["Publishing", "blue", true];
    case "published": return ["Published", "accent"];
    case "failed": return ["Publish failed", "rose"];
    case "rejected": return ["Rejected", "neutral"];
  }
  if (i.editor.edited) return i.editor.flags?.length ? ["Edited, checks failing", "amber"] : ["Edited, ready", "accent"];
  return i.editor.passed ? [`Passed ${i.score}/5`, "accent"] : [`Needs attention ${i.score}/5`, "amber"];
}

function QueueItem({ i, onDone }: { i: Item; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(i.title);
  const [body, setBody] = useState(i.body);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const changed = title !== i.title || body !== i.body;
  const act = (action: string) => {
    setPending(true);
    api(`/items/${i.id}`, { action, note, ...(action === "edit" && { title, body }) })
      .then(() => { setError(""); setNote(""); onDone(); }, (e) => setError(String(e))).finally(() => setPending(false));
  };
  const busy = ["draft", "publishing", "published"].includes(i.status);
  const [label, tone, live] = itemStatus(i);
  const notes = i.editor.notes?.filter((n) => !i.editor.flags?.includes(n)) ?? [];

  return (
    <motion.li layout variants={rise} className={cx("rounded-2xl border bg-white transition-shadow", open ? "border-zinc-300 shadow-soft" : "border-zinc-200/80")}>
      <button onClick={() => setOpen(!open)} aria-expanded={open}
        className="grid w-full grid-cols-[1fr_auto] items-center gap-3 px-4 py-3.5 text-left md:grid-cols-[92px_100px_1fr_auto]">
        <span className="hidden font-mono text-xs text-zinc-500 md:block">{day(i.date)}</span>
        <span className="hidden md:block"><ChannelTag channel={i.channel} /></span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-zinc-900">{i.title}</span>
          <span className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-zinc-400 md:hidden">{day(i.date)} · {i.channel}</span>
        </span>
        <span className="flex items-center gap-2">
          <Pill tone={tone} live={live}>{label}</Pill>
          <span className="hidden font-mono text-[11px] text-zinc-400 sm:inline">v{i.version}</span>
        </span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}
            className="border-t border-zinc-100 px-4 pb-5 pt-5">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div className="flex flex-col gap-4">
                <Field label="Title" htmlFor={`t-${i.id}`}>
                  <input id={`t-${i.id}`} className="input" value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} />
                </Field>
                <Field label="Body" htmlFor={`b-${i.id}`}>
                  <textarea id={`b-${i.id}`} className="input min-h-[320px] resize-y leading-relaxed" rows={14} value={body} disabled={busy}
                    onChange={(e) => setBody(e.target.value)} />
                </Field>
              </div>
              <aside className="flex flex-col gap-5">
                {i.editor.scores && (
                  <div>
                    <p className="eyebrow">Editor scores</p>
                    <dl className="mt-3 grid grid-cols-1 gap-2">
                      {Object.entries(i.editor.scores).map(([k, v]) => (
                        <div key={k} className="grid grid-cols-[1fr_auto] items-center gap-3">
                          <dt className="text-xs capitalize text-zinc-600">{k.replace("_", " ")}</dt>
                          <dd className="flex items-center gap-2">
                            <span className="flex gap-0.5">{[1, 2, 3, 4, 5].map((n) => (
                              <span key={n} className={cx("h-1.5 w-3 rounded-full", n <= v ? "bg-accent-500" : "bg-zinc-200")} />
                            ))}</span>
                            <span className="w-3 font-mono text-xs text-zinc-700">{v}</span>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}
                {i.editor.first && (
                  <p className="text-xs text-zinc-500">First draft scored <span className="font-mono text-zinc-800">{i.editor.first.score}/5</span>,
                    {" "}{i.editor.rounds ?? 1} agent round(s)</p>
                )}
                {!!i.editor.flags?.length && (
                  <ul className="grid grid-cols-1 gap-1.5">{i.editor.flags.map((n, k) => (
                    <li key={k} className="rounded-xl bg-rose-50 px-3 py-2 text-xs leading-relaxed text-rose-800">{n}</li>))}</ul>
                )}
                {!!notes.length && (
                  <ul className="grid grid-cols-1 gap-1.5">{notes.map((n, k) => (
                    <li key={k} className="rounded-xl bg-zinc-50 px-3 py-2 text-xs leading-relaxed text-zinc-600">{n}</li>))}</ul>
                )}
                {i.publish_error && <ErrorNote>Publish failed: {i.publish_error}</ErrorNote>}
                {i.editor.rewrite_error && <ErrorNote>{i.editor.rewrite_error}</ErrorNote>}
              </aside>
            </div>

            {!busy && (
              <div className="mt-6 flex flex-col gap-4 border-t border-zinc-100 pt-5">
                <Field label="Note" htmlFor={`n-${i.id}`} help="A reason for the record, or instructions for a rewrite.">
                  <input id={`n-${i.id}`} className="input" value={note} onChange={(e) => setNote(e.target.value)} />
                </Field>
                <div className="flex flex-wrap gap-2">
                  {changed && <Button variant="primary" disabled={pending} onClick={() => act("edit")}><Check size={16} weight="bold" />Save edit</Button>}
                  {!changed && ["in_review", "failed"].includes(i.status) &&
                    <Button variant="accent" disabled={pending} onClick={() => act("approve")}><CalendarBlank size={16} weight="bold" />Approve and schedule</Button>}
                  {!changed && ["in_review", "rejected", "failed"].includes(i.status) &&
                    <Button disabled={pending} onClick={() => act("rewrite")}><Lightning size={16} />Ask agents to rewrite</Button>}
                  {["in_review", "scheduled", "failed"].includes(i.status) &&
                    <Button variant="danger" disabled={pending} onClick={() => act("reject")}><X size={16} />Reject</Button>}
                </div>
              </div>
            )}
            {error && <div className="mt-4"><ErrorNote>{error}</ErrorNote></div>}

            {(i.history.length > 0 || i.audit.length > 0) && (
              <details className="group mt-6 rounded-2xl bg-zinc-50 px-4 py-3">
                <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-medium text-zinc-600">
                  <ClockCounterClockwise size={14} />History: {i.history.length} earlier version(s), {i.audit.length} action(s)
                </summary>
                <ol className="mt-3 grid grid-cols-1 gap-1.5 border-l border-zinc-200 pl-4">
                  {i.audit.map((a, k) => (
                    <li key={k} className="text-xs text-zinc-600">
                      <span className="font-mono text-zinc-400">{when(a.at)}</span> <span className="font-medium text-zinc-800">{a.action}</span> v{a.version}
                      {a.note && <span className="text-zinc-500">: {a.note}</span>}
                    </li>
                  ))}
                </ol>
                {i.history.map((h) => (
                  <details key={h.version} className="mt-3">
                    <summary className="cursor-pointer text-xs text-zinc-500">v{h.version} by {h.by}, replaced {when(h.at)}</summary>
                    <pre className="mt-2 whitespace-pre-wrap rounded-xl bg-white p-3 font-sans text-xs leading-relaxed text-zinc-700">{h.title}{"\n\n"}{h.body}</pre>
                  </details>
                ))}
              </details>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.li>
  );
}

function Queue({ items, onDone }: { items: Item[]; onDone: () => void }) {
  const count = (s: string) => items.filter((i) => i.status === s).length;
  const stats: [string, number][] = [["To review", count("in_review")], ["Scheduled", count("scheduled")], ["Published", count("published")]];
  if (count("draft")) stats.push(["Being written", count("draft")]);
  return (
    <section>
      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="eyebrow">Approval queue</p>
          <h3 className="mt-1.5 text-xl font-semibold tracking-tight">Posts</h3>
        </div>
        <dl className="flex gap-5">
          {stats.map(([k, v]) => (
            <div key={k}><dt className="text-[11px] text-zinc-500">{k}</dt><dd className="font-mono text-lg font-medium">{v}</dd></div>
          ))}
        </dl>
      </div>
      <motion.ul variants={list} initial="hidden" animate="show" className="grid grid-cols-1 gap-2">
        {items.map((i) => <QueueItem key={`${i.id}-${i.version}-${i.status}`} i={i} onDone={onDone} />)}
      </motion.ul>
    </section>
  );
}

// ---------- Run detail ----------

function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="px-5 py-4">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-1 font-mono text-xl font-medium tracking-tight text-zinc-900">{value}{unit && <span className="ml-1 text-sm text-zinc-400">{unit}</span>}</dd>
    </div>
  );
}

function RunView({ run, onDone }: { run: RunDetail; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-6">
          <div>
            <p className="eyebrow">Run</p>
            <h2 className="mt-1 font-mono text-lg font-medium">{run.id.slice(0, 8)}</h2>
          </div>
          <RunStatus status={run.status} />
        </div>
        <div className="px-6 py-5"><Pipeline run={run} /></div>
        {run.status === "running" && (
          <p className="px-6 pb-5 text-sm text-zinc-500">Research and planning take about a minute; each post a minute or two.</p>
        )}
        {run.error && <div className="px-6 pb-5"><ErrorNote>Run failed: {run.error}</ErrorNote></div>}
        <dl className="grid grid-cols-2 divide-x divide-y divide-zinc-100 border-t border-zinc-100 md:grid-cols-4 md:divide-y-0">
          <Stat label="Agent steps" value={String(run.steps.length)} />
          <Stat label="Agent time" value={(run.latency_ms / 60000).toFixed(1)} unit="min" />
          <Stat label="Tokens" value={run.tokens.toLocaleString()} />
          <Stat label="Cost" value={`$${run.cost_usd.toFixed(3)}`} />
        </dl>
      </div>

      {run.pending[0]?.checkpoint === "research" && <ResearchReview key={run.steps.length} run={run} onDone={onDone} />}
      {run.pending[0]?.checkpoint === "calendar" && <CalendarReview key={run.steps.length} run={run} onDone={onDone} />}
      {run.items.length > 0 && <Queue items={run.items} onDone={onDone} />}

      {run.steps.length > 0 && (
        <details className="panel group px-6 py-4">
          <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium">
            <span className="flex items-center gap-2"><Stack size={16} weight="duotone" />Agent trace</span>
            <span className="font-mono text-xs text-zinc-400">{run.steps.length} steps</span>
          </summary>
          <ol className="mt-4 divide-y divide-zinc-100">
            {run.steps.map((s, k) => (
              <li key={k} className="grid grid-cols-[24px_1fr_auto] items-center gap-3 py-2.5 text-xs md:grid-cols-[24px_140px_1fr_80px_90px_80px]">
                <span className="font-mono text-zinc-400">{k + 1}</span>
                <span className="font-medium capitalize text-zinc-800">{s.agent}</span>
                <span className="hidden font-mono text-zinc-400 md:block">{s.prompt_version}</span>
                <span className="text-right font-mono text-zinc-600">{(s.latency_ms / 1000).toFixed(1)} s</span>
                <span className="hidden text-right font-mono text-zinc-600 md:block">{s.tokens.toLocaleString()} tok</span>
                <span className="hidden text-right font-mono text-zinc-600 md:block">${s.cost_usd.toFixed(4)}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

// ---------- Brief: channel plan ----------

const SHADE: Record<string, string> = { blog: "bg-accent-700", linkedin: "bg-accent-500", email: "bg-accent-100" };

// Posts per 30 days per channel: a toggle row with a stepper, plus a stacked bar showing the mix.
function ChannelPlan({ channels, freq, toggle, setFreq }: {
  channels: string[]; freq: Record<string, number>; toggle: (c: string) => void; setFreq: (f: Record<string, number>) => void;
}) {
  const total = channels.reduce((a, c) => a + freq[c], 0);
  const step = (c: string, d: number) => setFreq({ ...freq, [c]: Math.min(30, Math.max(1, freq[c] + d)) });
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-3 flex w-full items-baseline justify-between text-sm font-medium text-zinc-800">
        <span>Channels</span>
        <span className="font-mono text-xs font-normal text-zinc-500">
          <motion.span key={total} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="inline-block text-zinc-900">{total}</motion.span> posts / 30 days
        </span>
      </legend>

      <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-zinc-100" aria-hidden>
        {CHANNELS.filter((c) => channels.includes(c)).map((c) => (
          <motion.span key={c} layout transition={spring} className={cx("h-full rounded-full", SHADE[c])} style={{ flexGrow: freq[c] }} />
        ))}
      </div>

      <div className="mt-1 divide-y divide-zinc-100 rounded-2xl border border-zinc-200 bg-white">
        {CHANNELS.map((c) => {
          const on = channels.includes(c);
          return (
            <div key={c} className="flex items-center gap-3 px-3 py-2.5">
              <button type="button" role="switch" aria-checked={on} onClick={() => toggle(c)}
                className="flex flex-1 items-center gap-3 rounded-lg text-left">
                <span className={cx("relative h-5 w-9 shrink-0 rounded-full transition-colors duration-300", on ? "bg-accent-600" : "bg-zinc-200")}>
                  <motion.span layout transition={{ type: "spring", stiffness: 500, damping: 30 }}
                    className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow-sm", on ? "right-0.5" : "left-0.5")} />
                </span>
                <span className={cx("flex items-center gap-2 transition-opacity", !on && "opacity-50")}>
                  <span className={cx("size-1.5 rounded-full", SHADE[c])} aria-hidden />
                  <ChannelTag channel={c} />
                </span>
              </button>
              <div className={cx("flex items-center rounded-full border border-zinc-200 transition-opacity", !on && "pointer-events-none opacity-30")}>
                <button type="button" aria-label={`Fewer ${c} posts`} onClick={() => step(c, -1)} disabled={!on || freq[c] <= 1}
                  className="grid size-7 place-items-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 active:scale-90 disabled:opacity-30">
                  <Minus size={12} weight="bold" />
                </button>
                <input type="number" min={1} max={30} aria-label={`${c} posts per 30 days`} value={freq[c]} disabled={!on}
                  onChange={(e) => setFreq({ ...freq, [c]: Math.min(30, Math.max(1, Number(e.target.value) || 1)) })}
                  className="w-7 appearance-none bg-transparent text-center font-mono text-sm text-zinc-900 outline-none [&::-webkit-inner-spin-button]:appearance-none" />
                <button type="button" aria-label={`More ${c} posts`} onClick={() => step(c, 1)} disabled={!on || freq[c] >= 30}
                  className="grid size-7 place-items-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 active:scale-90 disabled:opacity-30">
                  <Plus size={12} weight="bold" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {!channels.length && <p className="text-xs text-rose-600">Turn on at least one channel.</p>}
    </fieldset>
  );
}

// ---------- Run history ----------

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
function ago(iso: string) {
  const s = (new Date(iso).getTime() - Date.now()) / 1000;
  for (const [unit, n] of [["day", 86400], ["hour", 3600], ["minute", 60]] as const)
    if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), unit);
  return "just now";
}

const NODE: Record<string, string> = { done: "bg-accent-500", failed: "bg-rose-500", waiting: "bg-amber-500", running: "bg-sky-500" };

// A timeline of runs: a rail with one status node per run, newest first.
function RunHistory({ runs, openId, open }: { runs: RunSummary[] | null; openId?: string; open: (id: string) => void }) {
  const count = (s: string) => runs?.filter((r) => r.status === s).length ?? 0;
  return (
    <section>
      <div className="mb-4 flex items-baseline justify-between">
        <p className="eyebrow">Recent runs</p>
        {!!runs?.length && (
          <p className="font-mono text-[11px] text-zinc-400">
            {count("done")} done{count("failed") > 0 && <> · <span className="text-rose-600">{count("failed")} failed</span></>}
            {count("waiting") > 0 && <> · <span className="text-amber-700">{count("waiting")} waiting</span></>}
          </p>
        )}
      </div>
      {runs === null ? (
        <div className="grid grid-cols-1 gap-3">{[0, 1, 2].map((k) => <Skeleton key={k} className="h-14 rounded-2xl" />)}</div>
      ) : runs.length === 0 ? (
        <Empty icon={<ClockCounterClockwise size={20} weight="duotone" />} title="No runs yet">
          Fill in the brief above. Each run lands here with its status.
        </Empty>
      ) : (
        <motion.ol variants={list} initial="hidden" animate="show" className="relative grid grid-cols-1">
          <span className="absolute bottom-6 left-[15px] top-6 w-px bg-zinc-200" aria-hidden />
          {runs.map((r) => {
            const active = r.id === openId;
            return (
              <motion.li key={r.id} variants={rise} className="relative">
                <button onClick={() => open(r.id)} aria-current={active}
                  className={cx("group grid w-full grid-cols-[32px_1fr_auto] items-center gap-3 rounded-2xl py-3 pr-3 text-left transition-colors duration-200 active:scale-[0.99]",
                    active ? "bg-white shadow-soft ring-1 ring-zinc-200" : "hover:bg-white/70")}>
                  <span className="grid place-items-center">
                    <span className={cx("relative grid size-[11px] place-items-center rounded-full ring-4 ring-zinc-50", NODE[r.status] ?? "bg-zinc-400",
                      active && "ring-white")}>
                      {r.status === "running" && <span className={cx("absolute inset-0 rounded-full animate-ping", NODE.running)} />}
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="font-mono text-sm text-zinc-900">{r.id.slice(0, 8)}</span>
                      <span className={cx("text-xs font-medium", r.status === "failed" ? "text-rose-600" : r.status === "done" ? "text-zinc-500" : "text-zinc-700")}>
                        {r.status === "done" ? "Done" : r.status === "failed" ? "Failed" : r.status === "waiting" ? "Needs review" : "Running"}
                      </span>
                    </span>
                    <span className="block text-[11px] text-zinc-400" title={when(r.created_at)}>{ago(r.created_at)}</span>
                  </span>
                  <CaretRight size={14} weight="bold"
                    className={cx("text-zinc-300 transition-all duration-300 group-hover:translate-x-0.5 group-hover:text-zinc-600", active && "text-accent-600")} />
                </button>
              </motion.li>
            );
          })}
        </motion.ol>
      )}
    </section>
  );
}

// ---------- Page ----------

export default function Home() {
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [form, setForm] = useState({ workspace_id: "", niche: "", goals: "", competitors: "", channels: CHANNELS, start_date: "" });
  const [freq, setFreq] = useState<Record<string, number>>({ blog: 4, linkedin: 8, email: 4 });
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const ready = workspaces?.filter((w) => w.brand_kit.confirmed_at) ?? [];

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
    setStarting(true);
    const r = await api("/runs", { workspace_id, brief }).catch((err) => setError(String(err)));
    setStarting(false);
    if (r) open(r.id);
  };
  const toggleChannel = (c: string) =>
    setForm({ ...form, channels: form.channels.includes(c) ? form.channels.filter((x) => x !== c) : [...form.channels, c] });

  return (
    <main>
      <PageHeader eyebrow="Console" title="Runs">
        Brief the agents, check their sources and plan, then approve each post before it goes out.
      </PageHeader>
      {error && <div className="mb-6"><ErrorNote>{error}</ErrorNote></div>}

      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[360px_minmax(0,1fr)]">
        <div className="flex flex-col gap-10">
          {workspaces === null ? (
            <div className="panel flex flex-col gap-4 p-6"><Skeleton className="h-5 w-24" /><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
          ) : ready.length === 0 ? (
            <Empty icon={<UsersThree size={20} weight="duotone" />} title="No client ready yet">
              A run needs a client with a confirmed brand kit. <Link href="/workspaces" className="font-medium text-accent-700 hover:underline">Add a client</Link> first.
            </Empty>
          ) : (
            <form onSubmit={start} className="panel flex flex-col gap-5 p-6">
              <div>
                <p className="eyebrow">New run</p>
                <h2 className="mt-1.5 text-lg font-semibold tracking-tight">Brief the agents</h2>
              </div>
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
              <ChannelPlan channels={form.channels} freq={freq} toggle={toggleChannel} setFreq={setFreq} />
              <Button variant="primary" disabled={!form.channels.length || starting} className="group h-12 w-full justify-between pl-6 pr-2">
                <span>{starting ? "Starting the agents" : "Start run"}</span>
                <span className="grid size-8 place-items-center rounded-full bg-white/10 transition-transform duration-300 group-hover:translate-x-0.5">
                  <ArrowRight size={16} weight="bold" />
                </span>
              </Button>
            </form>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-10">
        <AnimatePresence mode="wait">
          {run ? (
            <motion.div key={run.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={spring}>
              <RunView run={run} onDone={() => open(run.id)} />
            </motion.div>
          ) : (
            <motion.div key="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <Empty icon={<Flask size={20} weight="duotone" />} title="No run open">
                Start a run from the brief, or open a recent one. The pipeline, checkpoints and approval queue show up here.
              </Empty>
            </motion.div>
          )}
        </AnimatePresence>
        <RunHistory runs={runs} openId={run?.id} open={open} />
        </div>
      </div>
    </main>
  );
}
