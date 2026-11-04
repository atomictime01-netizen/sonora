"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BROWSER_STORAGE, api } from "@/lib/api";
import { DIMENSIONS, DIM_COLOR, DIM_SHORT } from "@/lib/palette";
import { mmss, relativeTime } from "@/lib/format";
import type { AnalysisRecord } from "@/lib/types";
import { Chip, EmptyState, Spinner } from "@/components/ui";

export function ProfileStrip({ scores }: { scores: Record<string, number> }) {
  return (
    <div className="flex items-end gap-1" aria-label="Six-dimension profile">
      {DIMENSIONS.map((d) => (
        <div key={d} className="flex flex-col items-center gap-1" title={`${d.replace("_", " ")} ${Math.round(scores[d] ?? 0)}`}>
          <div className="relative h-7 w-1.5 rounded-sm bg-panel-3">
            <div className="absolute inset-x-0 bottom-0 rounded-sm" style={{ height: `${scores[d] ?? 0}%`, background: DIM_COLOR[d] }} />
          </div>
          <span className="num text-[8px] text-ink-3">{DIM_SHORT[d][0]}</span>
        </div>
      ))}
    </div>
  );
}

export function RecentList({ limit = 6 }: { limit?: number }) {
  const [items, setItems] = useState<AnalysisRecord[] | null>(null);
  useEffect(() => {
    api
      .list(true)
      .then((r) => setItems(r.analyses.slice(0, limit)))
      .catch(() => setItems([]));
  }, [limit]);
  if (items === null) return <Spinner />;
  if (items.length === 0)
    return (
      <EmptyState title="No analyses yet">
        {BROWSER_STORAGE
          ? "Your first analysis will appear here. Your library is saved in this browser."
          : "Your first analysis will appear here. With “Keep in library” on, it stays until you delete it."}
      </EmptyState>
    );
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
      {items.map((r) => (
        <li key={r.id}>
          <Link href={`/analysis/${r.id}`} className="flex items-center gap-4 px-4 py-3 transition-colors hover:bg-panel-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-ink">{r.title || r.filename}</p>
              <p className="num truncate text-[12px] text-ink-3">
                {mmss(r.duration)} · {r.format?.toUpperCase()} · {relativeTime(r.created_at)}
                {r.summary?.key ? ` · ${r.summary.key}` : ""}
                {r.summary?.bpm ? ` · ${Math.round(r.summary.bpm)} BPM` : ""}
              </p>
            </div>
            {r.summary?.moods?.length ? (
              <span className="hidden truncate text-[12px] text-ink-2 lg:block">{r.summary.moods.join(" · ")}</span>
            ) : null}
            {r.status === "complete" && r.summary ? (
              <ProfileStrip scores={r.summary.scores} />
            ) : (
              <Chip tone={r.status === "failed" ? "critical" : r.status === "cancelled" ? "neutral" : "violet"}>{r.status}</Chip>
            )}
            <Chip>{r.mode}</Chip>
          </Link>
        </li>
      ))}
    </ul>
  );
}
