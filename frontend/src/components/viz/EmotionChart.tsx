"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { DimensionKey, Section, Timeline, TrackEvent } from "@/lib/types";
import { DIM_COLOR, DIM_LABEL, EVENT_GLYPH } from "@/lib/palette";
import { mmss } from "@/lib/format";
import { usePlayhead } from "@/lib/player";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(300);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const PAD = { l: 34, r: 12, t: 26, b: 22 };

export function EmotionChart({
  trackId,
  timeline,
  duration,
  sections,
  events,
  dims,
  selected,
  onSelect,
  height = 260,
}: {
  trackId: string;
  timeline: Timeline;
  duration: number;
  sections: Section[];
  events: TrackEvent[];
  dims: DimensionKey[];
  selected: number | null;
  onSelect: (index: number, seekTo: number) => void;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const playhead = usePlayhead(trackId);
  const W = width;
  const H = height;
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const x = (t: number) => PAD.l + (t / Math.max(duration, 1e-6)) * iw;
  const y = (v: number) => PAD.t + (1 - v / 100) * ih;
  const times = timeline.times;

  const paths = useMemo(
    () =>
      dims.map((d) => {
        const c = timeline.curves[d] as number[];
        return { d, path: c.map((v, i) => `${i ? "L" : "M"}${x(times[i]).toFixed(1)},${y(v).toFixed(1)}`).join("") };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dims, timeline, W, H, duration],
  );

  const nearest = (px: number) => {
    const t = ((px - PAD.l) / iw) * duration;
    let best = 0;
    for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - t) < Math.abs(times[best] - t)) best = i;
    return best;
  };

  const hi = hover ?? selected;
  const win = hi != null ? timeline.windows[hi] : null;
  const keyEvents = events.filter((e) => e.type !== "harmonic_shift");

  return (
    <div ref={ref} className="relative w-full min-w-0 select-none overflow-hidden">
      <svg
        width={W}
        height={H}
        role="img"
        aria-label={`Emotional timeline of ${dims.map((d) => DIM_LABEL[d]).join(", ")}; click to jump to a moment`}
        className="block cursor-crosshair"
        onMouseMove={(e) => setHover(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => {
          const i = nearest(e.clientX - e.currentTarget.getBoundingClientRect().left);
          onSelect(i, timeline.windows[i].start);
        }}
      >
        {/* section band */}
        {sections.map((s, i) => (
          <g key={i}>
            <rect x={x(s.start) + 1} y={4} width={Math.max(1, x(s.end) - x(s.start) - 2)} height={14} rx={3}
              fill={s.label ? "rgba(139,108,255,0.18)" : "rgba(236,235,243,0.06)"} />
            {x(s.end) - x(s.start) > 44 && (
              <text x={x(s.start) + 6} y={14.5} fontSize={10} fill={s.label ? "#cfc4ff" : "#8d8ba0"} fontFamily="var(--font-geist-sans)">
                {s.name}
              </text>
            )}
          </g>
        ))}
        {/* grid */}
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="rgba(236,235,243,0.07)" />
            <text x={PAD.l - 8} y={y(v) + 3} fontSize={10} fill="#8d8ba0" textAnchor="end" fontFamily="var(--font-geist-mono)">
              {v}
            </text>
          </g>
        ))}
        {Array.from({ length: 6 }, (_, i) => (duration * i) / 5).map((t) => (
          <text key={t} x={x(t)} y={H - 6} fontSize={10} fill="#8d8ba0" textAnchor={t === 0 ? "start" : t >= duration ? "end" : "middle"} fontFamily="var(--font-geist-mono)">
            {mmss(t)}
          </text>
        ))}
        {/* events */}
        {keyEvents.map((e, i) => (
          <g key={i}>
            <line x1={x(e.time)} x2={x(e.time)} y1={PAD.t} y2={H - PAD.b} stroke="rgba(255,79,168,0.35)" strokeDasharray="2 3" />
            <circle cx={x(e.time)} cy={PAD.t + 2} r={3} fill="#ff4fa8" />
          </g>
        ))}
        {/* curves */}
        {paths.map(({ d, path }) => (
          <path key={d} d={path} fill="none" stroke={DIM_COLOR[d]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {/* selected window */}
        {selected != null && timeline.windows[selected] && (
          <rect x={x(timeline.windows[selected].start)} y={PAD.t} width={x(timeline.windows[selected].end) - x(timeline.windows[selected].start)}
            height={ih} fill="rgba(139,108,255,0.10)" stroke="rgba(139,108,255,0.5)" />
        )}
        {/* crosshair */}
        {hi != null && times[hi] != null && (
          <g>
            <line x1={x(times[hi])} x2={x(times[hi])} y1={PAD.t} y2={H - PAD.b} stroke="rgba(236,235,243,0.35)" />
            {dims.map((d) => (
              <circle key={d} cx={x(times[hi])} cy={y((timeline.curves[d] as number[])[hi])} r={4} fill={DIM_COLOR[d]} stroke="#111118" strokeWidth={2} />
            ))}
          </g>
        )}
        {/* playhead */}
        {playhead > 0 && (
          <g>
            <line x1={x(playhead)} x2={x(playhead)} y1={4} y2={H - PAD.b} stroke="#3fd8f0" strokeWidth={2} />
            <line x1={x(playhead)} x2={x(playhead)} y1={4} y2={H - PAD.b} stroke="#3fd8f0" strokeWidth={6} opacity={0.15} />
          </g>
        )}
      </svg>

      {win && hover != null && (
        <div
          className="pointer-events-none absolute z-10 w-52 rounded-md border border-line-2 bg-panel-3 p-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.45)]"
          style={{ left: Math.min(Math.max(8, x(win.time) + 12), W - 216), top: PAD.t + 4 }}
        >
          <p className="num mb-1.5 text-[11px] text-ink-3">
            {mmss(win.start)}–{mmss(win.end)}
          </p>
          <ul className="space-y-0.5">
            {dims.map((d) => (
              <li key={d} className="flex items-center gap-2 text-[12px]">
                <span className="h-0.5 w-3 rounded" style={{ background: DIM_COLOR[d] }} aria-hidden />
                <span className="num w-7 font-semibold text-ink">{Math.round(win.dims[d])}</span>
                <span className="text-ink-3">{DIM_LABEL[d]}</span>
              </li>
            ))}
          </ul>
          {win.moods.length > 0 && (
            <p className="mt-1.5 border-t border-line pt-1.5 text-[11px] text-ink-2">{win.moods.slice(0, 3).map((m) => m.name).join(" · ")}</p>
          )}
          {keyEvents.some((e) => e.time >= win.start && e.time < win.end) && (
            <p className="mt-1 text-[11px] text-[#ff8cc4]">
              {keyEvents
                .filter((e) => e.time >= win.start && e.time < win.end)
                .map((e) => EVENT_GLYPH[e.type] ?? e.label)
                .join(" · ")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function LoudnessCurve({ trackId, curve, duration, height = 90 }: { trackId: string; curve: { hop_s: number; window_s: number; values: number[] }; duration: number; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const playhead = usePlayhead(trackId);
  const [hover, setHover] = useState<{ x: number; t: number; v: number } | null>(null);
  const vals = curve.values;
  const valid = vals.filter((v) => v > -70);
  const lo = Math.floor(Math.min(...valid, -30) / 5) * 5;
  const hi = Math.ceil(Math.max(...valid, -10) / 5) * 5;
  const W = width;
  const H = height;
  const x = (t: number) => 34 + (t / duration) * (W - 46);
  const y = (v: number) => 6 + (1 - (Math.max(lo, v) - lo) / (hi - lo)) * (H - 24);
  const step = Math.max(1, Math.floor(vals.length / 900));
  const pts: string[] = [];
  for (let i = 0; i < vals.length; i += step) pts.push(`${x(i * curve.hop_s + curve.window_s / 2).toFixed(1)},${y(vals[i]).toFixed(1)}`);
  return (
    <div ref={ref} className="relative w-full min-w-0 overflow-hidden">
      <svg
        width={W}
        height={H}
        role="img"
        aria-label="Short-term loudness (EBU R128, 3 s window)"
        onMouseMove={(e) => {
          const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
          const t = ((px - 34) / (W - 46)) * duration;
          const i = Math.round((t - curve.window_s / 2) / curve.hop_s);
          if (i >= 0 && i < vals.length) setHover({ x: px, t, v: vals[i] });
        }}
        onMouseLeave={() => setHover(null)}
      >
        {[lo, (lo + hi) / 2, hi].map((v) => (
          <g key={v}>
            <line x1={34} x2={W - 12} y1={y(v)} y2={y(v)} stroke="rgba(236,235,243,0.07)" />
            <text x={28} y={y(v) + 3} fontSize={10} textAnchor="end" fill="#8d8ba0" fontFamily="var(--font-geist-mono)">
              {Math.round(v)}
            </text>
          </g>
        ))}
        <polyline points={pts.join(" ")} fill="none" stroke="#b6b4c6" strokeWidth={1.5} />
        {playhead > 0 && <line x1={x(playhead)} x2={x(playhead)} y1={2} y2={H - 16} stroke="#3fd8f0" strokeWidth={2} />}
        {hover && <line x1={hover.x} x2={hover.x} y1={2} y2={H - 16} stroke="rgba(236,235,243,0.35)" />}
        <text x={34} y={H - 3} fontSize={10} fill="#8d8ba0" fontFamily="var(--font-geist-mono)">
          LUFS · short-term (3 s)
        </text>
      </svg>
      {hover && (
        <span className="num pointer-events-none absolute top-0 rounded bg-panel-3 px-1.5 py-0.5 text-[11px] text-ink" style={{ left: Math.min(hover.x + 8, W - 120) }}>
          {mmss(hover.t)} · {hover.v.toFixed(1)} LUFS
        </span>
      )}
    </div>
  );
}
