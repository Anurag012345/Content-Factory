"use client";
// Hand-rolled chart primitives (no chart library): columns, a line/area with a crosshair, horizontal bars,
// a segmented bar and a sparkline. One value axis per chart, recessive grid, a tooltip on every mark.
import { useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { cx } from "./ui";

const spring = { type: "spring", stiffness: 100, damping: 20 } as const;

// Item and run states. Status colours are reserved for state and always sit next to a text label.
export const STATUS: Record<string, { label: string; fill: string }> = {
  draft: { label: "Being written", fill: "bg-zinc-300" },
  in_review: { label: "To review", fill: "bg-amber-400" },
  scheduled: { label: "Scheduled", fill: "bg-sky-500" },
  publishing: { label: "Publishing", fill: "bg-sky-300" },
  published: { label: "Published", fill: "bg-accent-600" },
  failed: { label: "Publish failed", fill: "bg-rose-500" },
  rejected: { label: "Rejected", fill: "bg-zinc-400" },
};

/** Round a max up to a tidy axis top (1, 2, 2.5, 5 x 10^n). */
function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 4, 6, 8, 10].find((m) => m * p >= v) ?? 10) * p;
}

function Tip({ children, x }: { children: ReactNode; x: number }) {
  // x: 0..1 across the plot; flip the anchor near the edges so the box stays inside
  const anchor = x < 0.2 ? "translate-x-0" : x > 0.8 ? "-translate-x-full" : "-translate-x-1/2";
  return (
    <div role="tooltip" style={{ left: `${x * 100}%` }}
      className={cx("pointer-events-none absolute -top-2 z-10 -translate-y-full whitespace-nowrap rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs shadow-soft", anchor)}>
      {children}
    </div>
  );
}

function Grid({ max, format, ticks = 4 }: { max: number; format: (v: number) => string; ticks?: number }) {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {Array.from({ length: ticks + 1 }, (_, k) => (
        <div key={k} className="absolute inset-x-0 flex items-center gap-2" style={{ bottom: `${(k / ticks) * 100}%` }}>
          <span className={cx("h-px flex-1", k ? "bg-zinc-100" : "bg-zinc-200")} />
          <span className="w-10 translate-y-0 text-right font-mono text-[10px] text-zinc-400">{format(+((max * k) / ticks).toFixed(2))}</span>
        </div>
      ))}
    </div>
  );
}

export type Series = { key: string; name: string; fill: string };

/** Vertical columns per category, up to two series side by side. Hover a slot for every series' value. */
export function ColumnChart({ data, series, labels, format = String, height = 200 }: {
  data: Record<string, number>[]; series: Series[]; labels: string[]; format?: (v: number) => string; height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(0, ...data.flatMap((d) => series.map((s) => d[s.key]))));
  const every = Math.ceil(labels.length / 8); // at most ~8 axis labels
  return (
    <div>
      <div className="relative pr-12" style={{ height }}>
        <Grid max={max} format={format} />
        <div className="absolute inset-0 right-12 flex items-end gap-[2px]" onPointerLeave={() => setHover(null)}>
          {data.map((d, i) => (
            <button key={i} type="button" aria-label={`${labels[i]}: ${series.map((s) => `${s.name} ${format(d[s.key])}`).join(", ")}`}
              onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              className={cx("relative flex h-full min-w-0 flex-1 items-end justify-center gap-[2px] rounded-md px-px outline-none transition-colors",
                hover === i && "bg-zinc-100/70")}>
              {series.map((s) => (
                <motion.span key={s.key} className={cx("block w-full max-w-[18px] origin-bottom rounded-t-[4px]", s.fill)}
                  initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ ...spring, delay: i * 0.01 }}
                  style={{ height: `${(d[s.key] / max) * 100}%`, minHeight: d[s.key] ? 2 : 0 }} />
              ))}
            </button>
          ))}
        </div>
        {hover !== null && (
          <div className="absolute inset-0 right-12">
            <Tip x={(hover + 0.5) / data.length}>
              <p className="mb-1 text-zinc-500">{labels[hover]}</p>
              {series.map((s) => (
                <p key={s.key} className="flex items-center gap-2">
                  <span className={cx("size-2 rounded-sm", s.fill)} /><span className="font-mono font-medium text-zinc-900">{format(data[hover][s.key])}</span>
                  <span className="text-zinc-500">{s.name}</span>
                </p>
              ))}
            </Tip>
          </div>
        )}
      </div>
      <div className="mt-2 flex pr-12 font-mono text-[10px] text-zinc-400" aria-hidden>
        {labels.map((l, i) => <span key={i} className={cx("flex w-0 flex-1 justify-center whitespace-nowrap", (i / every) % 2 === 1 && "max-sm:invisible")}>{i % every === 0 ? l : ""}</span>)}
      </div>
    </div>
  );
}

