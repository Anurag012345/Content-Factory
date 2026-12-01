"use client";
// Pilot metrics: how often reviewers approve, how much they change, how good first drafts are, and what it all costs.
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { ChartLineUp } from "@phosphor-icons/react";
import { api, type Dashboard } from "../api";
import { Empty, ErrorNote, PageHeader, Skeleton, cx } from "../_components/ui";
import { AreaChart, BarList, ChartCard, ColumnChart, PeriodToggle, compact, shortDay } from "../_components/charts";

type Row = { client: string; posts: number; decided: number; approved: number; approval_rate: number | null;
  approved_untouched: number; edit_share: number | null; tokens_per_post: number; usd_per_post: number };

const pct = (x: number | null, d = 0) => (x === null ? "–" : `${(x * 100).toFixed(d)}%`);
const spring = { type: "spring", stiffness: 100, damping: 20 } as const;
const sum = (rows: Row[], k: keyof Row) => rows.reduce((a, r) => a + (r[k] as number), 0);
const RUBRIC: Record<string, string> = { voice: "Brand voice", factual_support: "Factual support", clarity: "Clarity", cta: "Call to action", policy: "Policy" };
const AGENT_ORDER = ["research", "strategist", "writer", "editor"];

function Bar({ value }: { value: number | null }) {
  return (
    <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-zinc-100 sm:inline-block">
      <motion.span className="block h-full origin-left rounded-full bg-accent-500" initial={{ scaleX: 0 }}
        animate={{ scaleX: value ?? 0 }} transition={spring} />
    </span>
  );
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="flex gap-4 text-xs text-zinc-600">
      {items.map(([fill, label]) => <span key={label} className="flex items-center gap-1.5"><span className={cx("size-2 rounded-sm", fill)} />{label}</span>)}
    </div>
  );
}

