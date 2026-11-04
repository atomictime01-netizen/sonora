"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { DimensionKey, DimensionScore } from "@/lib/types";
import { DIM_COLOR, DIM_POLES } from "@/lib/palette";
import { Chip, cx } from "@/components/ui";

const SOURCE_LABEL = { model: "trained model", signal: "signal measurement", derived: "derived" } as const;

/**
 * A calibrated 0-100 scale with a needle. The needle's halo spans ± the score's uncertainty;
 * low-confidence scores draw a dashed needle so confidence is never carried by colour alone.
 * `live` places a cyan marker at the value of the window under the playhead.
 */
export function TunerScale({
  dim,
  score,
  live,
  compact = false,
}: {
  dim: DimensionKey;
  score: DimensionScore;
  live?: number | null;
  compact?: boolean;
}) {
  const color = DIM_COLOR[dim];
  const [settled, setSettled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const v = score.value;
  const u = score.uncertainty;
  const lowConf = score.confidence_label === "low";
  const [lo, hi] = DIM_POLES[dim];

  return (
    <div className="group">
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[13px] font-medium text-ink">
            <span className="h-2 w-2 rounded-full" style={{ background: color }} aria-hidden />
            {score.label}
          </h3>
          {!compact && <p className="mt-0.5 truncate text-[12px] text-ink-3">{score.category}</p>}
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="num text-[28px] font-medium leading-none text-ink">{Math.round(v)}</span>
          <span className="num text-[11px] text-ink-3">±{Math.round(u)}</span>
        </div>
      </div>

      <div
        className="relative mt-3 h-9 select-none"
        role="meter"
        aria-label={`${score.label}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(v)}
        aria-valuetext={`${Math.round(v)} out of 100, ${score.category}, ${score.confidence_label} confidence, plus or minus ${Math.round(u)}`}
      >
        {/* scale: minor ticks every 2, majors every 10, category bounds at 20/40/60/80 */}
        <div
          className="absolute inset-x-0 bottom-3 h-2"
          style={{
            backgroundImage: "repeating-linear-gradient(90deg, rgba(236,235,243,0.16) 0 1px, transparent 1px 100%)",
            backgroundSize: "2% 100%",
          }}
          aria-hidden
        />
        {Array.from({ length: 11 }, (_, i) => i * 10).map((t) => (
          <div
            key={t}
            className="absolute bottom-3 w-px"
            style={{
              left: `${t}%`,
              height: t % 20 === 0 ? 14 : 10,
              background: t % 20 === 0 ? "rgba(236,235,243,0.42)" : "rgba(236,235,243,0.26)",
            }}
            aria-hidden
          />
        ))}
        <div className="absolute inset-x-0 bottom-3 h-px bg-line-2" aria-hidden />
        {[0, 50, 100].map((t) => (
          <span
            key={t}
            className="num absolute bottom-0 -translate-x-1/2 text-[9px] leading-none text-ink-3"
            style={{ left: `${t}%`, transform: t === 0 ? "none" : t === 100 ? "translateX(-100%)" : undefined }}
            aria-hidden
          >
            {t}
          </span>
        ))}

        {/* uncertainty halo */}
        <div
          className="absolute bottom-3 top-0 rounded-sm transition-[left,width,opacity] duration-[900ms] ease-[cubic-bezier(.16,1,.3,1)]"
          style={{
            left: `${settled ? Math.max(0, v - u) : 0}%`,
            width: `${settled ? Math.min(100, v + u) - Math.max(0, v - u) : 0}%`,
            background: `linear-gradient(90deg, transparent, ${color}33 35%, ${color}33 65%, transparent)`,
            opacity: settled ? 1 : 0,
          }}
          aria-hidden
        />
        {/* needle */}
        <div
          className="absolute bottom-3 top-0 w-[2px] -translate-x-1/2 rounded-full transition-[left] duration-[900ms] ease-[cubic-bezier(.16,1,.3,1)]"
          style={{
            left: `${settled ? v : 0}%`,
            background: lowConf ? `repeating-linear-gradient(180deg, ${color} 0 3px, transparent 3px 6px)` : color,
            boxShadow: lowConf ? "none" : `0 0 10px ${color}`,
          }}
          aria-hidden
        />
        {live != null && (
          <div
            className="absolute bottom-3 h-3 w-[2px] -translate-x-1/2 rounded-full bg-cyan shadow-[0_0_6px_rgba(63,216,240,0.9)] transition-[left] duration-200"
            style={{ left: `${live}%` }}
            title={`Now: ${Math.round(live)}`}
            aria-hidden
          />
        )}
      </div>

      <div className="mt-1 flex items-center justify-between text-[11px] text-ink-3">
        <span>{lo}</span>
        <span>{hi}</span>
      </div>

      {!compact && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Chip
              tone={score.confidence_label === "high" ? "good" : score.confidence_label === "medium" ? "neutral" : "warn"}
              title="Agreement between evidence sources, reliability of those sources and coverage — not a probability"
            >
              {score.confidence_label} confidence
            </Chip>
            {live != null && (
              <span className="num text-[11px] text-cyan" aria-live="off">
                now {Math.round(live)}
              </span>
            )}
            <button
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="ml-auto inline-flex items-center gap-1 text-[12px] text-ink-3 hover:text-ink"
            >
              Evidence
              <ChevronDown size={13} className={cx("transition-transform", open && "rotate-180")} />
            </button>
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-ink-2">{score.explanation}</p>
          {open && <Evidence score={score} color={color} />}
        </>
      )}
    </div>
  );
}

function Evidence({ score, color }: { score: DimensionScore; color: string }) {
  const totalW = score.components.reduce((a, c) => a + c.weight, 0) || 1;
  return (
    <div className="mt-3 rounded-md border border-line bg-sunken p-3">
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-[11px] text-ink-3">
            <th className="pb-1.5 font-normal">Evidence</th>
            <th className="pb-1.5 font-normal">Reading</th>
            <th className="pb-1.5 text-right font-normal">Weight</th>
          </tr>
        </thead>
        <tbody>
          {score.components.map((c) => (
            <tr key={c.key} className="align-top">
              <td className="py-1.5 pr-3">
                <span className="block text-ink-2">{c.label}</span>
                <span className="block text-[11px] text-ink-3">
                  {SOURCE_LABEL[c.source]}
                  {c.raw ? ` · ${c.raw}` : ""}
                </span>
              </td>
              <td className="w-28 py-2 pr-3">
                <div className="relative h-1.5 rounded-full bg-panel-3">
                  <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${c.value ?? 0}%`, background: color, opacity: 0.85 }} />
                  <div className="absolute -top-0.5 h-2.5 w-px bg-ink-2" style={{ left: `${score.value}%` }} title="Fused score" />
                </div>
                <span className="num mt-1 block text-[11px] text-ink-3">{c.value?.toFixed(0)}</span>
              </td>
              <td className="num py-1.5 text-right text-ink-3">{((c.weight / totalW) * 100).toFixed(0)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {score.missing_components.length > 0 && (
        <p className="mt-2 text-[11px] text-ink-3">Unavailable in this analysis: {score.missing_components.join(", ")}.</p>
      )}
      <p className="mt-2 text-[11px] leading-snug text-ink-3">
        {score.nature} Agreement {Math.round(score.agreement * 100)}% · coverage {Math.round(score.coverage * 100)}% ·{" "}
        {Math.round(score.model_evidence_share * 100)}% of weight from trained models. The tick on each bar marks the fused score.
      </p>
    </div>
  );
}
