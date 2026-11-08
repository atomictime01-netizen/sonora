import type { AnalysisResult, VisualMeta } from "../types";
import { findDrops, makeRidge, medianBeatInterval, valenceHue, type Drop } from "../drops";
import { newBody, press as physPress, release as physRelease, step as physStep, vehicleConsts, type Near, type PhysicsParams } from "./physics";

/*
  Turns one SONORA analysis into a Resonance Run level: platformer terrain shaped by the music.

  The world's x axis is song time (seconds) and y is measured in jump heights (1 = the apex of
  a plain jump). The generator first plans *when the player should act* — on the strongest
  accents of each two-bar phrase, more often when the music is busy and loud — and then builds
  each construct around that plan with the same jump physics the engine uses, so every level is
  clearable by playing in time with the song.

    accents (loudness rises, bar position) → which beats / off-beats become actions
    intensity (energy, loudness+tension ridge, onset rate, section rank, peaks) → density,
        construct choice, terrain height (climaxes climb, quiet passages settle)
    percussive ratio / spectral centroid → punchy constructs (spikes, stairs) vs. airy ones
        (floating platforms, glides)
    tempo → jump time, spacing and scroll speed
    sections, vocals → echo breaks;  events + loudness → drops;  key changes → key portals
*/

export type Mode = "run" | "echo";
export type Difficulty = "easy" | "normal" | "hard";
export type MoodGroup = AnalysisResult["moods"][number]["group"];

export const NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLATS: Record<string, number> = { Db: 1, Eb: 3, Gb: 6, Ab: 8, Bb: 10, Cb: 11, Fb: 4 };

/** Player box (seconds × jump units), spike size, and other physical constants. */
export const PW = 0.06;
export const PH = 0.3;
export const SPIKE_H = 0.45;
export const SPIKE_W = 0.075;

export interface Segment {
  start: number;
  end: number;
  mode: Mode;
  name: string;
  energy: number;
  lanes: number[];
}

export interface Block {
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  kind: "ground" | "step" | "float" | "ceiling";
}

export interface Spike {
  x: number;
  w: number;
  y: number;
  dir: 1 | -1; // 1 = stands on a surface, -1 = hangs from a ceiling
  hit: boolean;
}

export interface Star {
  x: number;
  y: number;
  pc: number;
  got: boolean;
}

export interface Action {
  t: number;
  kind: "tap" | "hold";
  release: number;
  judged: boolean;
}

export interface HoldMark {
  x0: number;
  x1: number;
  y: number;
}

export interface Construct {
  x0: number;
  x1: number;
  name: string;
  intensity: number;
}

export interface EchoNote {
  at: number;
  pad: number;
  call: boolean;
  unit: number;
  done: boolean;
  ok: boolean;
}

export interface EchoUnit {
  start: number;
  mid: number;
  end: number;
  beats: number[];
}

export interface LevelDrop extends Drop {
  passed: boolean;
}

export interface KeyShift {
  at: number;
  tonic: number;
}

export type Vehicle = "cube" | "robot" | "ship" | "ufo" | "wave" | "ball" | "spider";

/** A corridor with sampled floor and ceiling heights (dx seconds apart). Hazard walls kill on touch. */
export interface Tunnel {
  x0: number;
  x1: number;
  dx: number;
  floor: Float32Array;
  ceil: Float32Array;
  hazard: boolean;
}

export interface Portal {
  x: number;
  kind: Vehicle | "gravity";
  gdir: 1 | -1;
  speed: number;
}

export interface VehicleSpan {
  x0: number;
  x1: number;
  mode: Vehicle;
  /** Floor of the corridor (or ground height at entry) and its height, for the camera. */
  base: number;
  band: number;
  speed: number;
  echo: boolean;
  why: string;
}

export interface Input {
  t: number;
  down: boolean;
}

export interface Level {
  id: string;
  title: string;
  duration: number;
  bpm: number;
  ibi: number;
  J: number;
  g: number;
  v0: number;
  maxHover: number;
  waveV: number;
  beats: number[];
  segments: Segment[];
  blocks: Block[];
  spikes: Spike[];
  tunnels: Tunnel[];
  portals: Portal[];
  spans: VehicleSpan[];
  stars: Star[];
  actions: Action[];
  /** The reference input stream the level was built around (for checks and autoplay). */
  inputs: Input[];
  holds: HoldMark[];
  constructs: Construct[];
  echo: EchoNote[];
  units: EchoUnit[];
  drops: LevelDrop[];
  keyShifts: KeyShift[];
  /** Reference path through flying/gravity sections (NaN in plain terrain), REF_FPS samples per second. */
  refY: Float32Array;
  refG: Int8Array;
  tonic: number;
  minor: boolean;
  keyName: string;
  scale: number[];
  scores: { energy: number; danceability: number; valence: number };
  peaks: number[];
  ridge: (t: number) => number;
  hueAt: (t: number) => number;
  energyAt: (t: number) => number;
  intensityAt: (t: number) => number;
  fxAt: (t: number) => number;
  groupAt: (t: number) => MoodGroup;
  chromaAt: (t: number, out: Float32Array) => boolean;
  segmentAt: (t: number) => Segment;
  spanAt: (t: number) => VehicleSpan;
}

export const REF_FPS = 60;

export interface Chroma {
  data: Uint8Array;
  meta: VisualMeta;
}

// ---------------------------------------------------------------------------------------------