export default function Metrics() {
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [d, setD] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setRows(null); setD(null);
    Promise.all([api<Row[]>(`/metrics?days=${days}`).then(setRows), api<Dashboard>(`/dashboard?days=${days}`).then(setD)])
      .then(() => setError(""), (e) => { setRows((r) => r ?? []); setError(String(e)); });
  }, [days]);

  const r = rows ?? [];
  const approved = sum(r, "approved"), decided = sum(r, "decided"), posts = sum(r, "posts");
  const tiles: [string, string, string][] = [
    ["Approval rate", decided ? pct(approved / decided, 1) : "–", `${approved} of ${decided} decided posts`],
    ["Approved untouched", approved ? pct(sum(r, "approved_untouched") / approved, 1) : "–", "shipped exactly as the agents wrote them"],
    ["Posts written", String(posts), `across ${r.length} client${r.length === 1 ? "" : "s"}`],
  ];
  const labels = d?.daily.map((x) => shortDay(x.date)) ?? [];
  const agents = [...(d?.agents ?? [])].sort((a, b) => AGENT_ORDER.indexOf(a.agent) - AGENT_ORDER.indexOf(b.agent));
  const scored = d ? d.scores.final.reduce((a, b) => a + b, 0) : 0;

  return (
    <main>
      <PageHeader eyebrow="Pilot" title="Metrics" actions={<PeriodToggle days={days} setDays={setDays} />}>
        How often reviewers approve what the agents write, how much they change, and what each post costs.
      </PageHeader>
      {error && <div className="mb-6"><ErrorNote>{error}</ErrorNote></div>}

      {rows === null || d === null ? (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[2fr_1fr_1fr]">{[0, 1, 2].map((k) => <Skeleton key={k} className="h-32 rounded-3xl" />)}</div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2"><Skeleton className="h-72 rounded-3xl" /><Skeleton className="h-72 rounded-3xl" /></div>
        </div>
      ) : r.length === 0 ? (
        <Empty icon={<ChartLineUp size={20} weight="duotone" />} title="No posts in this period">
          Metrics appear once agents have written posts for a client. Start a run from the Runs page.
        </Empty>
      ) : (
        <>
          <motion.div initial="hidden" animate="show" variants={{ show: { transition: { staggerChildren: 0.08 } } }}
            className="grid grid-cols-1 gap-4 md:grid-cols-[2fr_1fr_1fr]">
            {tiles.map(([label, value, sub], k) => (
              <motion.div key={label} variants={{ hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0, transition: spring } }}
                className={cx("panel flex flex-col justify-between gap-6 p-6", k === 0 && "md:p-8")}>
                <p className="eyebrow">{label}</p>
                <div>
                  <p className={cx("font-mono font-medium tracking-tight text-zinc-950", k === 0 ? "text-5xl" : "text-3xl")}>{value}</p>
                  <p className="mt-1.5 text-xs text-zinc-500">{sub}</p>
                </div>
              </motion.div>
            ))}
          </motion.div>

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <ChartCard title="Reviewer decisions" sub="Posts approved and rejected by a person, per day.">
              <ColumnChart labels={labels} data={d.daily.map(({ approved, rejected }) => ({ approved, rejected }))}
                series={[{ key: "approved", name: "approved", fill: "bg-accent-600" }, { key: "rejected", name: "rejected", fill: "bg-zinc-400" }]} />
              <Legend items={[["bg-accent-600", "Approved"], ["bg-zinc-400", "Rejected"]]} />
            </ChartCard>
            <ChartCard title="Editor scores" sub={<>Drafts by Editor score out of 5. {d.scores.avg_rounds !== null && <>Average <span className="font-mono text-zinc-800">{d.scores.avg_rounds}</span> agent rounds per post.</>}</>}>
              {scored ? (
                <>
                  <ColumnChart labels={["1", "2", "3", "4", "5"]} height={200}
                    data={d.scores.first.map((f, k) => ({ first: f, final: d.scores.final[k] }))}
                    series={[{ key: "first", name: "first draft", fill: "bg-zinc-300" }, { key: "final", name: "final", fill: "bg-accent-600" }]} />
                  <Legend items={[["bg-zinc-300", "First draft"], ["bg-accent-600", "Final"]]} />
                </>
              ) : <p className="text-sm text-zinc-500">No scored drafts in this period.</p>}
            </ChartCard>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
            <ChartCard title="Rubric averages" sub="Where the Editor marks drafts down, out of 5.">
              {Object.keys(d.scores.rubric).length ? (
                <BarList max={5} format={(v) => v.toFixed(2)}
                  rows={Object.entries(d.scores.rubric).sort((a, b) => a[1] - b[1]).map(([k, v]) => ({ label: RUBRIC[k] ?? k, value: v }))} />
              ) : <p className="text-sm text-zinc-500">No scored drafts in this period.</p>}
            </ChartCard>
            <ChartCard title="Tokens per day" sub={`All agents, all clients. $${d.totals.cost_usd.toFixed(2)} spent in this period; local models cost nothing per token.`}>
              <AreaChart labels={labels} values={d.daily.map((x) => x.tokens)} name="tokens" format={compact} />
            </ChartCard>
          </div>

          <ChartCard className="mt-6" title="Agent time" sub="Total time each agent spent in this period, with its average per step.">
            <BarList format={(v) => `${(v / 60000).toFixed(1)} min`}
              rows={agents.map((a) => ({ label: <span className="capitalize">{a.agent}</span>, value: a.total_ms, sub: `${(a.avg_ms / 1000).toFixed(1)} s avg × ${a.steps}` }))} />
          </ChartCard>

          <div className="panel mt-6 overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-zinc-100 text-xs text-zinc-500">
                  {["Client", "Posts", "Decided", "Approval rate", "Approved untouched", "Words changed", "Tokens / post", "$ / post"].map((h, k) => (
                    <th key={h} className={cx("px-5 py-3.5 font-medium", k ? "text-right" : "text-left")}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {r.map((x) => (
                  <tr key={x.client} className="transition-colors hover:bg-zinc-50/70">
                    <td className="px-5 py-4 font-medium text-zinc-900">{x.client}</td>
                    <td className="px-5 py-4 text-right font-mono">{x.posts}</td>
                    <td className="px-5 py-4 text-right font-mono">{x.decided}</td>
                    <td className="px-5 py-4 text-right font-mono"><span className="inline-flex items-center gap-3"><Bar value={x.approval_rate} />{pct(x.approval_rate)}</span></td>
                    <td className="px-5 py-4 text-right font-mono">{x.approved_untouched} <span className="text-zinc-400">of {x.approved}</span></td>
                    <td className="px-5 py-4 text-right font-mono">{pct(x.edit_share, 1)}</td>
                    <td className="px-5 py-4 text-right font-mono">{x.tokens_per_post.toLocaleString()}</td>
                    <td className="px-5 py-4 text-right font-mono">${x.usd_per_post.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="mt-6 max-w-[80ch] text-xs leading-relaxed text-zinc-500">
        Approval rate counts approved posts out of those approved or rejected. Words changed is the average share
        of words a reviewer altered between the agents' last version and the approved one.
      </p>
    </main>
  );
}
