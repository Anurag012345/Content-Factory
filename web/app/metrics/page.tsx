"use client";
// Pilot metrics per client: how often posts are approved, how much reviewers change, and what each post costs.
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { ChartLineUp } from "@phosphor-icons/react";
import { api } from "../api";
import { Empty, ErrorNote, PageHeader, Skeleton, cx } from "../_components/ui";

type Row = { client: string; posts: number; decided: number; approved: number; approval_rate: number | null;
  approved_untouched: number; edit_share: number | null; tokens_per_post: number; usd_per_post: number };

const pct = (x: number | null, d = 0) => (x === null ? "–" : `${(x * 100).toFixed(d)}%`);
const spring = { type: "spring", stiffness: 100, damping: 20 } as const;
const sum = (rows: Row[], k: keyof Row) => rows.reduce((a, r) => a + (r[k] as number), 0);

function Bar({ value }: { value: number | null }) {
  return (
    <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-zinc-100 sm:inline-block">
      <motion.span className="block h-full origin-left rounded-full bg-accent-500" initial={{ scaleX: 0 }}
        animate={{ scaleX: value ?? 0 }} transition={spring} />
    </span>
  );
}

export default function Metrics() {
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setRows(null);
    api<Row[]>(`/metrics?days=${days}`).then((r) => { setRows(r); setError(""); }, (e) => { setRows([]); setError(String(e)); });
  }, [days]);

  const r = rows ?? [];
  const approved = sum(r, "approved"), decided = sum(r, "decided"), posts = sum(r, "posts");
  const tiles: [string, string, string][] = [
    ["Approval rate", decided ? pct(approved / decided, 1) : "–", `${approved} of ${decided} decided posts`],
    ["Approved untouched", approved ? pct(sum(r, "approved_untouched") / approved, 1) : "–", "shipped exactly as the agents wrote them"],
    ["Posts written", String(posts), `across ${r.length} client${r.length === 1 ? "" : "s"}`],
  ];

  return (
    <main>
      <PageHeader eyebrow="Pilot" title="Metrics"
        actions={
          <div className="flex self-start rounded-full border border-zinc-200 bg-white p-1" role="group" aria-label="Period">
            {[7, 30, 90].map((d) => (
              <button key={d} onClick={() => setDays(d)} aria-pressed={days === d}
                className={cx("relative rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors", days === d ? "text-white" : "text-zinc-600 hover:text-zinc-900")}>
                {days === d && <motion.span layoutId="period" className="absolute inset-0 rounded-full bg-zinc-900" transition={{ type: "spring", stiffness: 300, damping: 30 }} />}
                <span className="relative">{d} days</span>
              </button>
            ))}
          </div>
        }>
        How often reviewers approve what the agents write, how much they change, and what each post costs.
      </PageHeader>
      {error && <div className="mb-6"><ErrorNote>{error}</ErrorNote></div>}

      {rows === null ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[2fr_1fr_1fr]">{[0, 1, 2].map((k) => <Skeleton key={k} className="h-32 rounded-3xl" />)}</div>
      ) : r.length === 0 ? (
        <Empty icon={<ChartLineUp size={20} weight="duotone" />} title="No posts in this period">
          Metrics appear once agents have written posts for a client. Start a run from the Runs console.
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
