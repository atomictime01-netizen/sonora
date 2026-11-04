"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { VisualMeta } from "@/lib/types";
import { lut, type ColormapName } from "@/lib/colormaps";
import { hz, mmss } from "@/lib/format";
import { usePlayer, usePlayhead } from "@/lib/player";

export type FreqScale = "linear" | "log";

export interface TimeView {
  t0: number;
  t1: number;
}

const NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** Map each display row to a matrix bin and a label frequency. */
function rowMapping(meta: VisualMeta, kind: string, rows: number, fmin: number, fmax: number, scale: FreqScale) {
  const bins = meta.bins;
  const idx = new Int32Array(rows);
  const freq = new Float32Array(rows);
  for (let y = 0; y < rows; y++) {
    const p = 1 - (y + 0.5) / rows; // 0 bottom .. 1 top
    if (kind === "stft") {
      const f = scale === "log" ? fmin * Math.pow(fmax / fmin, p) : fmin + p * (fmax - fmin);
      freq[y] = f;
      idx[y] = Math.min(bins - 1, Math.max(0, Math.round(f / ((meta.sr ?? 22050) / (meta.n_fft ?? 2048)))));
    } else if (kind === "mel") {
      const fr = meta.freqs_hz ?? [];
      let i0 = fr.findIndex((v) => v >= fmin);
      let i1 = fr.findIndex((v) => v >= fmax);
      if (i0 < 0) i0 = 0;
      if (i1 < 0) i1 = bins - 1;
      const b = Math.round(i0 + p * (i1 - i0));
      idx[y] = Math.min(bins - 1, Math.max(0, b));
      freq[y] = fr[idx[y]] ?? 0;
    } else if (kind === "cqt") {
      const f0 = meta.fmin_hz ?? 32.703;
      const b0 = Math.max(0, 12 * Math.log2(Math.max(fmin, f0) / f0));
      const b1 = Math.min(bins - 1, 12 * Math.log2(Math.max(fmax, f0) / f0));
      const b = Math.round(b0 + p * (b1 - b0));
      idx[y] = Math.min(bins - 1, Math.max(0, b));
      freq[y] = f0 * Math.pow(2, idx[y] / 12);
    } else {
      // chroma: 12 rows, C at the bottom
      idx[y] = Math.min(bins - 1, Math.floor(p * bins));
      freq[y] = idx[y];
    }
  }
  return { idx, freq };
}

