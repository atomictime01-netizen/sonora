"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Search, Trash2 } from "lucide-react";
import { BROWSER_STORAGE, api } from "@/lib/api";
import type { AnalysisRecord, SystemInfo } from "@/lib/types";
import { bytes, mmss, relativeTime } from "@/lib/format";
import { ProfileStrip } from "@/components/library/RecentList";
import { Button, Chip, EmptyState, Segmented, Spinner, Toggle } from "@/components/ui";

export default function LibraryPage() {
  const [items, setItems] = useState<AnalysisRecord[] | null>(null);
  const [sys, setSys] = useState<SystemInfo | null>(null);
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<"kept" | "all">("kept");
  const [confirmAll, setConfirmAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localBytes, setLocalBytes] = useState<number | null>(null);
  useEffect(() => {
    if (!BROWSER_STORAGE) return;
    navigator.storage
      ?.estimate?.()
      .then((e) => setLocalBytes(e.usage ?? null))
      .catch(() => undefined);
  }, [items]);

  const load = () => {
    api
      .list(true)
      .then((r) => {
        setItems(r.analyses);
        setError(null);
      })
      .catch(() => setError("Could not reach the SONORA analysis server. Check that the backend is running, then retry."));
    api
      .system()
      .then(setSys)
      .catch(() => undefined);
  };
  useEffect(load, []);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (items ?? []).filter(
      (r) =>
        (BROWSER_STORAGE || scope === "all" || r.retained) &&
        (!needle ||
          [r.title, r.filename, r.artist, r.summary?.key, ...(r.summary?.moods ?? [])].some((v) => v?.toLowerCase().includes(needle))),
    );
  }, [items, q, scope]);

  return (
    <div className="mx-auto max-w-[1180px] px-5 pb-10 pt-8 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.01em] text-ink">Library</h1>
          <p className="mt-1 text-[13px] text-ink-3">
            {BROWSER_STORAGE ? (
              <>
                {items?.length ?? 0} analyses saved in this browser
                {localBytes !== null ? ` · ${bytes(localBytes)}` : ""}. Clearing this site&apos;s data removes them.
              </>
            ) : sys ? (
              <>
                {sys.storage.analyses} analyses · {bytes(sys.storage.bytes)} on disk at <span className="num">{sys.storage.location}</span>
              </>
            ) : (
              "Stored locally on this machine."
            )}
          </p>
        </div>
        {sys && !BROWSER_STORAGE && (
          <div className="max-w-sm rounded-lg border border-line px-4 py-3">
            <Toggle
              checked={sys.storage.history_enabled}
              onChange={async (v) => {
                await api.settings(v);
                load();
              }}
              label="Keep new analyses by default"
              description={`When off, new analyses and their audio are deleted after ${Math.round(sys.storage.ephemeral_ttl_minutes / 60)} h unless you choose to keep them.`}
            />
          </div>
        )}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <label className="relative">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search title, key or mood"
            aria-label="Search analyses"
            className="h-9 w-72 rounded-md border border-line-2 bg-panel pl-8 pr-3 text-[13px] text-ink placeholder:text-ink-3 focus:border-violet focus:outline-none"
          />
        </label>
        {!BROWSER_STORAGE && (
          <Segmented
            label="Which analyses"
            value={scope}
            onChange={setScope}
            options={[
              { id: "kept", label: "Kept" },
              { id: "all", label: "Including temporary" },
            ]}
          />
        )}
        <div className="ml-auto">
          {confirmAll ? (
            <span className="flex items-center gap-2">
              <span className="text-[12px] text-ink-2">Delete every analysis and its audio?</span>
              <Button
                variant="danger"
                onClick={async () => {
                  await api.removeAll();
                  setConfirmAll(false);
                  load();
                }}
              >
                Delete all
              </Button>
              <Button variant="ghost" onClick={() => setConfirmAll(false)}>
                Cancel
              </Button>
            </span>
          ) : (
            <Button variant="danger" onClick={() => setConfirmAll(true)} disabled={!items?.length}>
              <Trash2 size={14} /> Delete all
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-md border border-[rgba(208,59,59,0.45)] px-3 py-2">
          <p className="text-[13px] text-[#ffb0b0]">{error}</p>
          <Button size="sm" onClick={load}>
            Retry
          </Button>
        </div>
      )}

      <div className="mt-4">
        {items === null && error ? null : items === null ? (
          <Spinner />
        ) : visible.length === 0 ? (
          <EmptyState
            title={items.length ? "No analyses match" : "Your library is empty"}
            action={
              <Link href="/" className="text-[13px] text-violet-2 hover:text-ink">
                Analyse a recording →
              </Link>
            }
          >
            {items.length
              ? "Try a different search or include temporary analyses."
              : "Analyses you keep are listed here until you delete them."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-line bg-panel">
            <table className="w-full min-w-[820px] text-[12px]">
              <thead>
                <tr className="border-b border-line text-left text-[11px] text-ink-3">
                  <th className="px-4 py-2.5 font-normal">Recording</th>
                  <th className="px-3 py-2.5 font-normal">Profile</th>
                  <th className="px-3 py-2.5 font-normal">Tempo · key</th>
                  <th className="px-3 py-2.5 font-normal">Moods</th>
                  <th className="px-3 py-2.5 font-normal">Analysed</th>
                  {!BROWSER_STORAGE && <th className="px-3 py-2.5 font-normal">Kept</th>}
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.id} className="border-b border-line last:border-0 hover:bg-panel-2">
                    <td className="max-w-[260px] px-4 py-2.5">
                      <Link href={`/analysis/${r.id}`} className="block truncate text-[13px] font-medium text-ink hover:text-cyan">
                        {r.title || r.filename}
                      </Link>
                      <span className="num block text-ink-3">
                        {mmss(r.duration)} · {r.format?.toUpperCase()} · {bytes(r.size_bytes)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      {r.status === "complete" && r.summary ? (
                        <ProfileStrip scores={r.summary.scores} />
                      ) : (
                        <Chip tone={r.status === "failed" ? "critical" : "violet"}>{r.status}</Chip>
                      )}
                    </td>
                    <td className="num px-3 py-2.5 text-ink-2">
                      {r.summary?.bpm ? `${Math.round(r.summary.bpm)} BPM` : "–"}
                      <span className="block text-ink-3">{r.summary?.key ?? ""}</span>
                    </td>
                    <td className="max-w-[220px] truncate px-3 py-2.5 text-ink-2">{r.summary?.moods?.join(" · ") ?? "–"}</td>
                    <td className="px-3 py-2.5 text-ink-3">
                      {relativeTime(r.created_at)}
                      <span className="block">
                        <Chip>{r.mode}</Chip>
                      </span>
                    </td>
                    {!BROWSER_STORAGE && (
                      <td className="px-3 py-2.5">
                        <Toggle
                          checked={r.retained}
                          onChange={async (v) => {
                            await api.patch(r.id, { retained: v });
                            load();
                          }}
                          label={r.retained ? "Kept" : "Temporary"}
                        />
                      </td>
                    )}
                    <td className="px-4 py-2.5 text-right">
                      <Button
                        size="sm"
                        variant="danger"
                        aria-label={`Delete ${r.title ?? r.filename}`}
                        onClick={async () => {
                          await api.remove(r.id);
                          load();
                        }}
                      >
                        <Trash2 size={13} />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
