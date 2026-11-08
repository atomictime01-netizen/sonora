import type { AnalysisResult } from "./types";

/*
  Finds the "drops" for the Tension & Release game: moments where the music releases built-up
  tension. SONORA's timeline is coarse (one point every few seconds) and some tracks have few
  events, so candidates come from three sources and are then snapped to a detected beat:

    events      energy surges, rhythmic/vocal entrances, peaks, key changes …
    sections    every section start, weighted up for choruses and for energy rises
    loudness    beats where the 10 Hz short-term loudness jumps (catches drops the others miss)
*/

export interface Drop {
  /** Release moment, snapped to a beat (seconds). */
  time: number;
  /** When charging can begin (seconds). */
  buildStart: number;
  label: string;
  /** 0.3–1: scales points and the size of the burst. */
  strength: number;
}

export type Grade = "perfect" | "great" | "good" | "early" | "late" | "overheld" | "missed";

/** Half-widths of the timing windows around a drop, in seconds. */
export const WINDOWS = { perfect: 0.06, great: 0.12, good: 0.2 } as const;

export const GRADE_POINTS: Record<Grade, number> = {
  perfect: 1000,
  great: 650,
  good: 350,
  early: 0,
  late: 0,
  overheld: 0,
  missed: 0,
};

export const GRADE_LABEL: Record<Grade, string> = {
  perfect: "PERFECT",
  great: "GREAT",
  good: "GOOD",
  early: "TOO EARLY",
  late: "TOO LATE",
  overheld: "HELD TOO LONG",
  missed: "MISSED",
};

export function isHit(g: Grade): boolean {
  return g === "perfect" || g === "great" || g === "good";
}

/** Grade a release that happened `err` seconds after the drop (negative = early). */
export function gradeRelease(err: number): Grade {
  const a = Math.abs(err);
  if (a <= WINDOWS.perfect) return "perfect";
  if (a <= WINDOWS.great) return "great";
  if (a <= WINDOWS.good) return "good";
  return err < 0 ? "early" : "late";
}

const EVENT_WEIGHT: Record<string, [number, string]> = {
  energy_surge: [1, "Surge"],
  rhythmic_entrance: [0.85, "Beat drops in"],
  emotional_peak: [0.75, "Peak"],
  vocal_entrance: [0.6, "Vocals in"],
  key_change: [0.5, "Key change"],
  instrumentation_change: [0.4, "New sound"],
  harmonic_shift: [0.3, "Shift"],
};

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

export function medianBeatInterval(beats: number[]): number {
  const d: number[] = [];
  for (let i = 1; i < beats.length; i++) d.push(beats[i] - beats[i - 1]);
  if (!d.length) return 0.5;
  d.sort((a, b) => a - b);
  return clamp(d[d.length >> 1], 0.25, 1.5);
}

/** Mean short-term loudness (LUFS) over [a, b], read from the 10 Hz loudness curve. */
function makeLoudness(r: AnalysisResult) {
  const lc = r.loudness_curve;
  const vals = (lc?.values ?? []).map((v) => (Number.isFinite(v) ? Math.max(-60, v) : -60));
  const hop = lc?.hop_s || 0.1;
  const offset = (lc?.window_s ?? 3) / 2;
  const mean = (a: number, b: number) => {
    if (!vals.length) return 0;
    const i0 = clamp(Math.round((a - offset) / hop), 0, vals.length - 1);
    const i1 = clamp(Math.round((b - offset) / hop), i0, vals.length - 1);
    let s = 0;
    for (let i = i0; i <= i1; i++) s += vals[i];
    return s / (i1 - i0 + 1);
  };
  /** Loudness rise (LU) across t: the 1.5 s after it versus the 3 s before it. */
  const rise = (t: number) => mean(t, t + 1.5) - mean(t - 3, t);
  return { vals, hop, offset, rise, available: vals.length > 20 };
}

interface Candidate {
  time: number;
  weight: number;
  label: string;
}