export function rngFrom(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

export function parseKey(key: string | null | undefined): { tonic: number; minor: boolean } | null {
  if (!key) return null;
  const m = /^([A-G](?:#|b)?)\s*(major|minor)?/i.exec(key.trim());
  if (!m) return null;
  const n = m[1];
  const tonic = NOTE.indexOf(n) >= 0 ? NOTE.indexOf(n) : FLATS[n];
  if (tonic == null) return null;
  return { tonic, minor: (m[2] ?? "major").toLowerCase() === "minor" };
}

/** Key compatibility for chaining songs (circle of fifths): perfect, compatible or clash. */
export function keyMatch(a: { tonic: number; minor: boolean }, b: { tonic: number; minor: boolean }) {
  const pos = (k: { tonic: number; minor: boolean }) => (((k.minor ? k.tonic + 3 : k.tonic) % 12) * 7) % 12;
  const d = Math.min((pos(a) - pos(b) + 12) % 12, (pos(b) - pos(a) + 12) % 12);
  if (d === 0 && a.minor === b.minor) return { label: "Same key", tier: "perfect" as const, mult: 1.25 };
  if (d === 0) return { label: "Relative keys", tier: "compatible" as const, mult: 1.15 };
  if (d === 1 && a.minor === b.minor) return { label: "Neighbouring keys", tier: "compatible" as const, mult: 1.15 };
  return { label: "Key clash", tier: "clash" as const, mult: 1 };
}

export function interp(times: number[], ys: number[], t: number, fallback: number) {
  const n = times.length;
  if (!n || ys.length !== n) return fallback;
  if (t <= times[0]) return ys[0];
  if (t >= times[n - 1]) return ys[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  return ys[lo] + ((ys[hi] - ys[lo]) * (t - times[lo])) / (times[hi] - times[lo] || 1);
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
};

/** Analysis-derived curves shared by both games. */
export function songCurves(r: AnalysisResult, chroma: Chroma | null) {
  const duration = r.track.duration;
  const tl = r.timeline;
  const times = tl?.times ?? [];
  const energyAt = (t: number) => interp(times, tl?.curves.energy ?? [], t, r.scores?.energy?.value ?? 50);
  const valenceAt = (t: number) => interp(times, tl?.curves.valence ?? [], t, r.scores?.valence?.value ?? 50);
  const windows = tl?.windows ?? [];
  const wTimes = windows.map((w) => w.time);
  const onsets = windows.map((w) => w.features.onset_rate ?? 0);
  const maxOnset = Math.max(1, ...onsets);
  const onsetAt = (t: number) => interp(wTimes, onsets, t, 2) / maxOnset;
  const percs = windows.map((w) => w.features.percussive_ratio ?? 0.15);
  const maxPerc = Math.max(0.05, ...percs);
  const percAt = (t: number) => interp(wTimes, percs, t, 0.15) / maxPerc;
  const cents = windows.map((w) => w.features.centroid_hz ?? 1800);
  const brightAt = (t: number) => clamp((interp(wTimes, cents, t, 1800) - 900) / 2200, 0, 1);
  const ridge = makeRidge(r);
  const secs = r.sections ?? [];
  const secE = secs.map((s) => s.energy ?? 50);
  const rankOf = (e: number) => (secE.length ? secE.filter((x) => x <= e).length / secE.length : 0.5);
  const sectionAt = (t: number) => secs.find((s) => t >= s.start && t < s.end);
  const peaks = (r.events ?? []).filter((e) => e.type === "emotional_peak" || e.type === "energy_surge").map((e) => e.time);
  const drops = findDrops(r);
  const peakBoost = (t: number) => {
    let b = 0;
    for (const p of peaks) if (t >= p - 3 && t <= p + 5) b = Math.max(b, 0.2);
    for (const d of drops) if (t >= d.time && t <= d.time + 6) b = Math.max(b, 0.25 * d.strength + 0.1);
    const s = sectionAt(t);
    if (s?.label === "Chorus" || s?.label === "Drop") b = Math.max(b, 0.15);
    return b;
  };
  const intensityAt = (t: number) => {
    const s = sectionAt(t);
    const rank = s ? rankOf(s.energy ?? 50) : 0.5;
    return clamp(0.32 * (energyAt(t) / 100) + 0.28 * ridge(t) + 0.2 * onsetAt(t) + 0.2 * rank + peakBoost(t) - 0.08, 0, 1);
  };
  const fxAt = (t: number) => clamp(0.15 + 0.85 * ((energyAt(t) - 25) / 55) * 0.6 + 0.4 * ridge(t) * 0.6 + peakBoost(t) * 1.6, 0, 1);
  const groupOf = new Map(r.moods.map((m) => [m.id, m.group] as const));
  const groupAt = (t: number): MoodGroup => {
    let best = windows[0];
    for (const w of windows) if (Math.abs(w.time - t) < Math.abs((best?.time ?? 0) - t)) best = w;
    const id = best?.moods[0]?.id;
    return (id && groupOf.get(id)) || r.moods[0]?.group || "Atmospheric";
  };
  const fps = chroma?.meta.fps ?? 0;
  const frames = chroma ? Math.min(chroma.meta.frames, Math.floor(chroma.data.length / 12)) : 0;
  const chromaAt = (t: number, out: Float32Array) => {
    if (!chroma || !frames) return false;
    const f0 = clamp(Math.floor(t * fps) - 1, 0, frames - 1);
    const f1 = clamp(f0 + 2, 0, frames - 1);
    out.fill(0);
    for (let f = f0; f <= f1; f++) for (let k = 0; k < 12; k++) out[k] += chroma.data[f * 12 + k] / 255;
    for (let k = 0; k < 12; k++) out[k] /= f1 - f0 + 1;
    return true;
  };
  const fp = r.fingerprint ?? {};
  const key = parseKey(fp.key as string | undefined) ?? { tonic: 0, minor: false };
  const scale = (key.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]).map((d) => (d + key.tonic) % 12);
  const lanesFor = (a: number, b: number) => {
    const sum = new Float32Array(12);
    if (chroma && frames) {
      const f0 = clamp(Math.floor(a * fps), 0, frames - 1);
      const f1 = clamp(Math.floor(b * fps), f0, frames - 1);
      for (let f = f0; f <= f1; f++) for (let k = 0; k < 12; k++) sum[k] += chroma.data[f * 12 + k];
    } else {
      for (const [i, pc] of scale.entries()) sum[pc] = [5, 1, 3, 2, 4, 1, 1][i];
    }
    const top = [...Array(12).keys()].sort((x, y) => sum[y] - sum[x]).slice(0, 4);
    return top.sort((x, y) => ((x - key.tonic + 12) % 12) - ((y - key.tonic + 12) % 12));
  };
  // Loudness accent of each beat (rise into the beat) — used to pick which beats carry actions.
  const lc = r.loudness_curve;
  const lv = (lc?.values ?? []).map((v) => (Number.isFinite(v) ? Math.max(-60, v) : -60));
  const hop = lc?.hop_s || 0.1;
  const lOff = (lc?.window_s ?? 3) / 2;
  const loudAt = (t: number) => (lv.length ? lv[clamp(Math.round((t - lOff) / hop), 0, lv.length - 1)] : -20);
  const accentAt = (t: number) => loudAt(t + 0.15) - loudAt(t - 0.35);
  return {
    duration,
    energyAt,
    valenceAt,
    onsetAt,
    percAt,
    brightAt,
    ridge,
    intensityAt,
    fxAt,
    groupAt,
    chromaAt,
    key,
    scale,
    lanesFor,
    accentAt,
    peaks,
    drops,
  };
}

// ---------------------------------------------------------------------------------------------

export function buildLevel(r: AnalysisResult, chroma: Chroma | null, difficulty: Difficulty): Level {
  const rng = rngFrom(`${r.id}:${difficulty}`);
  const C = songCurves(r, chroma);
  const duration = C.duration;
  const beats = (r.beats ?? []).filter((b) => b > 0 && b < duration);
  const ibi = medianBeatInterval(beats);
  // Jump physics: air time follows the tempo (a jump fits inside a beat), height is 1 unit.
  const J = clamp(ibi * 0.85, 0.34, 0.5);
  const g = 8 / (J * J);
  const v0 = 4 / J;
  const maxHover = 2.2 * ibi;
  // Wave speed: roughly a 45° line on screen at the default scroll speed.
  const waveV = clamp(1.5 / ibi, 2.2, 4.5);
  const dens = difficulty === "easy" ? 0.6 : difficulty === "hard" ? 1.15 : 0.85;
  const fp = r.fingerprint ?? {};
  const sync = Number(fp.syncopation) || 0.3;
  const tmp = new Float32Array(12);
  const dominantPc = (t: number) => {
    if (!C.chromaAt(t, tmp)) return C.scale[Math.floor(rng() * C.scale.length)];
    let best = 0;
    for (let k = 1; k < 12; k++) if (tmp[k] > tmp[best]) best = k;
    return best;
  };

  // --- drops ----------------------------------------------------------------------------------
  const drops: LevelDrop[] = C.drops.map((d) => ({ ...d, passed: false }));
  const dropZone = (a: number, b: number) => drops.find((d) => b >= d.time - 0.5 && a <= d.time + 0.5);

  // --- sections → run / echo segments -------------------------------------------------------------
  type Raw = { start: number; end: number; name: string; label: string | null; energy: number; vocal: number | null };
  let raw: Raw[] = (r.sections ?? []).map((s) => ({
    start: s.start,
    end: s.end,
    name: s.label ?? s.name,
    label: s.label,
    energy: s.energy ?? C.energyAt((s.start + s.end) / 2),
    vocal: s.vocal_presence,
  }));
  if (raw.length < 2) {
    const chunk = Math.max(12, 32 * ibi);
    raw = [];
    for (let s = 0; s < duration - 4; s += chunk) {
      const e = Math.min(duration, s + chunk);
      raw.push({ start: s, end: e, name: `Part ${raw.length + 1}`, label: null, energy: C.energyAt((s + e) / 2), vocal: null });
    }
  }
  const merged: Raw[] = [];
  for (const s of raw) {
    const prev = merged[merged.length - 1];
    if (prev && s.end - s.start < 6) prev.end = s.end;
    else merged.push({ ...s });
  }
  if (merged.length > 1 && merged[0].end - merged[0].start < 8) {
    merged[1].start = 0;
    merged.shift();
  }
  if (merged.length) {
    merged[0].start = 0;
    merged[merged.length - 1].end = duration;
  }
  const vocals = merged.map((s) => s.vocal).filter((v): v is number => v != null);
  const vocalCut = Math.min(0.35, median(vocals) * 0.6);
  const modes: Mode[] = merged.map((s, i) => {
    if (i === 0 || s.end - s.start < 12) return "run";
    const breakLike = s.label === "Bridge" || s.label === "Breakdown" || s.label === "Outro";
    return (s.vocal != null ? s.vocal < vocalCut : breakLike) && s.energy < 70 ? "echo" : "run";
  });
  // At most a third of the song is echo; the rest is the run.
  let echoTime = 0;
  merged.forEach((s, i) => {
    if (modes[i] !== "echo") return;
    if (echoTime + (s.end - s.start) > duration / 3) modes[i] = "run";
    else echoTime += s.end - s.start;
  });

  const segments: Segment[] = [];
  const echo: EchoNote[] = [];
  const units: EchoUnit[] = [];
  const callBeats = difficulty === "hard" ? 8 : 4;
  const maxUnits = difficulty === "easy" ? 3 : 4;
  for (const [si, s] of merged.entries()) {
    const seg: Segment = { start: s.start, end: s.end, mode: modes[si], name: s.name, energy: s.energy, lanes: C.lanesFor(s.start, s.end) };
    if (seg.mode !== "echo") {
      segments.push(seg);
      continue;
    }
    const laneOf = (pc: number) => {
      const exact = seg.lanes.indexOf(pc);
      if (exact >= 0) return exact;
      let best = 0;
      let bd = 99;
      seg.lanes.forEach((l, i) => {
        const d = Math.min((l - pc + 12) % 12, (pc - l + 12) % 12);
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      return best;
    };
    let i = beats.findIndex((b) => b >= seg.start + 1);
    let made = 0;
    let lastEnd = seg.start;
    while (i >= 0 && i + 2 * callBeats < beats.length && made < maxUnits) {
      const s0 = beats[i];
      const end = beats[i + 2 * callBeats];
      if (end > seg.end) break;
      if (dropZone(s0, end)) {
        i += callBeats;
        continue;
      }
      const e = C.energyAt(s0) / 100;
      const want = clamp(Math.round(2 + 3 * e + (difficulty === "hard" ? 1 : 0) - (difficulty === "easy" ? 1 : 0)), 2, callBeats === 8 ? 7 : 4);
      const chosen = new Set<number>([0]);
      while (chosen.size < want) chosen.add(1 + Math.floor(rng() * (callBeats - 1)));
      const unit = units.length;
      for (const j of [...chosen].sort((a, b) => a - b)) {
        const pad = laneOf(dominantPc(beats[i + j]));
        echo.push({ at: beats[i + j], pad, call: true, unit, done: false, ok: false });
        echo.push({ at: beats[i + j + callBeats], pad, call: false, unit, done: false, ok: false });
      }
      units.push({ start: s0, mid: beats[i + callBeats], end, beats: beats.slice(i, i + 2 * callBeats + 1) });
      made++;
      lastEnd = end;
      i += 2 * callBeats;
    }
    if (!made) segments.push({ ...seg, mode: "run" });
    else if (seg.end - lastEnd >= 6) {
      segments.push({ ...seg, end: lastEnd + 0.5 });
      segments.push({ ...seg, start: lastEnd + 0.5, mode: "run" });
    } else segments.push(seg);
  }
  const segmentAt = (t: number) => {
    for (const s of segments) if (t >= s.start && t < s.end) return s;
    return segments[segments.length - 1];
  };

  // --- terrain & vehicles ------------------------------------------------------------------------
  const blocks: Block[] = [];
  const spikes: Spike[] = [];
  const stars: Star[] = [];
  const actions: Action[] = [];
  const inputs: Input[] = [];
  const holds: HoldMark[] = [];
  const constructs: Construct[] = [];
  const tunnels: Tunnel[] = [];
  const portals: Portal[] = [];
  const spans: VehicleSpan[] = [];
  const refY = new Float32Array(Math.ceil((duration + 8) * REF_FPS)).fill(NaN);
  const refG = new Int8Array(refY.length).fill(1);
  const P: PhysicsParams = { g, v0, maxHover, waveV };
  const VC = vehicleConsts(P);
  let gx0 = -2;
  let gh = 0;
  let h = 0; // height the player stands on at the cursor
  let cursor = 0; // the player is grounded and free from here on
  const H_MAX = 2.6;
  const closeGround = (x1: number) => {
    if (x1 > gx0 + 1e-3) blocks.push({ x0: gx0, x1, top: gh, bottom: gh - 40, kind: "ground" });
    gx0 = x1;
  };
  const openGround = (x0: number, top: number) => {
    gx0 = x0;
    gh = top;
  };
  const press = (t: number, hold = 0.06, judged = true) => {
    if (judged) actions.push({ t, kind: "tap", release: t, judged: false });
    inputs.push({ t, down: true }, { t: t + hold, down: false });
  };
  const spike = (x: number, w: number, y: number, dir: 1 | -1 = 1) => spikes.push({ x, w, y, dir, hit: false });
  const landAt = (p: number, dh: number, hover = 0) => p + J / 2 + hover + (J / 2) * Math.sqrt(Math.max(0, 1 - dh));
  const star = (x: number, y: number) => stars.push({ x, y, pc: dominantPc(x), got: false });

  // Song-relative accent levels for beats.
  const beatAcc = beats.map((b) => C.accentAt(b)).sort((a, b) => a - b);
  const accQ = (q: number) => beatAcc[Math.floor(q * (beatAcc.length - 1))] ?? 0;
  const accNorm = (t: number) => clamp((C.accentAt(t) - accQ(0.2)) / (accQ(0.9) - accQ(0.2) || 1), 0, 1);
  // Melodic height 0–1: where the loudest pitch class sits in the scale.
  const degreeAt = (t: number) => {
    const pc = dominantPc(t);
    const i = C.scale.indexOf(pc);
    return i >= 0 ? i / 6 : 0.5;
  };
  const beatsIn = (a: number, b: number) => beats.filter((x) => x >= a && x < b);
  const gridIn = (a: number, b: number, sub: number) => {
    const out: { t: number; level: number }[] = [];
    for (let i = 0; i < beats.length - 1; i++) {
      for (let k = 0; k < sub; k++) {
        const t = beats[i] + ((beats[i + 1] - beats[i]) * k) / sub;
        if (t >= a && t < b) out.push({ t, level: k === 0 ? 0 : sub === 4 && k !== 2 ? 2 : 1 });
      }
    }
    return out;
  };

  // Construct builders for cube terrain. Each takes press times on the music, builds geometry
  // around the jump the physics will produce for an on-time press, and moves the cursor to where
  // it lands.
  const B = {
    hop(p: number, n: number) {
      const c = p + J / 2;
      spike(c - (n * SPIKE_W) / 2, n * SPIKE_W, h);
      press(p);
      if (rng() < 0.3) star(c, h + 1.05);
      cursor = p + J + 0.02;
    },
    stepUp(p: number, dh: number) {
      const s = p + J / 2;
      closeGround(s);
      openGround(s, h + dh);
      press(p);
      cursor = landAt(p, dh) + 0.02;
      h += dh;
    },
    stepDown(p: number, dd: number, lip: boolean) {
      const e = p + 0.1 + PW / 2;
      closeGround(e);
      openGround(e, h - dd);
      if (lip) spike(e + 0.01, SPIKE_W, h - dd);
      press(p);
      cursor = landAt(p, -dd) + 0.02;
      h -= dd;
    },
    gap(p: number, dh: number) {
      const c = p + J / 2;
      let e1: number;
      let e2: number;
      if (dh > 0.05) {
        e1 = p + 0.3 * J;
        e2 = c + 0.04;
      } else if (dh < -0.05) {
        e1 = c - 0.25 * J;
        e2 = c + 0.45 * J;
      } else {
        e1 = c - 0.25 * J;
        e2 = c + 0.25 * J;
      }
      closeGround(e1);
      openGround(e2, h + dh);
      press(p);
      cursor = landAt(p, dh) + 0.02;
      h += dh;
    },
    glide(p: number, r: number) {
      if (r - p < J / 2 + 0.2) return B.hop(p, 1);
      const a = p + J / 2 - 0.05;
      const b = r - 0.05;
      spike(a, b - a, h);
      holds.push({ x0: p + J / 2, x1: r, y: h + 1.15 });
      actions.push({ t: p, kind: "hold", release: r, judged: false });
      inputs.push({ t: p, down: true }, { t: r, down: false });
      cursor = r + J / 2 + 0.02;
    },
    float(ps: number[]) {
      closeGround(ps[0] + 0.1 + PW / 2);
      let hk = h;
      for (let k = 0; k < ps.length; k++) {
        const p = ps[k];
        const toward = hTarget(p) - hk;
        const choices = [-0.5, -0.3, 0, 0.3, 0.5].filter((d) => hk + d >= 0.2 && hk + d <= H_MAX);
        const d = choices.sort((x, y) => Math.abs(x - toward * 0.6) - Math.abs(y - toward * 0.6) + (rng() - 0.5) * 0.5)[0] ?? 0;
        const land = landAt(p, d);
        const s = d > 0.05 ? p + J / 2 : Math.max(p + 0.15, land - 0.2);
        hk += d;
        press(p);
        if (k < ps.length - 1) {
          blocks.push({ x0: s, x1: ps[k + 1] + 0.1 + PW / 2, top: hk, bottom: hk - 0.3, kind: "float" });
          if (rng() < 0.25) star(p + J / 2, hk - d + 1.05);
        } else openGround(s, hk);
        cursor = land + 0.02;
      }
      h = hk;
    },
    corridor(x0: number, x1: number) {
      blocks.push({ x0, x1, top: h + 4, bottom: h + 0.95, kind: "ceiling" });
      const n = Math.max(1, Math.floor((x1 - x0) / (SPIKE_W * 1.2)));
      for (let k = 0; k < n; k++) spike(x0 + k * ((x1 - x0) / n), (x1 - x0) / n, h + 0.95, -1);
    },
    /** Gravity flips up onto a ceiling; hop the hanging spikes on the beat, then flip back down. */
    flipRun(xs: number, xe: number, I: number) {
      const Hc = 2.4;
      const tUp = Math.sqrt((2 * (Hc - PH)) / g);
      blocks.push({ x0: xs - 0.25, x1: xe + tUp + 0.3, top: h + Hc + 6, bottom: h + Hc, kind: "ceiling" });
      portals.push({ x: xs, kind: "gravity", gdir: -1, speed: 0 });
      let last = -9;
      const every = I > 0.55 ? 1 : 2;
      beatsIn(xs + tUp + 0.15, xe - J - 0.05).forEach((p, k) => {
        if (k % every !== 0 || p - last < J * 1.15) return;
        spike(p + J / 2 - SPIKE_W / 2, SPIKE_W * (I > 0.65 && rng() < 0.4 ? 2 : 1), h + Hc, -1);
        press(p);
        last = p;
      });
      portals.push({ x: xe, kind: "gravity", gdir: 1, speed: 0 });
      cursor = xe + tUp + 0.15;
      constructs.push({ x0: xs, x1: cursor, name: "gravity-flip", intensity: I });
    },
  };

  // Height the terrain drifts toward: climaxes climb, quiet passages settle.
  const hTarget = (t: number) => clamp(2.6 * (C.intensityAt(t) - 0.25), 0, 2.2);

  // Bar phase: the beat offset (0–3) whose beats carry the most loudness accent.
  const acc = beats.map((b) => C.accentAt(b));
  let phase = 0;
  let bestSum = -Infinity;
  for (let ph = 0; ph < 4; ph++) {
    let s = 0;
    for (let i = ph; i < beats.length; i += 4) s += acc[i];
    if (s > bestSum) {
      bestSum = s;
      phase = ph;
    }
  }

  const recent: string[] = [];
  const pick = (opts: [string, number][]) => {
    const w = opts.map(([n, wt]) => [n, wt * (recent[recent.length - 1] === n ? 0.15 : recent.includes(n) ? 0.55 : 1)] as [string, number]);
    const total = w.reduce((s, [, x]) => s + Math.max(0, x), 0);
    let u = rng() * total;
    for (const [n, x] of w) {
      u -= Math.max(0, x);
      if (u <= 0) return n;
    }
    return w[0][0];
  };
  const note = (name: string, x0: number, I: number) => {
    constructs.push({ x0, x1: cursor, name, intensity: I });
    recent.push(name);
    if (recent.length > 3) recent.shift();
  };

  /** Picks the moves of one 8-beat phrase from its accents and intensity. */
  const phraseMoves = (i0: number, I: number) => {
    const pb = beats.slice(i0, i0 + 8);
    const n = clamp(Math.round((1.8 + 6.5 * I) * dens), 1, difficulty === "hard" ? 8 : 7);
    const cands: { t: number; a: number }[] = pb.map((b, k) => ({ t: b, a: acc[i0 + k] + (k % 4 === 0 ? 2 : k % 2 === 0 ? 0.8 : 0) }));
    if (I > 0.55 && difficulty !== "easy" && sync > 0.3) {
      for (let k = 0; k < pb.length - 1; k++) {
        const t = (pb[k] + pb[k + 1]) / 2;
        cands.push({ t, a: C.accentAt(t) - 1.5 + 2 * sync });
      }
    }
    cands.sort((a, b) => b.a - a.a);
    const chosen: number[] = [];
    if (I >= 0.3 && rng() < 0.35 + 0.6 * I) {
      const anchor = cands[0].t;
      let k0 = 0;
      pb.forEach((b, k) => {
        if (Math.abs(b - anchor) < Math.abs(pb[k0] - anchor)) k0 = k;
      });
      const runLen = clamp(2 + Math.floor(I * 4 * dens), 2, 5);
      k0 = Math.min(k0, Math.max(0, pb.length - runLen));
      for (let k = k0; k < k0 + runLen && chosen.length < n; k++) chosen.push(pb[k]);
    }
    for (const c of cands) {
      if (chosen.length >= n) break;
      if (chosen.some((x) => Math.abs(x - c.t) < Math.min(ibi * 0.98, J * 1.25))) continue;
      chosen.push(c.t);
    }
    return chosen.sort((a, b) => a - b);
  };

  /** Cube terrain, phrase by phrase, inside [x0, x1). One gravity-flip run per long span. */
  const buildCube = (x0: number, x1: number) => {
    const firstPhrase = beats.findIndex((b, i) => b >= x0 + 0.3 && (i - phase) % 8 === 0);
    const keyAt = (r.events ?? []).find((e) => e.type === "key_change" && e.time > x0 + 3 && e.time < x1 - 6)?.time;
    let flipDone = x1 - x0 < 14 || difficulty === "easy";
    for (let i0 = Math.max(0, firstPhrase); firstPhrase >= 0 && i0 < beats.length; i0 += 8) {
      const pb = beats.slice(i0, i0 + 8);
      if (pb.length < 4) break;
      const p0 = pb[0];
      const p1 = beats[i0 + 8] ?? duration;
      if (p0 < 3.5 || p0 < cursor - 0.01) continue;
      if (p1 > x1 - 0.3) break;
      const I = C.intensityAt((p0 + p1) / 2);
      // Gravity flips at the span's key change, or at its most tense phrase.
      if (!flipDone && (keyAt != null ? p0 >= keyAt - 0.5 : C.ridge(p0) > 0.6 || p1 > (x0 + x1) / 2)) {
        flipDone = true;
        B.flipRun(p0, p1, I);
        continue;
      }
      const perc = C.percAt(p0);
      const bright = C.brightAt(p0);
      const chosen = phraseMoves(i0, I);
      const clusters: number[][] = [];
      for (const t of chosen) {
        const last = clusters[clusters.length - 1];
        if (last && t - last[last.length - 1] <= ibi * 1.1 + 0.02) last.push(t);
        else clusters.push([t]);
      }
      for (let ci = 0; ci < clusters.length; ci++) {
        let ps = clusters[ci].filter((p) => p >= cursor + 0.05);
        if (!ps.length) continue;
        const nextStart = clusters[ci + 1]?.[0] ?? p1;
        const cx0 = cursor;
        const ht = hTarget(ps[0]);
        const wantUp = h < ht - 0.3;
        const wantDown = h > ht + 0.3;
        if (ps[0] - cursor > 2.2 * ibi && I < 0.5 && difficulty !== "easy" && rng() < 0.35) {
          B.corridor(cursor + 0.15, ps[0] - 0.08);
          constructs.push({ x0: cursor + 0.15, x1: ps[0] - 0.08, name: "low-ceiling", intensity: I });
        }
        if (ps.length === 1) {
          const p = ps[0];
          const room = nextStart - p;
          const name = pick([
            ["hop", 1.2 + perc],
            ["wide-hop", difficulty !== "easy" ? 0.5 + I : 0],
            ["gap", 0.8],
            ["step-up", wantUp ? 1.6 : h < H_MAX - 0.6 ? 0.4 : 0],
            ["step-down", wantDown ? 1.6 : h > 0.5 ? 0.4 : 0],
            ["glide", difficulty !== "easy" && room >= ibi * 1.9 ? 0.25 + 0.6 * bright : 0],
          ]);
          if (name === "hop") B.hop(p, 1);
          else if (name === "wide-hop") B.hop(p, 2);
          else if (name === "gap") B.gap(p, wantUp ? 0.4 : wantDown ? -0.5 : 0);
          else if (name === "step-up") B.stepUp(p, 0.4 + 0.2 * rng());
          else if (name === "step-down") B.stepDown(p, Math.min(h, 0.5 + 0.3 * rng()), rng() < 0.6);
          else {
            const rr = beats.find((b) => b >= p + ibi * (room >= ibi * 2.9 ? 2 : 1) - 0.02) ?? p + ibi;
            B.glide(p, Math.min(rr, nextStart - J, p + J / 2 + maxHover * 0.85));
          }
          note(name, cx0, I);
        } else {
          const name = pick([
            ["stairs-up", wantUp ? 1.6 : h < H_MAX - 1 ? 0.5 : 0],
            ["stairs-down", wantDown ? 1.6 : h > 1 ? 0.5 : 0],
            ["platforms", 0.7 + 1.2 * bright + 0.5 * I],
            ["hop-chain", 0.6 + 1.2 * perc],
            ["pillar", ps.length === 2 ? 0.9 : 0.3],
          ]);
          if (name === "stairs-up") {
            for (const p of ps) {
              if (h >= H_MAX - 0.3 || p < cursor + 0.03) break;
              B.stepUp(p, 0.35 + 0.15 * rng());
            }
          } else if (name === "stairs-down") {
            for (const p of ps) {
              if (h < 0.4 || p < cursor + 0.03) break;
              B.stepDown(p, Math.min(h, 0.4 + 0.2 * rng()), rng() < 0.7);
            }
          } else if (name === "platforms") {
            ps = ps.filter((p, k) => k === 0 || p - ps[k - 1] >= J * 1.15);
            B.float(ps);
          } else if (name === "pillar") {
            B.stepUp(ps[0], 0.5 + 0.2 * rng());
            if (ps[1] >= cursor + 0.03) B.stepDown(ps[1], Math.min(h, 0.5 + 0.2 * rng()), true);
            for (const p of ps.slice(2)) if (p >= cursor + 0.03) B.hop(p, 1);
          } else {
            for (const p of ps) if (p >= cursor + 0.03) B.hop(p, rng() < 0.25 * I ? 2 : 1);
          }
          note(name, cx0, I);
        }
      }
    }
  };

  /** Robot: variable-height jumps. Louder accents get longer holds, higher jumps and taller obstacles. */
  const buildRobot = (x0: number, x1: number) => {
    const vr = VC.robotV;
    const traj = (tau: number, hd: number) => (tau <= hd ? vr * tau : vr * hd + vr * (tau - hd) - (g / 2) * (tau - hd) ** 2);
    const landTau = (hd: number, d: number) => hd + (vr + Math.sqrt(vr * vr + 2 * g * (vr * hd - d))) / g;
    const minOver = (a: number, b: number, hd: number) => {
      let m = Infinity;
      for (let x = a; x <= b; x += 0.01) m = Math.min(m, traj(x, hd));
      return m;
    };
    const firstPhrase = beats.findIndex((b, i) => b >= x0 + 0.4 && (i - phase) % 8 === 0);
    for (let i0 = Math.max(0, firstPhrase); firstPhrase >= 0 && i0 < beats.length; i0 += 8) {
      const p0 = beats[i0];
      const p1 = beats[i0 + 8] ?? duration;
      if (p1 > x1 - 0.4) break;
      const I = C.intensityAt((p0 + p1) / 2);
      let lastP = -9;
      for (const p of phraseMoves(i0, I)) {
        if (p < cursor + 0.05 || p - lastP < ibi * 0.95) continue;
        const a = accNorm(p);
        const hd = Math.round(VC.robotBoost * clamp(0.15 + a, 0, 1) * 50) / 50;
        const ta = hd + vr / g;
        const ht = hTarget(p);
        const cx0 = cursor;
        if (h < ht - 0.3 && h < H_MAX - 0.5) {
          const dh = clamp(minOver(ta - 0.07, ta + 0.07, hd) - 0.08, 0.3, 1.5);
          closeGround(p + ta);
          openGround(p + ta, h + dh);
          cursor = p + landTau(hd, dh) + 0.02;
          h += dh;
          constructs.push({ x0: cx0, x1: cursor, name: "robot-step", intensity: I });
        } else if (h > ht + 0.4 && h > 0.5) {
          const dd = Math.min(h, 0.5 + 0.5 * a);
          const e = p + 0.1 + PW / 2;
          closeGround(e);
          openGround(e, h - dd);
          spike(e + 0.01, SPIKE_W, h - dd);
          cursor = p + landTau(hd, -dd) + 0.02;
          h -= dd;
          constructs.push({ x0: cx0, x1: cursor, name: "robot-drop", intensity: I });
        } else {
          const c = p + ta;
          const hb = minOver(ta - 0.1, ta + 0.1, hd) - SPIKE_H * 0.75 - 0.12;
          if (hb >= 0.3) {
            blocks.push({ x0: c - 0.045, x1: c + 0.045, top: h + hb, bottom: h - 40, kind: "step" });
            spike(c - 0.045, 0.09, h + hb);
          } else spike(c - SPIKE_W / 2, SPIKE_W, h);
          cursor = p + landTau(hd, 0) + 0.02;
          constructs.push({ x0: cx0, x1: cursor, name: hb >= 0.3 ? "robot-tower" : "robot-hop", intensity: I });
        }
        press(p, Math.max(0.03, hd));
        lastP = p;
      }
    }
  };

  // --- flying and gravity vehicles: plan inputs, fly them through the physics, build around the path ---
  const recordRef = (x: number, y: number, gd: 1 | -1) => {
    const i = Math.round(x * REF_FPS);
    if (i >= 0 && i < refY.length) {
      refY[i] = y;
      refG[i] = gd;
    }
  };
  /** Fly a body through [x0, x1] with these inputs (or a controller); y sampled at REF_FPS. */
  const fly = (
    mode: Vehicle,
    x0: number,
    x1: number,
    y0: number,
    world: Near,
    plan: Input[] | null,
    control?: (x: number, y: number, vy: number, holding: boolean) => boolean,
  ) => {
    const b = newBody(y0, mode);
    b.grounded = mode !== "ship" && mode !== "wave";
    const dt = 1 / 240;
    let holding = false;
    let lastToggle = -9;
    let pi = 0;
    const evs = plan ? [...plan].sort((a, c) => a.t - c.t) : [];
    const out: Input[] = [];
    const ys = new Float32Array(Math.ceil((x1 - x0) * REF_FPS) + 2);
    for (let x = x0; x < x1; x += dt) {
      while (pi < evs.length && evs[pi].t <= x) {
        const e = evs[pi++];
        holding = e.down;
        if (e.down) physPress(b, P, world, x);
        else physRelease(b, x);
      }
      if (control) {
        const want = control(x, b.y, b.vy, holding);
        if (want !== holding && x - lastToggle >= 0.05) {
          holding = want;
          lastToggle = x;
          out.push({ t: x, down: want });
        }
      }
      physStep(b, P, world, x, dt, holding, true);
      const i = Math.round((x - x0) * REF_FPS);
      if (i >= 0 && i < ys.length) ys[i] = b.y;
      recordRef(x, b.y, b.gdir);
    }
    if (holding && control) out.push({ t: x1 - 0.01, down: false });
    const at = (x: number) => ys[Math.max(0, Math.min(ys.length - 1, Math.round((x - x0) * REF_FPS)))];
    return { at, inputs: out, endY: b.y };
  };
  const minMax = (at: (x: number) => number, a: number, b: number) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let x = a; x <= b; x += 1 / REF_FPS) {
      const y = at(x);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    return { lo, hi };
  };
  const flatTunnel = (x0: number, x1: number, floor: number, ceil: number): Tunnel => {
    const n = Math.ceil((x1 - x0) * REF_FPS) + 2;
    return { x0, x1, dx: 1 / REF_FPS, floor: new Float32Array(n).fill(floor), ceil: new Float32Array(n).fill(ceil), hazard: false };
  };
  /** Spike beds wherever the reference path stays clear of a surface by a margin (forces you to follow it). */
  const keepOutBeds = (x0: number, x1: number, clear: (x: number) => boolean, y: number, dir: 1 | -1) => {
    let runStart = -1;
    for (let x = x0; x <= x1 + 1e-6; x += 1 / REF_FPS) {
      const ok = x < x1 && clear(x);
      if (ok && runStart < 0) runStart = x;
      if (!ok && runStart >= 0) {
        if (x - runStart >= 0.14) spike(runStart + 0.02, x - runStart - 0.04, y, dir);
        runStart = -1;
      }
    }
  };
  const contour = (x0: number, x1: number, lo: number, hi: number, y0: number) => {
    const pts = [{ x: x0, y: y0 }];
    for (const b of beatsIn(x0 + ibi, x1)) pts.push({ x: b, y: lo + (hi - lo) * clamp(0.55 * C.ridge(b) + 0.45 * degreeAt(b), 0, 1) });
    for (let i = 1; i < pts.length - 1; i++) pts[i].y = (pts[i - 1].y + pts[i].y * 2 + pts[i + 1].y) / 4;
    return (x: number) => {
      if (x <= pts[0].x) return pts[0].y;
      for (let i = 1; i < pts.length; i++) {
        if (x <= pts[i].x) {
          const k = (x - pts[i - 1].x) / (pts[i].x - pts[i - 1].x || 1);
          const s = k * k * (3 - 2 * k);
          return pts[i - 1].y + (pts[i].y - pts[i - 1].y) * s;
        }
      }
      return pts[pts.length - 1].y;
    };
  };
  const beatOrbs = (x0: number, x1: number, at: (x: number) => number, every: number) =>
    beatsIn(x0 + 0.3, x1 - 0.3).forEach((b, k) => {
      if (k % every === 0) star(b, at(b) + PH / 2);
    });
  const empty: Near = { blocks: [], spikes: [], tunnels: [] };
  const margin = (x: number, wide: number, tight: number) =>
    clamp(wide + (tight - wide) * C.intensityAt(x) + (difficulty === "easy" ? 0.2 : difficulty === "hard" ? -0.08 : 0), 0.32, 1.4);

  /** Ship: fly a tunnel that follows the song's energy and melody; it pinches on strong beats. */
  const buildShip = (x0: number, x1: number) => {
    const base = h;
    const c = contour(x0, x1, base + 0.5, base + 3.3, base + 0.2);
    const sv = VC.shipV;
    const ref = fly("ship", x0, x1, base, empty, null, (x, y, vy) => vy < clamp(5 * (c(x + 0.2) - y), -0.75 * sv, 0.75 * sv));
    inputs.push(...ref.inputs);
    const n = Math.ceil((x1 - x0) * REF_FPS) + 2;
    const floor = new Float32Array(n);
    const ceil = new Float32Array(n);
    const strong = beatsIn(x0 + 1, x1 - 0.5).filter((b) => accNorm(b) > 0.7 && C.intensityAt(b) > 0.4);
    for (let i = 0; i < n; i++) {
      const x = x0 + i / REF_FPS;
      const { lo, hi } = minMax(ref.at, Math.max(x0, x - 0.1), Math.min(x1, x + 0.1));
      let m = margin(x, 0.95, 0.55);
      for (const b of strong) if (Math.abs(x - b) < 0.05) m = Math.max(0.4, m * 0.6);
      floor[i] = lo - m;
      ceil[i] = hi + PH + m;
    }
    tunnels.push({ x0, x1, dx: 1 / REF_FPS, floor, ceil, hazard: true });
    beatOrbs(x0, x1, ref.at, 1);
    return floor[n - 2] - 0.02;
  };

  /** Wave: zig-zag; turns fall on accented 8ths (16ths in busy hard passages). */
  const buildWave = (x0: number, x1: number) => {
    const base = h;
    const lo = base + 0.3;
    const hi = base + 3.3;
    const grid = gridIn(x0 + 0.15, x1 - 0.3, difficulty === "hard" ? 4 : 2);
    const plan: Input[] = [{ t: x0 + 0.01, down: true }];
    actions.push({ t: x0 + 0.01, kind: "tap", release: x0, judged: false });
    let y = base;
    let dir = 1;
    let tPrev = x0 + 0.01;
    let lastTurn = x0;
    for (let k = 0; k < grid.length; k++) {
      const { t, level } = grid[k];
      if (level === 2 && C.intensityAt(t) < 0.6) continue;
      y += dir * waveV * (t - tPrev);
      tPrev = t;
      const nextT = grid[k + 1]?.t ?? t + ibi / 2;
      const yNext = y + dir * waveV * (nextT - t);
      const forced = (dir > 0 && yNext > hi) || (dir < 0 && yNext < lo);
      const want = accNorm(t) > (level === 0 ? 0.45 : 0.7) - 0.3 * C.intensityAt(t);
      if ((forced || want) && t - lastTurn >= 0.12) {
        dir = -dir;
        lastTurn = t;
        plan.push({ t, down: dir > 0 });
        if (dir > 0) actions.push({ t, kind: "tap", release: t, judged: false });
      }
    }
    if (dir > 0) plan.push({ t: x1 - 0.02, down: false });
    const ref = fly("wave", x0, x1, base, empty, plan);
    inputs.push(...plan);
    const n = Math.ceil((x1 - x0) * REF_FPS) + 2;
    const floor = new Float32Array(n);
    const ceil = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = x0 + i / REF_FPS;
      const mm = minMax(ref.at, Math.max(x0, x - 0.06), Math.min(x1, x + 0.06));
      const m = margin(x, 0.62, 0.38);
      floor[i] = mm.lo - m;
      ceil[i] = mm.hi + PH + m;
    }
    tunnels.push({ x0, x1, dx: 1 / REF_FPS, floor, ceil, hazard: true });
    beatOrbs(x0, x1, ref.at, 2);
    return floor[n - 2] - 0.02;
  };

  /** UFO: flap on the grid to follow the melody; gates on the beat, spikes below and above. */
  const buildUfo = (x0: number, x1: number) => {
    const base = h;
    const top = base + 4.2;
    const tn = flatTunnel(x0, x1, base, top);
    const world: Near = { blocks: [], spikes: [], tunnels: [tn] };
    const c = contour(x0, x1, base + 0.8, base + 3.0, base + 0.8);
    const grid = gridIn(x0 + 0.1, x1 - 0.4, difficulty === "easy" ? 1 : 2);
    // Decide flaps on the grid by predicting free fall to the next grid point.
    const plan: Input[] = [];
    const b = newBody(base, "ufo");
    const dt = 1 / 240;
    let gi = 0;
    for (let x = x0; x < x1; x += dt) {
      if (gi < grid.length && grid[gi].t <= x) {
        const T = (grid[gi + 1]?.t ?? x + ibi / 2) - grid[gi].t;
        const yp = b.y + b.vy * T - 0.5 * VC.ufoG * T * T;
        if (yp < c(x + T) - 0.1) {
          physPress(b, P, world, x);
          plan.push({ t: x, down: true }, { t: x + 0.05, down: false });
          actions.push({ t: x, kind: "tap", release: x, judged: false });
        }
        gi++;
      }
      physStep(b, P, world, x, dt, false, true);
    }
    const ref = fly("ufo", x0, x1, base, world, plan);
    inputs.push(...plan);
    tunnels.push(tn);
    const I0 = C.intensityAt((x0 + x1) / 2);
    const every = I0 > 0.6 ? 1 : 2;
    beatsIn(x0 + 0.8, x1 - 0.5).forEach((bt, k) => {
      if (k % every !== 0) return;
      const xg = bt + ibi * 0.5;
      const { lo, hi } = minMax(ref.at, xg - 0.13, xg + 0.13);
      const m = margin(xg, 0.65, 0.42);
      const lowTop = lo - m;
      const upBottom = hi + PH + m;
      if (lowTop - base > 0.2) blocks.push({ x0: xg - 0.06, x1: xg + 0.06, top: lowTop, bottom: base, kind: "step" });
      if (top - upBottom > 0.2) blocks.push({ x0: xg - 0.06, x1: xg + 0.06, top, bottom: upBottom, kind: "ceiling" });
    });
    const clearFloor = (x: number) => minMax(ref.at, x - 0.12, x + 0.12).lo - base >= SPIKE_H + 0.35;
    const clearCeil = (x: number) => top - (minMax(ref.at, x - 0.12, x + 0.12).hi + PH) >= SPIKE_H + 0.35;
    keepOutBeds(x0 + 0.5, x1 - 0.2, clearFloor, base, 1);
    if (I0 > 0.35) keepOutBeds(x0 + 0.5, x1 - 0.2, clearCeil, top, -1);
    beatOrbs(x0, x1, ref.at, 2);
    return base;
  };

  /** Ball / spider: flip gravity on accents between a floor and a ceiling lined with spikes. */
  const buildFlipper = (mode: "ball" | "spider", x0: number, x1: number) => {
    const base = h;
    const Hb = mode === "ball" ? 2.3 : 2.6;
    const top = base + Hb;
    const tn = flatTunnel(x0, x1, base, top);
    const world: Near = { blocks: [], spikes: [], tunnels: [tn] };
    const tf = mode === "ball" ? Math.sqrt((2 * (Hb - PH)) / VC.ballG) : 0;
    const I0 = C.intensityAt((x0 + x1) / 2);
    const sub = (mode === "spider" && I0 > 0.4) || (mode === "ball" && I0 > 0.55) ? 2 : 1;
    const grid = gridIn(x0 + 0.5, x1 - tf - 0.6, difficulty === "easy" ? 1 : sub);
    const minGap = Math.max(tf + 0.12, mode === "ball" ? 0.45 * ibi : 0.2);
    const flips: number[] = [];
    let last = x0;
    for (const { t, level } of grid) {
      const maxGap = (C.intensityAt(t) > 0.6 ? 2 : 3.5) * ibi;
      const want = accNorm(t) > (level === 0 ? 0.4 : 0.7) - 0.25 * C.intensityAt(t);
      if (t - last >= minGap && (want || t - last >= maxGap)) {
        flips.push(t);
        last = t;
      }
    }
    if (flips.length % 2 === 1) flips.pop();
    const plan: Input[] = [];
    for (const t of flips) {
      plan.push({ t, down: true }, { t: t + 0.05, down: false });
      actions.push({ t, kind: "tap", release: t, judged: false });
    }
    const ref = fly(mode, x0, x1, base, world, plan);
    inputs.push(...plan);
    tunnels.push(tn);
    const w = mode === "ball" ? 0.1 : 0.11;
    keepOutBeds(x0 + 0.4, x1 - 0.2, (x) => minMax(ref.at, x - w, x + w).lo - base >= SPIKE_H + 0.25, base, 1);
    keepOutBeds(x0 + 0.4, x1 - 0.2, (x) => top - (minMax(ref.at, x - w, x + w).hi + PH) >= SPIKE_H + 0.25, top, -1);
    return base;
  };

  // --- spans: cut the song into stretches and give each a vehicle from its musical character ---
  type Chunk = { x0: number; x1: number; echo: boolean };
  const snap = (t: number) => beats.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a), t);
  const chunks: Chunk[] = [];
  for (const seg of segments) {
    if (seg.mode === "echo") {
      chunks.push({ x0: seg.start, x1: seg.end, echo: true });
      continue;
    }
    const cuts = [seg.start, ...drops.map((d) => d.time).filter((t) => t > seg.start + 6 && t < seg.end - 6), seg.end];
    for (let i = 0; i < cuts.length - 1; i++) {
      const a = cuts[i];
      const b = cuts[i + 1];
      const pieces = Math.max(1, Math.round((b - a) / 16));
      for (let k = 0; k < pieces; k++) chunks.push({ x0: a + ((b - a) * k) / pieces, x1: a + ((b - a) * (k + 1)) / pieces, echo: false });
    }
  }
  for (const c of chunks) {
    c.x0 = c.x0 <= 0.01 ? 0 : snap(c.x0);
    c.x1 = c.x1 >= duration - 0.01 ? duration : snap(c.x1);
  }
  const merged2: Chunk[] = [];
  for (const c of chunks) {
    const prev = merged2[merged2.length - 1];
    if (prev && (c.x1 - c.x0 < 6 || prev.x1 - prev.x0 < 6) && prev.echo === c.echo) prev.x1 = c.x1;
    else merged2.push({ ...c });
  }

  const allowed: Vehicle[] =
    difficulty === "easy" ? ["cube", "ship", "ball", "ufo", "robot"] : ["cube", "robot", "ship", "ufo", "wave", "ball", "spider"];
  const used = new Map<Vehicle, number>();
  let prevV: Vehicle = "cube";
  const danceN = (r.scores?.danceability?.value ?? 50) / 100;
  const why: Record<Vehicle, string> = {
    cube: "steady, punchy rhythm",
    robot: "big dynamic accents",
    ship: "sustained, flowing melody",
    ufo: "bouncy, spacious groove",
    wave: "fast, dense rhythm",
    ball: "syncopated back-and-forth",
    spider: "climax-level intensity",
  };
  for (const c of merged2) {
    const mid = (c.x0 + c.x1) / 2;
    let mode: Vehicle = "cube";
    if (!c.echo && c.x0 >= 6 && c.x1 - c.x0 >= 6) {
      let I = 0;
      let O = 0;
      let Pc = 0;
      let Br = 0;
      let n = 0;
      for (let t = c.x0; t < c.x1; t += 0.5) {
        I += C.intensityAt(t);
        O += C.onsetAt(t);
        Pc += C.percAt(t);
        Br += C.brightAt(t);
        n++;
      }
      I /= n;
      O /= n;
      Pc /= n;
      Br /= n;
      const accs = beatsIn(c.x0, c.x1).map(accNorm);
      const mean = accs.reduce((a, b) => a + b, 0) / Math.max(1, accs.length);
      const A2 = Math.sqrt(accs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, accs.length));
      const peak = drops.some((d) => d.time >= c.x0 - 0.6 && d.time <= c.x0 + 1.5) || C.peaks.some((p) => p >= c.x0 && p < c.x1);
      const S = 1 - O;
      const score: Record<Vehicle, number> = {
        cube: 0.55 + 0.35 * Pc,
        robot: 0.25 + 0.5 * Pc + 1.2 * A2,
        ship: 0.2 + 0.8 * S + 0.3 * (1 - Pc) + 0.25 * Br,
        wave: 0.05 + 1.2 * O * I + 0.3 * danceN,
        ball: 0.15 + 0.9 * sync + 0.3 * danceN,
        ufo: 0.15 + 0.6 * danceN * (1 - I) + 0.35 * Pc * S,
        spider: 0.05 + 0.9 * I + (peak ? 0.6 : 0),
      };
      let best = -Infinity;
      for (const v of allowed) {
        const sc = score[v] * (v === prevV ? 0.1 : Math.pow(0.7, used.get(v) ?? 0)) * (0.9 + 0.2 * rng());
        if (sc > best) {
          best = sc;
          mode = v;
        }
      }
    }
    used.set(mode, (used.get(mode) ?? 0) + 1);
    prevV = mode;
    const I1 = C.intensityAt(mid);
    const speed = (I1 < 0.3 ? 0.9 : I1 < 0.5 ? 1 : I1 < 0.7 ? 1.15 : 1.3) * (mode === "wave" || mode === "ship" ? 1.05 : 1);
    spans.push({ x0: c.x0, x1: c.x1, mode, base: 0, band: 0, speed, echo: c.echo, why: c.echo ? "instrumental break: echo" : why[mode] });
  }

  // --- build span by span ----------------------------------------------------------------------
  for (const sp of spans) {
    if (sp.x0 > 0.01) portals.push({ x: sp.x0, kind: sp.mode, gdir: 1, speed: sp.speed });
    sp.base = h;
    if (sp.echo || sp.mode === "cube") {
      sp.band = 3;
      if (!sp.echo) buildCube(sp.x0, sp.x1);
      cursor = Math.max(cursor, sp.x0);
      continue;
    }
    if (sp.mode === "robot") {
      sp.band = 3;
      buildRobot(sp.x0, sp.x1);
      continue;
    }
    // Corridor vehicles take over the floor for the whole span.
    const x0 = Math.max(sp.x0, cursor + 0.05);
    if (portals.length && portals[portals.length - 1].kind === sp.mode) portals[portals.length - 1].x = x0;
    sp.x0 = x0;
    sp.base = h;
    closeGround(x0);
    const x1 = sp.x1;
    let exit = h;
    if (sp.mode === "ship") exit = buildShip(x0, x1);
    else if (sp.mode === "wave") exit = buildWave(x0, x1);
    else if (sp.mode === "ufo") exit = buildUfo(x0, x1);
    else exit = buildFlipper(sp.mode, x0, x1);
    sp.band = sp.mode === "ufo" ? 4.2 : sp.mode === "ball" ? 2.3 : sp.mode === "spider" ? 2.6 : 3.6;
    constructs.push({ x0, x1, name: sp.mode, intensity: C.intensityAt((x0 + x1) / 2) });
    openGround(x1, exit);
    h = exit;
    cursor = x1 + 0.6;
    // Back to a cube on the ground until the next span's portal.
    portals.push({ x: x1, kind: "cube", gdir: 1, speed: sp.speed });
  }
  closeGround(duration + 6);
  for (let i = 1; i < spans.length; i++) spans[i - 1].x1 = spans[i].x0;

  const spanAt = (t: number) => {
    for (const s of spans) if (t >= s.x0 && t < s.x1) return s;
    return spans[spans.length - 1];
  };
  // Star notes in long empty stretches of cube terrain: an optional extra jump between the beats.
  const busy = (a: number, b: number) => actions.some((x) => x.t > a - J && x.t < b) || blocks.some((k) => k.kind !== "ground" && k.x1 > a && k.x0 < b);
  for (let k = 1; k < beats.length - 1; k++) {
    const t = (beats[k] + beats[k + 1]) / 2;
    const sp = spanAt(t);
    if (t < 6 || sp.mode !== "cube" || sp.echo || busy(t - J, t + J) || spikes.some((s) => s.x < t + J && s.x + s.w > t - J)) continue;
    if (rng() < 0.12 * dens) {
      const base = blocks.find((b) => b.kind === "ground" && t >= b.x0 && t <= b.x1)?.top ?? 0;
      star(t + J / 2, base + 1.05);
    }
  }

  const keyShifts: KeyShift[] = [];
  for (const e of r.events ?? []) {
    if (e.type !== "key_change") continue;
    if (keyShifts.length && e.time - keyShifts[keyShifts.length - 1].at < 8) continue;
    keyShifts.push({ at: e.time, tonic: parseKey(e.label.split("→")[1])?.tonic ?? C.key.tonic });
  }

  blocks.sort((a, b) => a.x0 - b.x0);
  spikes.sort((a, b) => a.x - b.x);
  stars.sort((a, b) => a.x - b.x);
  actions.sort((a, b) => a.t - b.t);
  inputs.sort((a, b) => a.t - b.t || (a.down ? 1 : -1));
  portals.sort((a, b) => a.x - b.x);
  // A cube exit right before another portal is redundant.
  for (let i = portals.length - 2; i >= 0; i--) if (portals[i].kind === "cube" && portals[i + 1].kind !== "gravity" && portals[i + 1].x - portals[i].x < 0.7) portals.splice(i, 1);
  tunnels.sort((a, b) => a.x0 - b.x0);

  return {
    id: r.id,
    title: r.track.title,
    duration,
    bpm: Number(fp.bpm) || 60 / ibi,
    ibi,
    J,
    g,
    v0,
    maxHover,
    waveV,
    beats,
    segments,
    blocks,
    spikes,
    tunnels,
    portals,
    spans,
    stars,
    actions,
    inputs,
    holds,
    constructs,
    echo,
    units,
    drops,
    keyShifts,
    refY,
    refG,
    tonic: C.key.tonic,
    minor: C.key.minor,
    keyName: (fp.key as string) || `${NOTE[C.key.tonic]} ${C.key.minor ? "minor" : "major"}`,
    scale: C.scale,
    scores: {
      energy: r.scores?.energy?.value ?? 50,
      danceability: r.scores?.danceability?.value ?? 50,
      valence: r.scores?.valence?.value ?? 50,
    },
    peaks: C.peaks,
    ridge: C.ridge,
    hueAt: (t) => valenceHue(C.valenceAt(t)),
    energyAt: C.energyAt,
    intensityAt: C.intensityAt,
    fxAt: C.fxAt,
    groupAt: C.groupAt,
    chromaAt: C.chromaAt,
    segmentAt,
    spanAt,
  };
}