/** One series over time: a 2px line over a faint area, with a crosshair that snaps to the nearest point. */
export function AreaChart({ values, labels, name, format = String, height = 200 }: {
  values: number[]; labels: string[]; name: string; format?: (v: number) => string; height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(0, ...values));
  const n = values.length;
  const x = (i: number) => (n === 1 ? 50 : (i / (n - 1)) * 100);
  const y = (v: number) => 100 - (v / max) * 100;
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ");
  const every = Math.ceil(n / 7);
  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1)))));
  };
  return (
    <div>
      <div className="relative pr-12" style={{ height }}>
        <Grid max={max} format={format} />
        <div className="absolute inset-0 right-12 touch-none" onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)}
          role="img" aria-label={`${name} per day, peak ${format(Math.max(...values))}`}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
            <defs>
              <linearGradient id="area-fill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="#2f9e6e" stopOpacity="0.18" />
                <stop offset="1" stopColor="#2f9e6e" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={`${line} L${x(n - 1)},100 L${x(0)},100 Z`} fill="url(#area-fill)" />
            <motion.path d={line} fill="none" stroke="#23825a" strokeWidth={2} vectorEffect="non-scaling-stroke"
              strokeLinejoin="round" strokeLinecap="round" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6 }} />
          </svg>
          {hover !== null && (
            <>
              <span className="absolute inset-y-0 w-px bg-zinc-300" style={{ left: `${x(hover)}%` }} />
              <span className="absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-white bg-accent-600 shadow-sm"
                style={{ left: `${x(hover)}%`, bottom: `${100 - y(values[hover])}%` }} />
              <Tip x={x(hover) / 100}>
                <p className="mb-1 text-zinc-500">{labels[hover]}</p>
                <p><span className="font-mono font-medium text-zinc-900">{format(values[hover])}</span> <span className="text-zinc-500">{name}</span></p>
              </Tip>
            </>
          )}
        </div>
      </div>
      <div className="relative mt-2 mr-12 h-3 font-mono text-[10px] text-zinc-400" aria-hidden>
        {labels.map((l, i) => i % every === 0 && (
          <span key={i} className={cx("absolute whitespace-nowrap", i === 0 ? "" : "-translate-x-1/2", (i / every) % 2 === 1 && "max-sm:invisible")} style={{ left: `${x(i)}%` }}>{l}</span>
        ))}
      </div>
    </div>
  );
}