export function findDrops(r: AnalysisResult): Drop[] {
  const duration = r.track.duration;
  const beats = r.beats ?? [];
  const loud = makeLoudness(r);
  const cands: Candidate[] = [];

  for (const e of r.events ?? []) {
    const w = EVENT_WEIGHT[e.type];
    if (w) cands.push({ time: e.time, weight: w[0], label: e.type === "key_change" ? e.label : w[1] });
  }

  const secs = r.sections ?? [];
  for (let i = 1; i < secs.length; i++) {
    const s = secs[i];
    const prev = secs[i - 1];
    const big = s.label === "Chorus" || s.label === "Drop";
    const dE = s.energy != null && prev.energy != null ? s.energy - prev.energy : 0;
    cands.push({
      time: s.start,
      weight: (big ? 0.9 : 0.4) + clamp(dE / 40, -0.3, 0.4),
      label: s.label ?? (dE > 8 ? "Lift" : "New section"),
    });
  }

  // Loudness jumps on beats: local maxima of the rise. Heavily compressed masters jump by only a
  // few LU, so small rises are kept too; their low score means they only fill gaps.
  if (loud.available && beats.length > 8) {
    const rises = beats.map((b) => loud.rise(b));
    for (let i = 1; i < beats.length - 1; i++) {
      if (rises[i] >= 2 && rises[i] >= rises[i - 1] && rises[i] >= rises[i + 1]) {
        cands.push({ time: beats[i], weight: rises[i] >= 4 ? 0.35 : 0.2, label: "Lift" });
      }
    }
  }

  // Snap each candidate to the beat within ±1.5 s with the biggest loudness rise, preferring close beats.
  const scored = cands.map((c) => {
    let t = c.time;
    if (beats.length) {
      let best = -Infinity;
      for (const b of beats) {
        if (b < c.time - 1.5) continue;
        if (b > c.time + 1.5) break;
        const s = (loud.available ? loud.rise(b) : 0) - 2 * Math.abs(b - c.time);
        if (s > best) {
          best = s;
          t = b;
        }
      }
    }
    const rise = loud.available ? loud.rise(t) : 0;
    return { time: t, label: c.label, score: c.weight + clamp(rise / 8, -0.3, 0.5), rise };
  });

  // Greedy pick: strongest first, kept apart so every drop gets its own build. Weak candidates
  // (score below STRONG) are only used when a track would otherwise have too few drops.
  const MIN_GAP = 9;
  const STRONG = 0.5;
  const cap = Math.max(3, Math.floor(duration / 15));
  const minCount = Math.max(3, Math.floor(duration / 30));
  const picked: typeof scored = [];
  const ranked = scored.sort((a, b) => b.score - a.score);
  for (const pass of [STRONG, -Infinity]) {
    for (const c of ranked) {
      if (picked.length >= (pass === STRONG ? cap : minCount)) break;
      if (c.score < pass || picked.includes(c)) continue;
      if (c.time < 8 || c.time > duration - 2) continue;
      if (loud.available && c.rise < -1.5) continue; // the music gets quieter here: not a release
      if (picked.some((p) => Math.abs(p.time - c.time) < MIN_GAP)) continue;
      picked.push(c);
    }
  }
  picked.sort((a, b) => a.time - b.time);

  const ibi = medianBeatInterval(beats);
  const buildLen = clamp(8 * ibi, 3.5, 7);
  const drops: Drop[] = [];
  let prevEnd = 0;
  for (const p of picked) {
    const buildStart = Math.max(prevEnd + 2, p.time - buildLen);
    if (p.time - buildStart < 2.5) continue;
    drops.push({ time: p.time, buildStart, label: p.label, strength: clamp(p.score / 1.4, 0.3, 1) });
    prevEnd = p.time;
  }
  return drops;
}

/** A 0–1 "how built-up is the music" curve for drawing: loudness blended with SONORA's tension. */
export function makeRidge(r: AnalysisResult): (t: number) => number {
  const loud = makeLoudness(r);
  const sorted = [...loud.vals].sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.05)] ?? -30;
  const hi = sorted[Math.floor(sorted.length * 0.97)] ?? -8;
  const times = r.timeline?.times ?? [];
  const tens = r.timeline?.curves.tension ?? [];
  const tMin = Math.min(...tens);
  const tMax = Math.max(...tens);
  const tensionAt = (t: number) => {
    const n = times.length;
    if (!n || tMax - tMin < 1e-6) return 0.5;
    if (t <= times[0]) return (tens[0] - tMin) / (tMax - tMin);
    if (t >= times[n - 1]) return (tens[n - 1] - tMin) / (tMax - tMin);
    let i = 1;
    while (times[i] < t) i++;
    const k = (t - times[i - 1]) / (times[i] - times[i - 1] || 1);
    return (tens[i - 1] + (tens[i] - tens[i - 1]) * k - tMin) / (tMax - tMin);
  };
  return (t: number) => {
    let l = 0.5;
    if (loud.available) {
      const i = clamp(Math.round((t - loud.offset) / loud.hop), 0, loud.vals.length - 1);
      l = clamp((loud.vals[i] - lo) / (hi - lo || 1), 0, 1);
    }
    return 0.65 * l + 0.35 * tensionAt(t);
  };
}

// Valence → hue: cold blues for dark material, magenta through the middle, gold for euphoric.
const HUE_STOPS: [number, number][] = [
  [0, 222],
  [30, 258],
  [50, 292],
  [70, 330],
  [85, 360],
  [100, 400],
];
export function valenceHue(v: number): number {
  for (let i = 1; i < HUE_STOPS.length; i++) {
    const [v1, h1] = HUE_STOPS[i];
    const [v0, h0] = HUE_STOPS[i - 1];
    if (v <= v1) return (h0 + ((v - v0) / (v1 - v0)) * (h1 - h0)) % 360;
  }
  return 40;
}
