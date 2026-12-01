"use client";
// Sidebar on desktop, top bar on phones. The active page is highlighted with a shared sliding marker.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { ChartLineUp, Kanban, SquaresFour, UsersThree } from "@phosphor-icons/react";
import { cx } from "./ui";

const LINKS = [
  { href: "/dashboard", label: "Dashboard", icon: SquaresFour },
  { href: "/", label: "Runs", icon: Kanban },
  { href: "/workspaces", label: "Clients", icon: UsersThree },
  { href: "/metrics", label: "Metrics", icon: ChartLineUp },
];

function Mark() {
  return (
    <span className="grid size-8 place-items-center rounded-xl bg-zinc-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
        <rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1.5" fill="#fff" />
        <rect x="9" y="1.5" width="5.5" height="5.5" rx="1.5" fill="#fff" opacity=".45" />
        <rect x="1.5" y="9" width="5.5" height="5.5" rx="1.5" fill="#fff" opacity=".45" />
        <rect x="9" y="9" width="5.5" height="5.5" rx="2.75" fill="#2f9e6e" />
      </svg>
    </span>
  );
}

export function Nav() {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" || path.startsWith("/runs") : path.startsWith(href));
  return (
    <aside className="sticky top-0 z-20 border-b border-zinc-200/70 bg-zinc-50/85 backdrop-blur-md md:h-[100dvh] md:w-60 md:shrink-0 md:border-b-0 md:border-r">
      <div className="flex items-center gap-6 px-4 py-3 md:h-full md:flex-col md:items-stretch md:gap-8 md:px-5 md:py-6">
        <Link href="/" className="flex items-center gap-2.5">
          <Mark />
          <span className="hidden text-[15px] font-semibold tracking-tight sm:inline">Content Factory</span>
        </Link>
        <nav className="-my-1 flex min-w-0 gap-1 overflow-x-auto py-1 md:my-0 md:flex-col md:overflow-visible md:py-0">
          {LINKS.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href}
              className={cx("relative flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
                active(href) ? "text-zinc-950" : "text-zinc-500 hover:text-zinc-900")}>
              {active(href) && (
                <motion.span layoutId="nav-marker" className="absolute inset-0 rounded-xl border border-zinc-200/80 bg-white shadow-soft"
                  transition={{ type: "spring", stiffness: 300, damping: 30 }} />
              )}
              <Icon size={18} weight={active(href) ? "duotone" : "regular"} className="relative" />
              <span className="relative">{label}</span>
            </Link>
          ))}
        </nav>
        <div className="mt-auto hidden rounded-2xl border border-zinc-200/80 bg-white/70 p-4 md:block">
          <p className="eyebrow">Pipeline</p>
          <p className="mt-2 text-xs leading-relaxed text-zinc-600">
            Research, Strategist, Writer and Editor agents. A person approves at every step that matters.
          </p>
        </div>
      </div>
    </aside>
  );
}
