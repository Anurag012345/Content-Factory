"use client";
// Dashboard: what the agents produced, what waits on a person, what goes out next, and where agent time goes.
import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowRight, ArrowUpRight, CalendarBlank, ChartBar, Plus, WarningCircle } from "@phosphor-icons/react";
import { api, type Dashboard as Data, type RunRow } from "../api";
import { Button, ChannelTag, Empty, ErrorNote, PageHeader, RunStatus, Skeleton, cx } from "../_components/ui";
import { BarList, ChartCard, ColumnChart, PeriodToggle, STATUS, SegmentBar, Sparkline, compact, shortDay } from "../_components/charts";
import { ago, when } from "../runs/parts";

const spring = { type: "spring", stiffness: 100, damping: 20 } as const;
const AGENT_ORDER = ["research", "strategist", "writer", "editor"];

function Kpi({ label, value, unit, sub, trend, tone }: {
  label: string; value: string; unit?: string; sub: React.ReactNode; trend?: number[]; tone?: "amber";
}) {
  return (
    <motion.div variants={{ hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: spring } }}
      className="flex flex-col justify-between gap-4 bg-white p-6">
      <p className="flex items-center gap-2 text-xs font-medium text-zinc-500">
        {tone === "amber" && <span className="size-1.5 rounded-full bg-amber-500 animate-breathe" aria-hidden />}{label}
      </p>
      <div>
        <p className="font-mono text-3xl font-medium tracking-tight text-zinc-950">{value}{unit && <span className="ml-1 text-base text-zinc-400">{unit}</span>}</p>
        <p className="mt-1 text-xs text-zinc-500">{sub}</p>
      </div>
      {trend && <Sparkline values={trend} />}
    </motion.div>
  );
}

