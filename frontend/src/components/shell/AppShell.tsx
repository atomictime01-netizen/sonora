"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { BookOpen, Columns3, Library, Menu, Plus, X } from "lucide-react";
import { api } from "@/lib/api";
import type { AnalysisRecord } from "@/lib/types";
import { mmss } from "@/lib/format";
import { usePlayer } from "@/lib/player";
import { cx } from "@/components/ui";
import { Wordmark } from "./Logo";
import { TransportBar } from "./TransportBar";

const NAV = [
  { href: "/", label: "New analysis", icon: Plus },
  { href: "/library", label: "Library", icon: Library },
  { href: "/compare", label: "Compare", icon: Columns3 },
  { href: "/methods", label: "Methods & models", icon: BookOpen },
];

function useRecent(pathname: string) {
  const [items, setItems] = useState<AnalysisRecord[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .list(true)
        .then((r) => alive && setItems(r.analyses.slice(0, 8)))
        .catch(() => alive && setItems([]));
    load();
    const id = setInterval(load, 8000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [pathname]);
  return items;
}

function useStatus() {
  const [s, setS] = useState<{ ok: boolean; essentia?: boolean; clap?: boolean; llm?: boolean; warm?: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .health()
        .then((h) => alive && setS({ ok: true, essentia: h.models.essentia, clap: h.models.clap, llm: h.models.llm, warm: h.warm }))
        .catch(() => alive && setS({ ok: false }));
    load();
    const id = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  return s;
}

function StatusDot({ on, label }: { on: boolean | undefined; label: string }) {
  return (
    <span className="flex items-center gap-2 text-[11px] text-ink-3">
      <span className={cx("h-1.5 w-1.5 rounded-full", on ? "bg-good" : "bg-panel-3 ring-1 ring-line-3")} aria-hidden />
      {label}
      <span className="sr-only">{on ? "available" : "unavailable"}</span>
    </span>
  );
}

function RailWithPath({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return <RailInner pathname={pathname} onNavigate={onNavigate} />;
}

// usePathname suspends on dynamic routes under Cache Components; the fallback renders the
// same rail without an active item so the shell stays in the static prerender.
function Rail({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Suspense fallback={<RailInner pathname="" onNavigate={onNavigate} />}>
      <RailWithPath onNavigate={onNavigate} />
    </Suspense>
  );
}

function RailInner({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  const recent = useRecent(pathname);
  const status = useStatus();
  const active = usePlayer((s) => s.track?.id);
  return (
    <nav aria-label="Primary" className="flex h-full flex-col">
      <div className="flex h-14 items-center px-5">
        <Link href="/" onClick={onNavigate} aria-label="SONORA home">
          <Wordmark />
        </Link>
      </div>
      <ul className="space-y-0.5 px-3 pt-2">
        {NAV.map(({ href, label, icon: Icon }) => {
          const on = href === "/" ? pathname === "/" : pathname.startsWith(href);
          return (
            <li key={href}>
              <Link
                href={href}
                onClick={onNavigate}
                className={cx(
                  "flex h-9 items-center gap-3 rounded-md px-2.5 text-[13px] transition-colors",
                  on ? "bg-panel-3 text-ink" : "text-ink-2 hover:bg-panel-2 hover:text-ink",
                )}
                aria-current={on ? "page" : undefined}
              >
                <Icon size={16} className={on ? "text-cyan" : "text-ink-3"} />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>

      <div className="mt-6 min-h-0 flex-1 overflow-y-auto px-3">
        <p className="px-2.5 pb-2 text-[12px] font-medium text-ink-3">Recent</p>
        {recent.length === 0 ? (
          <p className="px-2.5 text-[12px] text-ink-3">Analyses you run appear here.</p>
        ) : (
          <ul className="space-y-0.5">
            {recent.map((r) => {
              const on = pathname === `/analysis/${r.id}`;
              return (
                <li key={r.id}>
                  <Link
                    href={`/analysis/${r.id}`}
                    onClick={onNavigate}
                    className={cx(
                      "group flex items-center gap-2.5 rounded-md px-2.5 py-1.5 transition-colors",
                      on ? "bg-panel-2" : "hover:bg-panel-2",
                    )}
                  >
                    <span
                      className={cx(
                        "h-6 w-[3px] shrink-0 rounded-full",
                        active === r.id ? "bg-cyan" : r.status === "complete" ? "bg-line-3" : r.status === "failed" ? "bg-critical" : "bg-violet",
                      )}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span className={cx("block truncate text-[12px]", on ? "text-ink" : "text-ink-2 group-hover:text-ink")}>
                        {r.title || r.filename}
                      </span>
                      <span className="num block text-[11px] text-ink-3">
                        {r.status === "complete"
                          ? `${mmss(r.duration)} · ${r.mode}${r.summary?.bpm ? ` · ${Math.round(r.summary.bpm)} BPM` : ""}`
                          : r.status}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-1.5 border-t border-line px-5 py-4">
        {status && !status.ok ? (
          <p className="text-[11px] leading-snug text-[#ff8a8a]">Analysis server offline. Start the backend on port 8000.</p>
        ) : (
          <>
            <StatusDot on={status?.essentia} label="Essentia models" />
            <StatusDot on={status?.clap} label="CLAP audio-text" />
            <StatusDot on={status?.llm} label="AI explanations" />
            {status && !status.warm && <p className="text-[11px] text-ink-3">Warming up models…</p>}
          </>
        )}
        {/* Deliberately quiet: the notes are background reading, not a destination of the app. */}
        <Link href="/notes" onClick={onNavigate} className="block pt-1.5 text-[11px] text-ink-3 hover:text-ink-2">
          Build notes
        </Link>
      </div>
    </nav>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-h-screen">
      <aside
        className="fixed inset-y-0 left-0 z-30 hidden border-r border-line bg-sunken md:block"
        style={{ width: "var(--rail-w)", bottom: "var(--transport-h)" }}
      >
        <Rail />
      </aside>

      <div className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-line bg-[rgba(11,10,16,0.94)] px-4 md:hidden">
        <Link href="/" aria-label="SONORA home">
          <Wordmark />
        </Link>
        <button aria-label="Open navigation" onClick={() => setOpen(true)} className="rounded-md p-2 text-ink-2 hover:bg-panel-3">
          <Menu size={18} />
        </button>
      </div>
      {open && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-[260px] border-r border-line bg-sunken">
            <button aria-label="Close navigation" onClick={() => setOpen(false)} className="absolute right-3 top-3 rounded-md p-1.5 text-ink-2 hover:bg-panel-3">
              <X size={16} />
            </button>
            <Rail onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}

      <main className="min-w-0 md:pl-[var(--rail-w)]" style={{ paddingBottom: "calc(var(--transport-h) + 24px)" }}>
        {children}
      </main>
      <TransportBar />
    </div>
  );
}