/** Ranked horizontal bars, each directly labelled with its value. */
export function BarList({ rows, format = String, max: fixedMax }: {
  rows: { label: ReactNode; value: number; sub?: ReactNode }[]; format?: (v: number) => string; max?: number;
}) {
  const max = fixedMax ?? Math.max(1e-9, ...rows.map((r) => r.value));
  return (
    <ul className="flex flex-col gap-3.5">
      {rows.map((r, k) => (
        <li key={k} className="group">
          <div className="mb-1.5 flex items-baseline justify-between gap-3 text-xs">
            <span className="min-w-0 truncate font-medium text-zinc-800">{r.label}</span>
            <span className="shrink-0 font-mono text-zinc-900">{format(r.value)}{r.sub && <span className="ml-1.5 text-zinc-400">{r.sub}</span>}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-zinc-100">
            <motion.div className="h-full origin-left rounded-full bg-accent-600 transition-colors group-hover:bg-accent-700"
              initial={{ scaleX: 0 }} animate={{ scaleX: r.value / max }} transition={{ ...spring, delay: k * 0.05 }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One bar split into labelled segments (2px gaps), with a legend that carries the numbers. */
export function SegmentBar({ segments, legend = true, height = "h-3" }: {
  segments: { key: string; label: string; value: number; fill: string }[]; legend?: boolean; height?: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const shown = segments.filter((s) => s.value > 0);
  const total = shown.reduce((a, s) => a + s.value, 0);
  return (
    <div>
      <div className={cx("flex gap-[2px] overflow-hidden rounded-full bg-zinc-100", height)} onPointerLeave={() => setHover(null)}>
        {shown.map((s) => (
          <motion.span key={s.key} layout transition={spring} title={`${s.label}: ${s.value}`} onPointerEnter={() => setHover(s.key)}
            className={cx("h-full first:rounded-l-full last:rounded-r-full transition-opacity", s.fill, hover && hover !== s.key && "opacity-40")}
            style={{ flexGrow: s.value }} />
        ))}
      </div>
      {legend && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
          {shown.map((s) => (
            <li key={s.key} onPointerEnter={() => setHover(s.key)} onPointerLeave={() => setHover(null)}
              className={cx("flex items-center gap-1.5 text-xs transition-opacity", hover && hover !== s.key && "opacity-50")}>
              <span className={cx("size-2 rounded-sm", s.fill)} />
              <span className="text-zinc-600">{s.label}</span>
              <span className="font-mono text-zinc-900">{s.value}</span>
              <span className="font-mono text-zinc-400">{Math.round((s.value / total) * 100)}%</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A tiny trend line for stat tiles. */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const max = Math.max(1e-9, ...values), n = values.length;
  const pts = values.map((v, i) => `${n === 1 ? 50 : (i / (n - 1)) * 100},${30 - (v / max) * 26}`).join(" ");
  return (
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" className={cx("h-8 w-full", className)} aria-hidden>
      <polyline points={`0,32 ${pts} 100,32`} fill="#2f9e6e" fillOpacity={0.1} stroke="none" />
      <polyline points={pts} fill="none" stroke="#23825a" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

/** Chart card: a title row, optional controls, and the chart. */
export function ChartCard({ title, sub, action, children, className }: {
  title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={cx("panel flex flex-col gap-6 p-6", className)}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-zinc-900">{title}</h3>
          {sub && <p className="mt-1 text-xs leading-relaxed text-zinc-500">{sub}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** 7 / 30 / 90 day switch with a sliding marker. */
export function PeriodToggle({ days, setDays, id = "period" }: { days: number; setDays: (d: number) => void; id?: string }) {
  return (
    <div className="flex self-start rounded-full border border-zinc-200 bg-white p-1" role="group" aria-label="Period">
      {[7, 30, 90].map((d) => (
        <button key={d} type="button" onClick={() => setDays(d)} aria-pressed={days === d}
          className={cx("relative whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors", days === d ? "text-white" : "text-zinc-600 hover:text-zinc-900")}>
          {days === d && <motion.span layoutId={id} className="absolute inset-0 rounded-full bg-zinc-900" transition={{ type: "spring", stiffness: 300, damping: 30 }} />}
          <span className="relative">{d} days</span>
        </button>
      ))}
    </div>
  );
}

export const shortDay = (iso: string) => new Date(iso + "T00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const compact = (v: number) => Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(v);
