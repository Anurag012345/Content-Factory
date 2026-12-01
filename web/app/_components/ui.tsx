// Shared UI primitives: one look for buttons, fields, pills and states across every page.
import type { ComponentProps, ReactNode } from "react";
import { Article, EnvelopeSimple, LinkedinLogo, WarningCircle } from "@phosphor-icons/react/dist/ssr";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

const BUTTON = {
  primary: "bg-zinc-900 text-white hover:bg-zinc-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]",
  accent: "bg-accent-600 text-white hover:bg-accent-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]",
  secondary: "bg-white text-zinc-800 border border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50",
  ghost: "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100",
  danger: "bg-white text-rose-700 border border-rose-200 hover:bg-rose-50",
};

export function Button({ variant = "secondary", size = "md", className, ...p }:
  ComponentProps<"button"> & { variant?: keyof typeof BUTTON; size?: "sm" | "md" }) {
  return (
    <button
      {...p}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-full font-medium transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]",
        "active:scale-[0.98] active:translate-y-px disabled:pointer-events-none disabled:opacity-50",
        size === "sm" ? "h-8 px-3.5 text-xs" : "h-10 px-5 text-sm",
        BUTTON[variant], className,
      )}
    />
  );
}

export function Field({ label, htmlFor, help, error, children, className }:
  { label: string; htmlFor?: string; help?: ReactNode; error?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx("flex flex-col gap-2", className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium text-zinc-800">{label}</label>
      {children}
      {help && !error && <p className="text-xs leading-relaxed text-zinc-500">{help}</p>}
      {error && <p className="text-xs text-rose-600">{error}</p>}
    </div>
  );
}

const TONES = {
  neutral: "bg-zinc-100 text-zinc-700 ring-zinc-200",
  accent: "bg-accent-50 text-accent-700 ring-accent-100",
  amber: "bg-amber-50 text-amber-800 ring-amber-200/70",
  rose: "bg-rose-50 text-rose-700 ring-rose-200/70",
  blue: "bg-sky-50 text-sky-800 ring-sky-200/70",
};
export type Tone = keyof typeof TONES;

export function Pill({ tone = "neutral", live, children, className }:
  { tone?: Tone; live?: boolean; children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset", TONES[tone], className)}>
      {live !== undefined && (
        <span className={cx("size-1.5 rounded-full bg-current", live && "animate-breathe")} aria-hidden />
      )}
      {children}
    </span>
  );
}

const RUN_TONE: Record<string, Tone> = { running: "blue", waiting: "amber", done: "accent", failed: "rose" };
const RUN_LABEL: Record<string, string> = { running: "Agents working", waiting: "Needs review", done: "Done", failed: "Failed" };
export function RunStatus({ status }: { status: string }) {
  return <Pill tone={RUN_TONE[status] ?? "neutral"} live={status === "running"}>{RUN_LABEL[status] ?? status}</Pill>;
}

const CHANNEL_ICON = { blog: Article, linkedin: LinkedinLogo, email: EnvelopeSimple };
export function ChannelTag({ channel }: { channel: string }) {
  const Icon = CHANNEL_ICON[channel as keyof typeof CHANNEL_ICON] ?? Article;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium capitalize text-zinc-600">
      <Icon size={15} weight="duotone" className="text-zinc-500" />
      {channel === "linkedin" ? "LinkedIn" : channel}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div className={cx("rounded-xl bg-[linear-gradient(90deg,#f4f4f5_0%,#e9e9ec_50%,#f4f4f5_100%)] bg-[length:200%_100%] animate-shimmer", className)} />
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-3xl border border-dashed border-zinc-300 bg-white/60 p-8">
      <div className="grid size-10 place-items-center rounded-2xl bg-zinc-100 text-zinc-600">{icon}</div>
      <div>
        <p className="font-medium text-zinc-900">{title}</p>
        {children && <div className="mt-1 max-w-[52ch] text-sm leading-relaxed text-zinc-500">{children}</div>}
      </div>
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
      <WarningCircle size={18} weight="duotone" className="mt-px shrink-0" />
      <span>{children}</span>
    </p>
  );
}

export function PageHeader({ eyebrow, title, children, actions }:
  { eyebrow: string; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-950 md:text-4xl">{title}</h1>
        {children && <p className="mt-2 max-w-[65ch] text-base leading-relaxed text-zinc-500">{children}</p>}
      </div>
      {actions}
    </header>
  );
}
