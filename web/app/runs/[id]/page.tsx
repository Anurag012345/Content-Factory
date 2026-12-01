"use client";
// One run: where it is in the pipeline, the open checkpoint, the approval queue, the agent trace and the brief.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { CalendarBlank, CaretRight, Check, CheckCircle, Flask, PaperPlaneTilt, PencilSimpleLine, Warning } from "@phosphor-icons/react";
import { api } from "../../api";
import { ChannelTag, ErrorNote, RunStatus, Skeleton, cx } from "../../_components/ui";
import { STATUS, SegmentBar } from "../../_components/charts";
import { CalendarReview, Queue, ResearchReview, type RunDetail, ago, day, spring, when } from "../parts";

const STAGES = [
  { label: "Research", icon: Flask },
  { label: "Review sources", icon: CheckCircle, human: true },
  { label: "Plan calendar", icon: CalendarBlank },
  { label: "Review calendar", icon: CheckCircle, human: true },
  { label: "Write and edit", icon: PencilSimpleLine },
  { label: "Approve posts", icon: PaperPlaneTilt, human: true },
];

function stage(run: RunDetail) {
  if (run.status === "done") return STAGES.length;
  if (run.pending[0]?.checkpoint === "research") return 1;
  if (run.pending[0]?.checkpoint === "calendar") return 3;
  if (run.items.length) return run.items.some((i) => i.status === "draft") ? 4 : 5;
  if (run.steps.some((s) => s.agent.startsWith("strateg"))) return 4;
  return run.state.research ? 2 : 0;
}

