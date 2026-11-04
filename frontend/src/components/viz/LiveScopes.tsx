"use client";

import { useEffect, useRef, useState } from "react";
import { audioSampleRate, getAnalyser, useIsActive, usePlayer } from "@/lib/player";
import { hz } from "@/lib/format";
import { Segmented } from "@/components/ui";

const BANDS: [string, number, number][] = [
  ["Sub", 20, 60],
  ["Bass", 60, 250],
  ["Low-mid", 250, 500],
  ["Mid", 500, 2000],
  ["High-mid", 2000, 4000],
  ["Presence", 4000, 6000],
  ["Brilliance", 6000, 20000],
];

const RANGES = {
  full: [20, 20000],
  bass: [20, 300],
  mids: [200, 5000],
  highs: [2000, 20000],
} as const;

function useCanvasSize(ref: React.RefObject<HTMLDivElement | null>, height: number) {
  const [w, setW] = useState(300);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return { w, h: height };
}

function Idle({ active }: { active: boolean }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[12px] text-ink-3">
      {active ? "Press play — this view analyses the audio in real time." : "Load this track in the player to see it live."}
    </div>
  );
}

export function SpectrumAnalyzer({ trackId, height = 260 }: { trackId: string; height?: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { w, h } = useCanvasSize(wrap, height);
  const [range, setRange] = useState<keyof typeof RANGES>("full");
  const [scale, setScale] = useState<"log" | "linear">("log");
  const [bands, setBands] = useState<number[]>(BANDS.map(() => -100));
  const playing = usePlayer((s) => s.playing);
  const active = useIsActive(trackId);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !playing || !active) return;
    const analyser = getAnalyser();
    if (!analyser) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    const bins = analyser.frequencyBinCount;
    const buf = new Float32Array(bins);
    const peak = new Float32Array(bins).fill(-140);
    const sr = audioSampleRate();
    const [fmin, fmax] = RANGES[range];
    const DBMIN = -110;
    const DBMAX = -10;
    const L = 38;
    const B = 18;
    const pw = w - L - 8;
    const ph = h - B - 8;
    const fx = (f: number) =>
      L + (scale === "log" ? Math.log(f / fmin) / Math.log(fmax / fmin) : (f - fmin) / (fmax - fmin)) * pw;
    const dy = (db: number) => 6 + (1 - (Math.max(DBMIN, Math.min(DBMAX, db)) - DBMIN) / (DBMAX - DBMIN)) * ph;
    let raf = 0;
    let frame = 0;
    const draw = () => {
      analyser.getFloatFrequencyData(buf);
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(236,235,243,0.07)";
      ctx.fillStyle = "#8d8ba0";
      ctx.font = "10px var(--font-geist-mono), monospace";
      ctx.lineWidth = 1;
      for (let db = DBMIN; db <= DBMAX; db += 20) {
        ctx.beginPath();
        ctx.moveTo(L, dy(db));
        ctx.lineTo(w - 8, dy(db));
        ctx.stroke();
        ctx.fillText(`${db}`, 6, dy(db) + 3);
      }
      const gridF = scale === "log" ? [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000] : [fmin, (fmin + fmax) / 4, (fmin + fmax) / 2, ((fmin + fmax) * 3) / 4, fmax];
      for (const f of gridF) {
        if (f < fmin || f > fmax) continue;
        ctx.beginPath();
        ctx.moveTo(fx(f), 6);
        ctx.lineTo(fx(f), 6 + ph);
        ctx.stroke();
        ctx.fillText(hz(f), Math.min(fx(f) - 10, w - 40), h - 4);
      }
      ctx.beginPath();
      let started = false;
      const fill = new Path2D();
      for (let i = 1; i < bins; i++) {
        const f = (i * sr) / (2 * bins);
        if (f < fmin || f > fmax) continue;
        peak[i] = Math.max(buf[i], peak[i] - 0.35);
        const X = fx(f);
        const Y = dy(buf[i]);
        if (!started) {
          ctx.moveTo(X, Y);
          fill.moveTo(X, 6 + ph);
          fill.lineTo(X, Y);
          started = true;
        } else {
          ctx.lineTo(X, Y);
          fill.lineTo(X, Y);
        }
      }
      fill.lineTo(L + pw, 6 + ph);
      fill.closePath();
      ctx.fillStyle = "rgba(63,216,240,0.10)";
      ctx.fill(fill);
      ctx.strokeStyle = "#3fd8f0";
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.stroke();
      // peak hold
      ctx.beginPath();
      started = false;
      for (let i = 1; i < bins; i += 2) {
        const f = (i * sr) / (2 * bins);
        if (f < fmin || f > fmax) continue;
        const X = fx(f);
        const Y = dy(peak[i]);
        if (!started) {
          ctx.moveTo(X, Y);
          started = true;
        } else ctx.lineTo(X, Y);
      }
      ctx.strokeStyle = "rgba(255,79,168,0.55)";
      ctx.lineWidth = 1;
      ctx.stroke();
      if (frame++ % 6 === 0) {
        setBands(
          BANDS.map(([, lo, hi]) => {
            let sum = 0;
            let n = 0;
            for (let i = 1; i < bins; i++) {
              const f = (i * sr) / (2 * bins);
              if (f >= lo && f < hi) {
                sum += Math.pow(10, buf[i] / 10);
                n++;
              }
            }
            return n ? 10 * Math.log10(sum / n + 1e-12) : -100;
          }),
        );
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [w, h, range, scale, playing, active]);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented
          size="sm"
          label="Frequency range"
          value={range}
          onChange={setRange}
          options={[
            { id: "full", label: "20 Hz–20 kHz" },
            { id: "bass", label: "Bass" },
            { id: "mids", label: "Mids" },
            { id: "highs", label: "Highs" },
          ]}
        />
        <Segmented size="sm" label="Frequency scale" value={scale} onChange={setScale} options={[{ id: "log", label: "Log" }, { id: "linear", label: "Linear" }]} />
        <span className="text-[11px] text-ink-3">
          <span className="text-cyan">—</span> live FFT (8192) · <span className="text-[#ff8cc4]">—</span> peak hold
        </span>
      </div>
      <div ref={wrap} className="relative w-full min-w-0 overflow-hidden rounded-md bg-sunken">
        <canvas ref={canvas} style={{ width: w, height: h }} className="block" aria-label="Live frequency spectrum" />
        {(!playing || !active) && <Idle active={active} />}
      </div>
      <dl className="mt-3 grid grid-cols-4 gap-2 md:grid-cols-7">
        {BANDS.map(([name, lo, hi], i) => (
          <div key={name} className="rounded-md border border-line px-2 py-1.5">
            <dt className="text-[10px] text-ink-3">
              {name} <span className="num">{hz(lo)}–{hz(hi)}</span>
            </dt>
            <dd className="num text-[13px] text-ink">{playing && active ? `${bands[i].toFixed(0)} dB` : "–"}</dd>
            <div className="mt-1 h-1 rounded-full bg-panel-3">
              <div className="h-1 rounded-full bg-cyan" style={{ width: `${playing && active ? Math.max(0, Math.min(100, ((bands[i] + 110) / 90) * 100)) : 0}%` }} />
            </div>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function Oscilloscope({ trackId, height = 220 }: { trackId: string; height?: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { w, h } = useCanvasSize(wrap, height);
  const [ms, setMs] = useState<"5" | "10" | "25" | "50" | "100">("25");
  const [gain, setGain] = useState<"1" | "2" | "4">("1");
  const playing = usePlayer((s) => s.playing);
  const active = useIsActive(trackId);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !playing || !active) return;
    const analyser = getAnalyser();
    if (!analyser) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    const buf = new Float32Array(analyser.fftSize);
    const sr = audioSampleRate();
    const span = Math.min(buf.length / 2, Math.round((Number(ms) / 1000) * sr));
    const g = Number(gain);
    let raf = 0;
    const draw = () => {
      analyser.getFloatTimeDomainData(buf);
      // Rising zero-crossing trigger for a stable trace.
      let start = 0;
      for (let i = 1; i < buf.length - span; i++) {
        if (buf[i - 1] < 0 && buf[i] >= 0) {
          start = i;
          break;
        }
      }
      ctx.clearRect(0, 0, w, h);
      const mid = h / 2;
      ctx.strokeStyle = "rgba(236,235,243,0.07)";
      ctx.lineWidth = 1;
      for (let k = 0; k <= 10; k++) {
        ctx.beginPath();
        ctx.moveTo((k / 10) * w, 0);
        ctx.lineTo((k / 10) * w, h);
        ctx.stroke();
      }
      for (const a of [-1, -0.5, 0, 0.5, 1]) {
        ctx.beginPath();
        ctx.moveTo(0, mid - a * (h / 2 - 8));
        ctx.lineTo(w, mid - a * (h / 2 - 8));
        ctx.stroke();
      }
      ctx.beginPath();
      for (let i = 0; i < span; i++) {
        const X = (i / span) * w;
        const Y = mid - Math.max(-1, Math.min(1, buf[start + i] * g)) * (h / 2 - 8);
        if (i === 0) ctx.moveTo(X, Y);
        else ctx.lineTo(X, Y);
      }
      ctx.strokeStyle = "#3fd8f0";
      ctx.lineWidth = 2;
      ctx.shadowColor = "rgba(63,216,240,0.6)";
      ctx.shadowBlur = 8;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#8d8ba0";
      ctx.font = "10px var(--font-geist-mono), monospace";
      ctx.fillText(`+${(1 / g).toFixed(2)}`, 4, 14);
      ctx.fillText(`−${(1 / g).toFixed(2)}`, 4, h - 6);
      ctx.fillText(`${ms} ms`, w - 44, h - 6);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [w, h, ms, gain, playing, active]);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented
          size="sm"
          label="Time window"
          value={ms}
          onChange={setMs}
          options={(["5", "10", "25", "50", "100"] as const).map((v) => ({ id: v, label: `${v} ms` }))}
        />
        <Segmented size="sm" label="Amplitude gain" value={gain} onChange={setGain} options={(["1", "2", "4"] as const).map((v) => ({ id: v, label: `${v}×` }))} />
        <span className="text-[11px] text-ink-3">Triggered on rising zero crossings · full scale = ±1.0</span>
      </div>
      <div ref={wrap} className="relative w-full min-w-0 overflow-hidden rounded-md bg-sunken">
        <canvas ref={canvas} style={{ width: w, height: h }} className="block" aria-label="Oscilloscope" />
        {(!playing || !active) && <Idle active={active} />}
      </div>
    </div>
  );
}
