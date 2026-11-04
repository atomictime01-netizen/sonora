"use client";

import { useState } from "react";
import { ChevronRight, Info } from "lucide-react";
import type { AnalysisResult, Mood } from "@/lib/types";
import { mmss } from "@/lib/format";
import { usePlayer } from "@/lib/player";
import { Chip, cx } from "@/components/ui";

const KIND_TONE: Record<string, "violet" | "cyan" | "neutral" | "magenta"> = {
  "trained classifier": "violet",
  "trained tagger": "violet",
  "zero-shot similarity": "cyan",
  "SONORA dimension": "neutral",
  "signal indicator": "neutral",
};

function MoodRow({ mood, open, onToggle, rank }: { mood: Mood; open: boolean; onToggle: () => void; rank: number }) {
  const seek = usePlayer((s) => s.seek);
  const value = mood.calibrated_probability != null ? mood.calibrated_probability * 100 : mood.score;
  return (
    <li className="border-b border-line last:border-0">
      <button onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-panel-2">
        <span className="num w-4 text-[11px] text-ink-3">{rank}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="text-[13px] font-medium text-ink">{mood.name}</span>
            <span className="text-[11px] text-ink-3">{mood.group}</span>
          </span>
          <span className="relative mt-1.5 block h-1 rounded-full bg-panel-3">
            <span
              className={cx("absolute inset-y-0 left-0 rounded-full", mood.score >= 50 ? "bg-violet" : "bg-line-3")}
              style={{ width: `${value}%` }}
            />
          </span>
        </span>
        <span className="num w-11 text-right text-[15px] font-medium text-ink">
          {Math.round(value)}
          <span className="text-[10px] text-ink-3">%</span>
        </span>
        <ChevronRight size={14} className={cx("shrink-0 text-ink-3 transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        <div className="space-y-3 bg-sunken px-4 pb-4 pt-3">
          <p className="text-[12px] leading-relaxed text-ink-2">{mood.explanation}</p>
          <div>
            <p className="mb-1.5 text-[11px] font-medium text-ink-3">Evidence (0–100) · weight</p>
            <ul className="space-y-1.5">
              {mood.evidence.map((e) => (
                <li key={e.key} className="flex items-center gap-2 text-[12px]">
                  <Chip tone={KIND_TONE[e.kind] ?? "neutral"} className="w-[118px] justify-center">
                    {e.kind}
                  </Chip>
                  <span className={cx("min-w-0 flex-1 truncate", e.value == null ? "text-ink-3 line-through" : "text-ink-2")}>{e.label}</span>
                  <span className="num w-10 text-right text-ink">{e.value == null ? "n/a" : Math.round(e.value)}</span>
                  <span className="num w-8 text-right text-ink-3">{Math.round(e.weight * 100)}</span>
                </li>
              ))}
            </ul>
          </div>
          {mood.supporting_features.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
              {mood.supporting_features.map((f) => (
                <span key={f.label} className="text-ink-3">
                  {f.label} <span className="num text-ink-2">{f.value}</span>
                </span>
              ))}
            </div>
          )}
          {mood.timestamps.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-ink-3">Strongest at</span>
              {mood.timestamps.map((t) => (
                <button
                  key={t.start}
                  onClick={() => seek(t.start, true)}
                  className="num rounded border border-line-2 px-1.5 py-0.5 text-[11px] text-ink-2 hover:border-cyan hover:text-cyan"
                  title={`Peak ${Math.round(t.peak)} at ${mmss(t.peak_time)} — click to listen`}
                >
                  {mmss(t.start)}–{mmss(t.end)}
                </button>
              ))}
            </div>
          )}
          <p className="text-[11px] text-ink-3">
            {mood.calibrated_probability != null
              ? "Calibrated probability (Platt scaling on labelled validation audio)."
              : `Uncalibrated evidence strength · coverage ${Math.round(mood.evidence_coverage * 100)}% · agreement ${Math.round(mood.evidence_agreement * 100)}%`}
          </p>
        </div>
      )}
    </li>
  );
}

export function MoodPanel({ result, limit = 8 }: { result: AnalysisResult; limit?: number }) {
  const [open, setOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const moods = showAll ? result.moods : result.moods.slice(0, limit);
  const ms = result.mood_summary;
  return (
    <div>
      <ul>
        {moods.map((m, i) => (
          <MoodRow key={m.id} mood={m} rank={i + 1} open={open === m.id} onToggle={() => setOpen(open === m.id ? null : m.id)} />
        ))}
      </ul>
      <div className="flex items-center justify-between border-t border-line px-4 py-2.5">
        <button className="text-[12px] text-ink-3 hover:text-ink" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show top moods" : `Show all ${result.moods.length} moods`}
        </button>
        <span className="flex items-center gap-1 text-[11px] text-ink-3" title={ms.score_semantics}>
          <Info size={12} />
          {ms.calibrated ? "calibrated" : "evidence strength, uncalibrated"}
        </span>
      </div>
      {(ms.blends.length > 0 || ms.open_vocabulary.length > 0) && (
        <div className="space-y-3 border-t border-line px-4 py-3">
          {ms.blends.length > 0 && (
            <div>
              <p className="mb-1.5 text-[11px] font-medium text-ink-3">Mood blends</p>
              <div className="flex flex-wrap gap-1.5">
                {ms.blends.map((b) => (
                  <Chip key={b.label} tone="violet" title={`Both moods ≥ 55 (weaker: ${b.strength})`}>
                    {b.label}
                  </Chip>
                ))}
              </div>
            </div>
          )}
          {ms.open_vocabulary.length > 0 && (
            <div>
              <p className="mb-1.5 text-[11px] font-medium text-ink-3">Discovered descriptors · CLAP similarity</p>
              <div className="flex flex-wrap gap-1.5">
                {ms.open_vocabulary.map((o) => (
                  <Chip key={o.term} tone="cyan" title={`Relative audio–text affinity ${o.affinity} (not a probability)`}>
                    {o.term}
                    <span className="num text-[10px] opacity-70">{Math.round(o.affinity)}</span>
                  </Chip>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
