"use client";
// Run building blocks shared by the Runs list and the run detail page: checkpoints, the approval queue and the channel plan.
import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowClockwise, ArrowRight, CalendarBlank, CaretRight, Check, Minus, Plus, CheckCircle, ClockCounterClockwise, Flask, Lightning,
  LinkSimple, PaperPlaneTilt, PencilSimpleLine, Play, Stack, UsersThree, X,
} from "@phosphor-icons/react";
import { api, lines, type Workspace } from "../api";
import { Button, ChannelTag, Empty, ErrorNote, Field, PageHeader, Pill, RunStatus, Skeleton, cx, type Tone } from "../_components/ui";

export type Claim = { id: number; kind: string; text: string; source_url: string | null; source_title: string | null };
export type Research = { summary: string; claims: Claim[]; citation_rate: number; queries: string[] };
export type Slot = { slot_id: number; date: string; channel: string; title: string; topic: string; angle: string; keyword: string; claim_ids: number[] };
export type Review = { score: number; scores: Record<string, number>; flags: string[]; notes: string[]; passed: boolean;
  rounds: number; first: { score: number; flags: string[] } };
export type Item = { id: string; slot_id: number; date: string; channel: string; title: string; status: string; body: string;
  score: number | null; version: number; editor: Partial<Review> & { edited?: boolean; rewrite_error?: string | null }; plan: { keyword?: string; angle?: string };
  history: { version: number; title: string; body: string; by: string; at: string }[];
  audit: { action: string; note: string; version: number; at: string }[];
  scheduled_at: string | null; publish_error: string | null };
export type RunSummary = { id: string; status: string; created_at: string };
export type RunDetail = RunSummary & {
  client: string;
  brief: { niche: string; goals: string; channels: string[]; competitors: string[]; start_date: string; frequency: Record<string, number> };
  error: string | null;
  cost_usd: number;
  latency_ms: number;
  tokens: number;
  items: Item[];
  pending: { checkpoint: string; research?: Research; calendar?: Slot[] }[];
  state: { research?: Research };
  steps: { agent: string; at: string; latency_ms: number; tokens: number; cost_usd: number; prompt_version: string }[];
};

export const CHANNELS = ["blog", "linkedin", "email"];
export const spring = { type: "spring", stiffness: 100, damping: 20 } as const;
export const list = { show: { transition: { staggerChildren: 0.05 } } };
export const rise = { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: spring } };
export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const day = (d: string) => new Date(d + "T00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

// ---------- Checkpoints ----------

export function Decision({ id, note, setNote, error, label, children }:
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

export function Tick({ on, onChange, children }: { on: boolean; onChange: () => void; children: React.ReactNode }) {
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

export function useDecision(run: RunDetail, onDone: () => void) {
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

export function ResearchReview({ run, onDone }: { run: RunDetail; onDone: () => void }) {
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

export function CalendarReview({ run, onDone }: { run: RunDetail; onDone: () => void }) {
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

export function itemStatus(i: Item): [string, Tone, boolean?] {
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

export function QueueItem({ i, onDone }: { i: Item; onDone: () => void }) {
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

const FILTERS: [string, string, (i: Item) => boolean][] = [
  ["all", "All", () => true],
  ["review", "To review", (i) => i.status === "in_review"],
  ["scheduled", "Scheduled", (i) => ["scheduled", "publishing"].includes(i.status)],
  ["published", "Published", (i) => i.status === "published"],
  ["other", "Rejected or failed", (i) => ["rejected", "failed"].includes(i.status)],
  ["draft", "Being written", (i) => i.status === "draft"],
];

export function Queue({ items, onDone }: { items: Item[]; onDone: () => void }) {
  const [filter, setFilter] = useState(items.some((i) => i.status === "in_review") ? "review" : "all");
  const tabs = FILTERS.filter(([k, , f]) => k === "all" || items.some(f));
  const test = (FILTERS.find(([k]) => k === filter) ?? FILTERS[0])[2];
  const shown = items.filter(test);
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1 border-b border-zinc-200" role="tablist" aria-label="Filter posts">
        {tabs.map(([k, label, f]) => (
          <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}
            className={cx("relative flex shrink-0 items-center gap-2 px-3 pb-3 pt-1 text-sm font-medium transition-colors",
              filter === k ? "text-zinc-950" : "text-zinc-500 hover:text-zinc-800")}>
            {label}
            <span className={cx("rounded-full px-1.5 font-mono text-[11px]", filter === k ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-500")}>
              {items.filter(f).length}
            </span>
            {filter === k && <motion.span layoutId="queue-tab" className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-zinc-900" />}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <Empty icon={<CheckCircle size={20} weight="duotone" />} title="Nothing here">No posts match this filter.</Empty>
      ) : (
        <motion.ul key={filter} variants={list} initial="hidden" animate="show" className="grid grid-cols-1 gap-2">
          {shown.map((i) => <QueueItem key={`${i.id}-${i.version}-${i.status}`} i={i} onDone={onDone} />)}
        </motion.ul>
      )}
    </section>
  );
}

// ---------- Brief: channel plan ----------

export const SHADE: Record<string, string> = { blog: "bg-accent-700", linkedin: "bg-accent-500", email: "bg-accent-100" };

// Posts per 30 days per channel: a toggle row with a stepper, plus a stacked bar showing the mix.
export function ChannelPlan({ channels, freq, toggle, setFreq }: {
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

export const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
export function ago(iso: string) {
  const s = (new Date(iso).getTime() - Date.now()) / 1000;
  for (const [unit, n] of [["day", 86400], ["hour", 3600], ["minute", 60]] as const)
    if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), unit);
  return "just now";
}