export default function Dashboard() {
  const [days, setDays] = useState(30);
  const [d, setD] = useState<Data | null>(null);
  const [runs, setRuns] = useState<RunRow[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setD(null);
    Promise.all([api<Data>(`/dashboard?days=${days}`).then(setD), api<RunRow[]>("/runs").then(setRuns)])
      .then(() => setError(""), (e) => setError(String(e)));
  }, [days]);

  const header = (
    <PageHeader eyebrow="Overview" title="Dashboard"
      actions={<div className="flex items-center gap-3 self-start">
        <PeriodToggle days={days} setDays={setDays} id="dash-period" />
        <Link href="/?new=1"><Button variant="primary" size="sm" className="h-9"><Plus size={14} weight="bold" />New run</Button></Link>
      </div>}>
      What the agents wrote, what is waiting on you, and what goes out next.
    </PageHeader>
  );

  if (!d) {
    return (
      <main>
        {header}
        {error ? <ErrorNote>{error}</ErrorNote> : (
          <div className="flex flex-col gap-6">
            <Skeleton className="h-40 rounded-3xl" />
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[2fr_1fr]"><Skeleton className="h-80 rounded-3xl" /><Skeleton className="h-80 rounded-3xl" /></div>
          </div>
        )}
      </main>
    );
  }

  const it = (k: string) => d.items[k] ?? 0;
  const posts = Object.values(d.items).reduce((a, b) => a + b, 0);
  const approved = it("scheduled") + it("publishing") + it("published") + it("failed");
  const decided = approved + it("rejected");
  const runTotal = Object.values(d.runs).reduce((a, b) => a + b, 0);
  const waitingRuns = (runs ?? []).filter((r) => r.status === "waiting");
  const reviewRuns = (runs ?? []).filter((r) => r.to_review > 0);
  const labels = d.daily.map((x) => shortDay(x.date));
  const agents = [...d.agents].sort((a, b) => AGENT_ORDER.indexOf(a.agent) - AGENT_ORDER.indexOf(b.agent));

  if (runTotal === 0 && posts === 0) {
    return (
      <main>
        {header}
        <Empty icon={<ChartBar size={20} weight="duotone" />} title={`No activity in the last ${days} days`}>
          The dashboard fills in as agents research, write and you approve. <Link href="/?new=1" className="font-medium text-accent-700 hover:underline">Start a run</Link>.
        </Empty>
      </main>
    );
  }

  return (
    <main>
      {header}
      {error && <div className="mb-6"><ErrorNote>{error}</ErrorNote></div>}

      <motion.div initial="hidden" animate="show" variants={{ show: { transition: { staggerChildren: 0.06 } } }}
        className="grid grid-cols-1 gap-px overflow-hidden rounded-3xl border border-zinc-200/70 bg-zinc-200/70 shadow-soft sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Posts written" value={String(posts)} sub={`in ${runTotal} run${runTotal === 1 ? "" : "s"}`} trend={d.daily.map((x) => x.posts)} />
        <Kpi label="Approval rate" value={decided ? ((approved / decided) * 100).toFixed(1) : "–"} unit={decided ? "%" : undefined}
          sub={`${approved} approved, ${it("rejected")} rejected`} trend={d.daily.map((x) => x.approved)} />
        <Kpi label="Waiting on you" tone={it("in_review") + d.runs.waiting ? "amber" : undefined} value={String(it("in_review") + d.runs.waiting)}
          sub={`${it("in_review")} post${it("in_review") === 1 ? "" : "s"}, ${d.runs.waiting} checkpoint${d.runs.waiting === 1 ? "" : "s"}`} />
        <Kpi label="Agent time" value={(d.totals.agent_ms / 60000).toFixed(1)} unit="min"
          sub={`${compact(d.totals.tokens)} tokens, $${d.totals.cost_usd.toFixed(2)} spent`} trend={d.daily.map((x) => x.tokens)} />
      </motion.div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <ChartCard title="Output" sub="Posts written by the agents and approved by a reviewer, per day.">
          <ColumnChart labels={labels} data={d.daily.map(({ date, ...v }) => v)}
            series={[{ key: "posts", name: "written", fill: "bg-zinc-300" }, { key: "approved", name: "approved", fill: "bg-accent-600" }]} />
          <div className="flex gap-4 text-xs text-zinc-600">
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-zinc-300" />Written</span>
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-accent-600" />Approved</span>
          </div>
        </ChartCard>

        <ChartCard title="Needs attention" sub="Checkpoints and posts waiting for a person.">
          {waitingRuns.length + reviewRuns.length === 0 ? (
            <p className="text-sm text-zinc-500">Nothing is waiting. Agents will stop here when they need a decision.</p>
          ) : (
            <ul className="-mx-2 flex flex-col">
              {[...waitingRuns.map((r) => ({ r, what: "Checkpoint open" })), ...reviewRuns.filter((r) => r.status !== "waiting").map((r) => ({ r, what: `${r.to_review} post${r.to_review === 1 ? "" : "s"} to review` }))]
                .slice(0, 6).map(({ r, what }) => (
                  <li key={r.id + what}>
                    <Link href={`/runs/${r.id}`} className="group flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-zinc-50">
                      <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-700"><WarningCircle size={16} weight="duotone" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-zinc-900">{r.client}</span>
                        <span className="block text-xs text-zinc-500">{what} <span className="font-mono text-zinc-400">· {r.id.slice(0, 8)}</span></span>
                      </span>
                      <ArrowRight size={14} className="text-zinc-300 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-700" />
                    </Link>
                  </li>
                ))}
            </ul>
          )}
        </ChartCard>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <ChartCard title="Content pipeline" sub="Every post by status, overall and per channel.">
          <SegmentBar segments={Object.keys(STATUS).map((k) => ({ key: k, label: STATUS[k].label, value: it(k), fill: STATUS[k].fill }))} />
          <div className="flex flex-col gap-4 border-t border-zinc-100 pt-5">
            {Object.entries(d.channels).map(([c, by]) => (
              <div key={c} className="grid grid-cols-[96px_1fr_40px] items-center gap-4">
                <ChannelTag channel={c} />
                <SegmentBar legend={false} height="h-2" segments={Object.keys(STATUS).map((k) => ({ key: k, label: STATUS[k].label, value: by[k] ?? 0, fill: STATUS[k].fill }))} />
                <span className="text-right font-mono text-xs text-zinc-700">{Object.values(by).reduce((a, b) => a + b, 0)}</span>
              </div>
            ))}
          </div>
        </ChartCard>

        <ChartCard title="Agent workload" sub="Average time per step. Total steps in grey.">
          {agents.length ? (
            <BarList format={(v) => `${(v / 1000).toFixed(1)} s`}
              rows={agents.map((a) => ({ label: <span className="capitalize">{a.agent}</span>, value: a.avg_ms, sub: `× ${a.steps}` }))} />
          ) : <p className="text-sm text-zinc-500">No agent steps in this period.</p>}
        </ChartCard>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <ChartCard title="Going out next" sub="Approved posts, in publishing order."
          action={<CalendarBlank size={18} weight="duotone" className="text-zinc-400" />}>
          {d.upcoming.length ? (
            <ol className="flex flex-col divide-y divide-zinc-100">
              {d.upcoming.map((u) => (
                <li key={u.id} className="grid grid-cols-[56px_1fr] gap-3 py-3 first:pt-0 last:pb-0">
                  <span className="flex flex-col items-center justify-center rounded-xl border border-zinc-200 py-1.5">
                    <span className="font-mono text-[10px] uppercase text-zinc-500">{new Date(u.scheduled_at).toLocaleDateString(undefined, { month: "short" })}</span>
                    <span className="font-mono text-lg font-medium leading-none text-zinc-900">{new Date(u.scheduled_at).getDate()}</span>
                  </span>
                  <Link href={`/runs/${u.run_id}`} className="min-w-0 group">
                    <span className="block truncate text-sm font-medium text-zinc-900 group-hover:underline">{u.title}</span>
                    <span className="mt-1 flex items-center gap-3 text-xs text-zinc-500"><ChannelTag channel={u.channel} />{u.client}</span>
                  </Link>
                </li>
              ))}
            </ol>
          ) : <p className="text-sm text-zinc-500">Nothing scheduled. Approve posts to fill the calendar.</p>}
        </ChartCard>

        <ChartCard title="Recent runs" action={<Link href="/" className="flex items-center gap-1 text-xs font-medium text-zinc-600 hover:text-zinc-900">All runs<ArrowUpRight size={12} /></Link>}>
          <div className="-mx-6 -mb-6 overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <tbody className="divide-y divide-zinc-100 border-t border-zinc-100">
                {(runs ?? []).slice(0, 6).map((r) => (
                  <tr key={r.id} className="transition-colors hover:bg-zinc-50/70">
                    <td className="py-3 pl-6 pr-3">
                      <Link href={`/runs/${r.id}`} className="font-medium text-zinc-900 hover:underline">{r.client}</Link>
                      <p className="font-mono text-[11px] text-zinc-400">{r.id.slice(0, 8)}</p>
                    </td>
                    <td className="px-3 py-3"><RunStatus status={r.status} /></td>
                    <td className="px-3 py-3 text-right font-mono text-xs text-zinc-600">{r.approved}/{r.posts} posts</td>
                    <td className={cx("py-3 pl-3 pr-6 text-right text-xs text-zinc-500")} title={when(r.created_at)}>{ago(r.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ChartCard>
      </div>
    </main>
  );
}