export function noteName(f: number) {
  if (f <= 0) return "";
  const midi = Math.round(69 + 12 * Math.log2(f / 440));
  return `${NOTE[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

export function MatrixView({
  trackId,
  data,
  meta,
  kind,
  duration,
  view,
  onView,
  colormap,
  fmin,
  fmax,
  scale = "log",
  height = 340,
  follow = false,
  exportName,
  exportRef,
}: {
  trackId: string;
  data: Uint8Array;
  meta: VisualMeta;
  kind: "stft" | "mel" | "cqt" | "chroma";
  duration: number;
  view: TimeView;
  onView: (v: TimeView) => void;
  colormap: ColormapName;
  fmin: number;
  fmax: number;
  scale?: FreqScale;
  height?: number;
  follow?: boolean;
  exportName?: string;
  exportRef?: React.MutableRefObject<(() => void) | null>;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(300);
  const [hover, setHover] = useState<{ x: number; y: number; t: number; label: string; v: number } | null>(null);
  const drag = useRef<{ x: number; view: TimeView; moved: boolean } | null>(null);
  const playhead = usePlayhead(trackId);
  const seek = usePlayer((s) => s.seek);
  const AXIS = 48;

  useEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(300, e.contentRect.width)));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);

  const plotW = width - AXIS;
  const rows = kind === "chroma" ? 12 * 12 : height;
  const mapping = useMemo(() => rowMapping(meta, kind, rows, fmin, fmax, scale), [meta, kind, rows, fmin, fmax, scale]);

  // Draw at device-pixel width for crispness; rows are fixed (chroma uses blocky rows).
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(plotW * dpr);
    c.width = W;
    c.height = rows;
    c.style.width = `${plotW}px`;
    c.style.height = `${height}px`;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(W, rows);
    const L = lut(colormap);
    const fps = meta.fps;
    const bins = meta.bins;
    const frames = meta.frames;
    const span = Math.max(0.05, view.t1 - view.t0);
    const { idx } = mapping;
    for (let x = 0; x < W; x++) {
      const ta = view.t0 + (x / W) * span;
      const tb = view.t0 + ((x + 1) / W) * span;
      let f0 = Math.floor(ta * fps);
      let f1 = Math.max(f0 + 1, Math.floor(tb * fps));
      f0 = Math.max(0, Math.min(frames - 1, f0));
      f1 = Math.max(f0 + 1, Math.min(frames, f1));
      for (let y = 0; y < rows; y++) {
        const b = idx[y];
        let v = 0;
        for (let f = f0; f < f1; f++) {
          const s = data[f * bins + b];
          if (s > v) v = s;
        }
        const o = (y * W + x) * 4;
        const l = v * 4;
        img.data[o] = L[l];
        img.data[o + 1] = L[l + 1];
        img.data[o + 2] = L[l + 2];
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [data, meta, mapping, rows, plotW, height, view, colormap]);

  // Follow the playhead: keep it inside the view while playing.
  useEffect(() => {
    if (!follow) return;
    const span = view.t1 - view.t0;
    if (span >= duration - 0.01) return;
    if (playhead < view.t0 || playhead > view.t1 - span * 0.1) {
      const t0 = Math.max(0, Math.min(duration - span, playhead - span * 0.1));
      onView({ t0, t1: t0 + span });
    }
  }, [follow, playhead, view, duration, onView]);

  const xToT = useCallback((x: number) => view.t0 + (x / plotW) * (view.t1 - view.t0), [view, plotW]);

  const doExport = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    c.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${exportName ?? "sonora"}-${kind}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
  }, [exportName, kind]);
  useEffect(() => {
    if (exportRef) exportRef.current = doExport;
  }, [exportRef, doExport]);

  const ticks = useMemo(() => {
    if (kind === "chroma") return NOTE.map((n, i) => ({ y: height - ((i + 0.5) / 12) * height, label: n }));
    const out: { y: number; label: string }[] = [];
    const n = 6;
    for (let i = 0; i <= n; i++) {
      const y = (i / n) * (height - 1);
      const r = Math.min(rows - 1, Math.round((y / height) * rows));
      const f = mapping.freq[r];
      out.push({ y, label: kind === "cqt" ? noteName(f) : hz(f) });
    }
    return out;
  }, [kind, mapping, height, rows]);

  const span = view.t1 - view.t0;
  const timeTicks = Array.from({ length: 6 }, (_, i) => view.t0 + (span * i) / 5);
  const phX = ((playhead - view.t0) / span) * plotW;

  return (
    <div ref={wrap} className="relative w-full min-w-0 select-none overflow-hidden">
      <div className="flex">
        <div className="relative shrink-0" style={{ width: AXIS, height }}>
          {ticks.map((t, i) => (
            <span key={i} className="num absolute right-2 -translate-y-1/2 text-[10px] text-ink-3" style={{ top: Math.min(height - 6, Math.max(6, t.y)) }}>
              {t.label}
            </span>
          ))}
        </div>
        <div
          className="relative cursor-crosshair overflow-hidden rounded-sm bg-sunken"
          style={{ width: plotW, height }}
          onWheel={(e) => {
            if (!e.ctrlKey && !e.shiftKey && Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            const pivot = xToT(e.clientX - rect.left);
            const factor = e.deltaY > 0 ? 1.25 : 0.8;
            const newSpan = Math.min(duration, Math.max(1, span * factor));
            let t0 = pivot - ((pivot - view.t0) / span) * newSpan;
            t0 = Math.max(0, Math.min(duration - newSpan, t0));
            onView({ t0, t1: t0 + newSpan });
          }}
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, view, moved: false };
          }}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const px = e.clientX - rect.left;
            const py = e.clientY - rect.top;
            if (drag.current) {
              const dx = e.clientX - drag.current.x;
              if (Math.abs(dx) > 3) drag.current.moved = true;
              if (drag.current.moved) {
                const v0 = drag.current.view;
                const sp = v0.t1 - v0.t0;
                let t0 = v0.t0 - (dx / plotW) * sp;
                t0 = Math.max(0, Math.min(duration - sp, t0));
                onView({ t0, t1: t0 + sp });
              }
            }
            const t = xToT(px);
            const r = Math.min(rows - 1, Math.max(0, Math.floor((py / height) * rows)));
            const f = Math.max(0, Math.min(meta.frames - 1, Math.floor(t * meta.fps)));
            const raw = data[f * meta.bins + mapping.idx[r]] ?? 0;
            const value = meta.min + (raw / 255) * (meta.max - meta.min);
            const label = kind === "chroma" ? NOTE[mapping.idx[r]] : kind === "cqt" ? `${noteName(mapping.freq[r])} · ${hz(mapping.freq[r])}` : hz(mapping.freq[r]);
            setHover({ x: px, y: py, t, label, v: value });
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            drag.current = null;
            if (d && !d.moved) {
              const rect = e.currentTarget.getBoundingClientRect();
              seek(xToT(e.clientX - rect.left));
            }
          }}
          onPointerLeave={() => setHover(null)}
          onDoubleClick={() => onView({ t0: 0, t1: duration })}
        >
          <canvas ref={canvas} className="block" style={{ imageRendering: kind === "chroma" ? "pixelated" : "auto" }} />
          {phX >= 0 && phX <= plotW && playhead > 0 && (
            <div className="pointer-events-none absolute inset-y-0 w-[2px] bg-cyan shadow-[0_0_8px_rgba(63,216,240,0.9)]" style={{ left: phX - 1 }} />
          )}
          {hover && (
            <>
              <div className="pointer-events-none absolute inset-y-0 w-px bg-white/30" style={{ left: hover.x }} />
              <div className="pointer-events-none absolute inset-x-0 h-px bg-white/20" style={{ top: hover.y }} />
              <div
                className="num pointer-events-none absolute z-10 rounded border border-line-2 bg-panel-3 px-2 py-1 text-[11px] text-ink"
                style={{ left: Math.min(hover.x + 12, plotW - 170), top: Math.min(hover.y + 12, height - 40) }}
              >
                {mmss(hover.t, true)} · {hover.label}
                <span className="block text-ink-3">
                  {kind === "chroma" ? `energy ${(hover.v * 100).toFixed(0)}%` : `${hover.v.toFixed(1)} dB`}
                </span>
              </div>
            </>
          )}
        </div>
      </div>
      <div className="relative ml-[48px] h-5">
        {timeTicks.map((t, i) => (
          <span
            key={i}
            className="num absolute top-1 text-[10px] text-ink-3"
            style={{ left: `${(i / 5) * 100}%`, transform: i === 0 ? "none" : i === 5 ? "translateX(-100%)" : "translateX(-50%)" }}
          >
            {mmss(t, span < 20)}
          </span>
        ))}
      </div>
    </div>
  );
}
