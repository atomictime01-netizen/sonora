"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Download, MessageSquare, Pause, Play, RefreshCw, Trash2 } from "lucide-react";
import { BROWSER_STORAGE, api } from "@/lib/api";
import type { AnalysisRecord, AnalysisResult } from "@/lib/types";
import { bytes, mmss } from "@/lib/format";
import { useIsActive, usePlayer } from "@/lib/player";
import { Button, Chip, Toggle } from "@/components/ui";

function Menu({ label, icon, children }: { label: string; icon: React.ReactNode; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <Button aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {icon}
        {label}
        <ChevronDown size={13} />
      </Button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-30 mt-1 w-60 rounded-lg border border-line-2 bg-panel-2 p-1 shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function MenuItem({
  href,
  onClick,
  children,
  hint,
  download,
}: {
  href?: string;
  onClick?: () => void;
  children: React.ReactNode;
  hint?: string;
  download?: boolean;
}) {
  const cls = "flex w-full flex-col rounded-md px-2.5 py-1.5 text-left text-[12px] text-ink-2 hover:bg-panel-3 hover:text-ink";
  const body = (
    <>
      <span>{children}</span>
      {hint && <span className="text-[11px] text-ink-3">{hint}</span>}
    </>
  );
  return href ? (
    <a
      role="menuitem"
      href={href}
      className={cls}
      target={download ? undefined : "_blank"}
      rel="noreferrer"
      download={download || undefined}
    >
      {body}
    </a>
  ) : (
    <button role="menuitem" onClick={onClick} className={cls}>
      {body}
    </button>
  );
}

export function TrackHeader({
  result,
  record,
  onReanalyse,
  onAsk,
  askOpen,
}: {
  result: AnalysisResult;
  record: AnalysisRecord;
  onReanalyse: (mode: "quick" | "deep") => void;
  onAsk: () => void;
  askOpen: boolean;
}) {
  const router = useRouter();
  const t = result.track;
  const active = useIsActive(result.id);
  const playing = usePlayer((s) => s.playing) && active;
  const [retained, setRetained] = useState(record.retained);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const runExport = async (kind: Parameters<typeof api.exportFile>[1], open = false) => {
    setExportError(null);
    // Open the tab inside the click so pop-up blockers allow it; fill it once the file arrives.
    const tab = open ? window.open("", "_blank") : null;
    try {
      const { blob, filename } = await api.exportFile(result.id, kind);
      const href = URL.createObjectURL(blob);
      if (tab) tab.location.href = href;
      else {
        const a = document.createElement("a");
        a.href = href;
        a.download = filename;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } catch (e) {
      tab?.close();
      setExportError(e instanceof Error ? e.message : "Export failed.");
    }
  };

  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          <button
            aria-label={playing ? "Pause" : "Play"}
            onClick={() => (playing ? usePlayer.getState().pause() : usePlayer.getState().play())}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-cyan text-bg shadow-[0_0_18px_rgba(63,216,240,0.35)] transition-transform hover:scale-[1.04] active:scale-95"
          >
            {playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" className="translate-x-[1px]" />}
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-[22px] font-semibold leading-tight tracking-[-0.01em] text-ink">{t.title}</h1>
            <p className="truncate text-[13px] text-ink-3">{[t.artist, t.album].filter(Boolean).join(" · ") || t.filename}</p>
          </div>
        </div>
        <div className="num mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
          <span>{mmss(t.duration)}</span>
          <span>{t.codec?.toUpperCase()}</span>
          <span>{t.sample_rate ? `${(t.sample_rate / 1000).toFixed(1)} kHz` : ""}</span>
          <span>{t.channels === 1 ? "mono" : t.channels === 2 ? "stereo" : `${t.channels} ch`}</span>
          {t.bit_rate ? <span>{Math.round(t.bit_rate / 1000)} kbps</span> : null}
          <span>{bytes(t.size_bytes)}</span>
          <Chip tone={result.analysis.mode === "deep" ? "violet" : "neutral"}>{result.analysis.mode} analysis</Chip>
          <span>analysed in {result.analysis.processing_s.toFixed(0)} s</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant={askOpen ? "primary" : "outline"} onClick={onAsk}>
          <MessageSquare size={14} /> Ask SONORA
        </Button>
        <Menu label="Re-analyse" icon={<RefreshCw size={14} />}>
          {(close) => (
            <>
              <MenuItem onClick={() => (close(), onReanalyse("deep"))} hint="Timeline, sections, CLAP moods, explanation">
                Deep analysis
              </MenuItem>
              <MenuItem onClick={() => (close(), onReanalyse("quick"))} hint="Fast pass, coarse timeline">
                Quick analysis
              </MenuItem>
            </>
          )}
        </Menu>
        <Menu label="Export" icon={<Download size={14} />}>
          {(close) => (
            <>
              <MenuItem onClick={() => (close(), runExport("report", true))} hint="Printable report — use your browser's Print → PDF">
                Open report
              </MenuItem>
              <MenuItem onClick={() => (close(), runExport("report"))} hint="Self-contained HTML file">
                Download report
              </MenuItem>
              <MenuItem onClick={() => (close(), runExport("json"))} hint="Everything, incl. models & configuration">
                JSON (full analysis)
              </MenuItem>
              <div className="my-1 h-px bg-line" />
              {(["summary", "moods", "timeline", "fingerprint", "sections", "events"] as const).map((k) => (
                <MenuItem key={k} onClick={() => (close(), runExport(`${k}.csv`))}>
                  CSV · {k}
                </MenuItem>
              ))}
            </>
          )}
        </Menu>
        {!BROWSER_STORAGE && (
          <div className="flex items-center gap-3 rounded-md border border-line px-3 py-1.5">
            <Toggle
              checked={retained}
              onChange={async (v) => {
                setRetained(v);
                try {
                  await api.patch(result.id, { retained: v });
                } catch {
                  setRetained(!v);
                }
              }}
              label="Keep in library"
            />
          </div>
        )}
        {confirmDelete ? (
          <span className="flex items-center gap-1">
            <Button
              variant="danger"
              onClick={async () => {
                usePlayer.getState().pause();
                await api.remove(result.id);
                router.push("/library");
              }}
            >
              Delete analysis & audio
            </Button>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Keep
            </Button>
          </span>
        ) : (
          <Button variant="ghost" aria-label="Delete analysis" onClick={() => setConfirmDelete(true)}>
            <Trash2 size={14} />
          </Button>
        )}
      </div>
      {exportError && <p className="w-full text-right text-[12px] text-critical">{exportError}</p>}
    </header>
  );
}