// Connected stepper: done stages are solid, the current one pulses, the rest are dashed.
function Stepper({ run }: { run: RunDetail }) {
  const at = stage(run), failed = run.status === "failed";
  return (
    <ol className="grid grid-cols-3 gap-y-5 md:grid-cols-6">
      {STAGES.map(({ label, icon: Icon, human }, k) => {
        const done = k < at, now = k === at && !failed, broke = k === at && failed;
        return (
          <li key={label} className="relative flex flex-col items-start gap-3 pr-3">
            {k < STAGES.length - 1 && (
              <span className="absolute left-9 right-0 top-[17px] h-px bg-zinc-200" aria-hidden>
                <motion.span className="block h-full origin-left bg-accent-600" initial={{ scaleX: 0 }} animate={{ scaleX: done ? 1 : 0 }} transition={spring} />
              </span>
            )}
            <span className={cx("relative grid size-9 place-items-center rounded-full border transition-colors duration-500",
              done ? "border-accent-600 bg-accent-600 text-white" : now ? "border-accent-500 bg-accent-50 text-accent-700"
                : broke ? "border-rose-300 bg-rose-50 text-rose-600" : "border-dashed border-zinc-300 bg-white text-zinc-400")}>
              {done ? <Check size={15} weight="bold" /> : broke ? <Warning size={16} weight="bold" /> : <Icon size={16} weight="duotone" />}
              {now && run.status === "running" && <span className="absolute inset-0 animate-ping rounded-full border border-accent-500/50" />}
            </span>
            <span>
              <span className={cx("block text-xs font-medium", done || now ? "text-zinc-900" : broke ? "text-rose-700" : "text-zinc-400")}>{label}</span>
              <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">{human ? "You" : "Agent"}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Trace({ run }: { run: RunDetail }) {
  const max = Math.max(1, ...run.steps.map((s) => s.latency_ms));
  if (!run.steps.length) return <p className="py-10 text-center text-sm text-zinc-500">No agent steps yet.</p>;
  return (
    <div className="panel overflow-x-auto">
      <table className="w-full min-w-[680px] text-xs">
        <thead>
          <tr className="border-b border-zinc-100 text-left text-zinc-500">
            {["#", "Agent", "Prompt", "Time", "", "Tokens", "Cost"].map((h, k) => (
              <th key={k} className={cx("px-4 py-3 font-medium", k >= 5 && "text-right")}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {run.steps.map((s, k) => (
            <tr key={k} className="hover:bg-zinc-50/70">
              <td className="px-4 py-2.5 font-mono text-zinc-400">{k + 1}</td>
              <td className="px-4 py-2.5 font-medium capitalize text-zinc-800">{s.agent}</td>
              <td className="px-4 py-2.5 font-mono text-zinc-400">{s.prompt_version}</td>
              <td className="px-4 py-2.5 font-mono text-zinc-700">{(s.latency_ms / 1000).toFixed(1)} s</td>
              <td className="w-[30%] px-4 py-2.5">
                <div className="h-1.5 rounded-full bg-zinc-100">
                  <motion.div className="h-full origin-left rounded-full bg-accent-600" initial={{ scaleX: 0 }}
                    animate={{ scaleX: s.latency_ms / max }} transition={{ ...spring, delay: k * 0.02 }} />
                </div>
              </td>
              <td className="px-4 py-2.5 text-right font-mono text-zinc-600">{s.tokens.toLocaleString()}</td>
              <td className="px-4 py-2.5 text-right font-mono text-zinc-600">${s.cost_usd.toFixed(4)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Brief({ run }: { run: RunDetail }) {
  const b = run.brief;
  const rows: [string, React.ReactNode][] = [
    ["Client", run.client],
    ["Niche", b.niche],
    ["Goals", b.goals],
    ["Channels", <span key="c" className="flex flex-wrap gap-4">{b.channels.map((c) => (
      <span key={c} className="flex items-center gap-2"><ChannelTag channel={c} /><span className="font-mono text-xs text-zinc-400">{b.frequency?.[c] ?? "default"} / 30 days</span></span>))}</span>],
    ["Competitors", b.competitors?.length ? b.competitors.join(", ") : "None given"],
    ["Calendar starts", b.start_date ? day(b.start_date) : "Tomorrow"],
  ];
  return (
    <dl className="panel divide-y divide-zinc-100">
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-1 gap-1 px-6 py-4 md:grid-cols-[180px_1fr]">
          <dt className="text-xs text-zinc-500">{k}</dt><dd className="text-sm text-zinc-900">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Sidebar({ run }: { run: RunDetail }) {
  const counts: Record<string, number> = {};
  run.items.forEach((i) => { counts[i.status] = (counts[i.status] ?? 0) + 1; });
  const r = run.state.research;
  const stats: [string, string, string?][] = [
    ["Agent steps", String(run.steps.length)],
    ["Agent time", (run.latency_ms / 60000).toFixed(1), "min"],
    ["Tokens", run.tokens.toLocaleString()],
    ["Cost", `$${run.cost_usd.toFixed(3)}`],
  ];
  return (
    <aside className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-3xl border border-zinc-200/70 bg-zinc-100 shadow-soft">
        {stats.map(([k, v, unit]) => (
          <div key={k} className="bg-white px-5 py-4">
            <dt className="text-xs text-zinc-500">{k}</dt>
            <dd className="mt-1 font-mono text-lg font-medium tracking-tight">{v}{unit && <span className="ml-1 text-xs text-zinc-400">{unit}</span>}</dd>
          </div>
        ))}
      </dl>
      {run.items.length > 0 && (
        <section className="panel p-5">
          <p className="eyebrow">Posts</p>
          <p className="mt-2 font-mono text-2xl font-medium">{run.items.length}</p>
          <div className="mt-4">
            <SegmentBar height="h-2" segments={Object.keys(STATUS).map((k) => ({ key: k, label: STATUS[k].label, value: counts[k] ?? 0, fill: STATUS[k].fill }))} />
          </div>
        </section>
      )}
      {r && (
        <section className="panel p-5">
          <p className="eyebrow">Research</p>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-medium">{Math.round(r.citation_rate * 100)}%</span>
            <span className="text-xs text-zinc-500">of {r.claims.length} claims cite a source</span>
          </div>
          <p className="mt-3 line-clamp-4 text-xs leading-relaxed text-zinc-600">{r.summary}</p>
        </section>
      )}
    </aside>
  );
}

export default function RunPage() {
  const { id } = useParams<{ id: string }>();
  const [run, setRun] = useState<RunDetail | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<string | null>(null);

  const load = () => api<RunDetail>(`/runs/${id}`).then((r) => { setRun(r); setError(""); }, (e) => setError(String(e)));
  useEffect(() => {
    load();
    const t = setInterval(load, 2000); // ponytail: polling; SSE when agents stream steps
    return () => clearInterval(t);
  }, [id]);

  const pending = run?.pending[0]?.checkpoint;
  const tabs: [string, string, number?][] = run ? [
    ...(pending ? [["review", pending === "research" ? "Review research" : "Review calendar"] as [string, string]] : []),
    ["posts", "Posts", run.items.length],
    ["trace", "Agent trace", run.steps.length],
    ["brief", "Brief"],
  ] : [];
  // follow the run: an open checkpoint takes focus, then the posts once they exist
  const current = tab && tabs.some(([k]) => k === tab) ? tab : pending ? "review" : run?.items.length ? "posts" : "trace";

  if (!run) {
    return (
      <main className="flex flex-col gap-6">
        {error ? <ErrorNote>{error}</ErrorNote> : <><Skeleton className="h-5 w-40" /><Skeleton className="h-10 w-80" /><Skeleton className="h-24" /><Skeleton className="h-64" /></>}
      </main>
    );
  }

  return (
    <main>
      <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-1.5 text-xs text-zinc-500">
        <Link href="/" className="hover:text-zinc-900">Runs</Link>
        <CaretRight size={10} weight="bold" className="text-zinc-300" />
        <span className="font-mono text-zinc-900">{run.id.slice(0, 8)}</span>
      </nav>

      <header className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-zinc-950">{run.client}</h1>
          <p className="mt-2 max-w-[70ch] text-sm text-zinc-500">
            {run.brief.niche} <span className="text-zinc-300">/</span> <span title={when(run.created_at)}>started {ago(run.created_at)}</span>
          </p>
        </div>
        <RunStatus status={run.status} />
      </header>

      <section className="panel mt-8 px-6 py-6">
        <Stepper run={run} />
        {run.status === "running" && (
          <p className="mt-5 border-t border-zinc-100 pt-4 text-xs text-zinc-500">Agents are working. Research and planning take about a minute; each post a minute or two.</p>
        )}
        {run.error && <div className="mt-5"><ErrorNote>Run failed: {run.error}</ErrorNote></div>}
      </section>
      {error && <div className="mt-6"><ErrorNote>{error}</ErrorNote></div>}

      <div className="mt-8 grid grid-cols-1 items-start gap-8 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <div className="mb-6 flex flex-wrap gap-x-6 border-b border-zinc-200" role="tablist" aria-label="Run sections">
            {tabs.map(([k, label, n]) => (
              <button key={k} role="tab" aria-selected={current === k} onClick={() => setTab(k)}
                className={cx("relative flex shrink-0 items-center gap-2 pb-3 text-sm font-medium transition-colors",
                  current === k ? "text-zinc-950" : "text-zinc-500 hover:text-zinc-800")}>
                {k === "review" && <span className="size-1.5 rounded-full bg-amber-500 animate-breathe" aria-hidden />}
                {label}
                {n !== undefined && <span className="font-mono text-[11px] text-zinc-400">{n}</span>}
                {current === k && <motion.span layoutId="run-section" className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-zinc-900" />}
              </button>
            ))}
          </div>
          <AnimatePresence mode="wait">
            <motion.div key={current} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.08 } }} transition={spring}>
              {current === "review" && pending === "research" && <ResearchReview key={run.steps.length} run={run} onDone={load} />}
              {current === "review" && pending === "calendar" && <CalendarReview key={run.steps.length} run={run} onDone={load} />}
              {current === "posts" && (run.items.length
                ? <Queue items={run.items} onDone={load} />
                : <p className="py-10 text-center text-sm text-zinc-500">Posts appear here once you approve the calendar and the Writer starts.</p>)}
              {current === "trace" && <Trace run={run} />}
              {current === "brief" && <Brief run={run} />}
            </motion.div>
          </AnimatePresence>
        </div>
        <Sidebar run={run} />
      </div>
    </main>
  );
}
