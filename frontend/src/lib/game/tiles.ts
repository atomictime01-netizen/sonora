import type { AnalysisResult } from "../types";
import { medianBeatInterval, valenceHue } from "../drops";
import { NOTE, rngFrom, songCurves, type Chroma, type Difficulty } from "./level";
import type { NoteEvents } from "./notes";

/*
  Piano Tiles chart from a SONORA analysis and the song's detected note events.

  Every note comes from something in the recording, placed on the beat grid (beats, 8ths, 16ths):
    sustained pitches (CQT)       → hold notes as long as the note rings: short, long, any length
    consecutive sustains          → legato chains of holds
    sharp transients (mel flux)   → taps; low/kick-like on the left lanes, bright/hat-like on the right
    bursts of onsets on 8ths/16ths→ rapid runs that follow the melody's direction
    notes starting together, or a
    broadband accent on a downbeat→ double notes
    drops                         → gold star chords
  Intensity and difficulty decide how much of that detail is charted; quiet gaps get a beat so
  something is always happening.
*/

export type TileJudge = "perfect" | "great" | "good";

export interface TileNote {
  at: number;
  lane: number;
  dur: number;
  kind: "tap" | "hold" | "star";
  /** Pattern the note belongs to, for colour and stats. */
  tag: "tap" | "short" | "long" | "chord" | "run" | "legato" | "star";
  state: "pending" | "holding" | "hit" | "miss";
  grade: TileJudge | null;
  ticks: number;
}

export interface TileSection {
  start: number;
  end: number;
  name: string;
  lanes: number[];
  lead: number;
}

export interface Chart {
  id: string;
  title: string;
  duration: number;
  bpm: number;
  ibi: number;
  keyName: string;
  beats: number[];
  notes: TileNote[];
  sections: TileSection[];
  drops: { time: number; strength: number; buildStart: number }[];
  peaks: number[];
  fxAt: (t: number) => number;
  intensityAt: (t: number) => number;
  hueAt: (t: number) => number;
  sectionAt: (t: number) => TileSection;
  usedEvents: boolean;
}

interface GridPoint {
  t: number;
  level: 0 | 1 | 2; // beat, 8th, 16th
  beat: number; // beat index
  onset: number;
  sharp: number;
  low: number;
  /** A real onset (mel flux) landed on this grid point. */
  hit: boolean;
  sus: { dur: number; pc: number; pitch: number; strength: number }[];
}

export function buildChart(r: AnalysisResult, chroma: Chroma | null, events: NoteEvents | null, difficulty: Difficulty, speed = 1): Chart {
  const rng = rngFrom(`tiles:${r.id}:${difficulty}`);
  const C = songCurves(r, chroma);
  const duration = C.duration;
  const beats = (r.beats ?? []).filter((b) => b > 1.5 && b < duration - 0.5);
  const ibi = medianBeatInterval(beats);
  const fp = r.fingerprint ?? {};
  const baseLead = (difficulty === "easy" ? 1.9 : difficulty === "hard" ? 1.3 : 1.55) / speed;
  const D = difficulty === "easy" ? 0 : difficulty === "normal" ? 1 : 2;

  // Sections: lanes are the section's four main pitches; energetic sections fall faster.
  const raw = (r.sections ?? []).length
    ? r.sections.map((s) => ({ start: s.start, end: s.end, name: s.label ?? s.name, energy: s.energy ?? 50 }))
    : [{ start: 0, end: duration, name: "Song", energy: 50 }];
  const energies = raw.map((s) => s.energy).sort((a, b) => a - b);
  const rank = (e: number) => energies.filter((x) => x <= e).length / energies.length;
  const sections: TileSection[] = raw.map((s) => ({
    start: s.start,
    end: s.end,
    name: s.name,
    lanes: C.lanesFor(s.start, s.end),
    lead: baseLead / (0.85 + 0.35 * rank(s.energy)),
  }));
  sections[0].start = 0;
  sections[sections.length - 1].end = duration + 5;
  const sectionAt = (t: number) => sections.find((s) => t >= s.start && t < s.end) ?? sections[sections.length - 1];
  const laneOfPc = (t: number, pc: number) => {
    const lanes = sectionAt(t).lanes;
    const exact = lanes.indexOf(pc);
    if (exact >= 0) return exact;
    let best = 0;
    let bd = 99;
    lanes.forEach((l, i) => {
      const d = Math.min((l - pc + 12) % 12, (pc - l + 12) % 12);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  };
  const tmp = new Float32Array(12);
  const domPc = (t: number) => {
    if (!C.chromaAt(t, tmp)) return C.scale[Math.floor(rng() * C.scale.length)];
    let pc = 0;
    for (let k = 1; k < 12; k++) if (tmp[k] > tmp[pc]) pc = k;
    return pc;
  };

  // Beat grid with 8ths and 16ths.
  const grid: GridPoint[] = [];
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    const n = beats[i + 1] ?? b + ibi;
    for (let k = 0; k < 4; k++) {
      grid.push({ t: b + ((n - b) * k) / 4, level: k === 0 ? 0 : k === 2 ? 1 : 2, beat: i, onset: 0, sharp: 0, low: 0, hit: false, sus: [] });
    }
  }
  const nearestGrid = (t: number, tol: number) => {
    let lo = 0;
    let hi = grid.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (grid[m].t <= t) lo = m;
      else hi = m;
    }
    const g = Math.abs(grid[lo].t - t) <= Math.abs(grid[hi].t - t) ? lo : hi;
    return Math.abs(grid[g].t - t) <= tol ? g : -1;
  };
  const snapEnd = (t: number) => {
    const g = nearestGrid(t, 1);
    return g >= 0 ? grid[g].t : t;
  };

  const drops = C.drops.map((d) => ({ time: d.time, strength: d.strength, buildStart: d.buildStart }));
  const nearDrop = (t: number) => drops.some((d) => Math.abs(t - d.time) < Math.min(0.2, ibi * 0.45));
  const usedEvents = !!events && events.onsets.length > 20;

  if (usedEvents) {
    // Spectrogram frames are pooled, so onsets come out a little early relative to the beat
    // tracker. Measure that lag per song (strong onsets vs. their nearest beat) and correct it.
    const lags: number[] = [];
    for (const o of events!.onsets) {
      if (o.strength < 0.4) continue;
      let best = 9;
      for (const b of beats) {
        if (Math.abs(b - o.t) < Math.abs(best)) best = o.t - b;
        if (b > o.t + 0.2) break;
      }
      if (Math.abs(best) < Math.min(0.15, ibi / 3)) lags.push(best);
    }
    lags.sort((a, b) => a - b);
    const lag = lags.length >= 10 ? lags[lags.length >> 1] : 0;
    for (const o of events!.onsets) {
      const g = nearestGrid(o.t - lag, Math.min(0.09, ibi / 6));
      if (g < 0) continue;
      const p = grid[g];
      p.hit = true;
      if (o.strength > p.onset) {
        p.onset = o.strength;
        p.sharp = o.sharp;
        p.low = o.low;
      }
    }
    for (const s of events!.sustains) {
      const g = nearestGrid(s.start - lag, Math.min(0.08, ibi / 6));
      if (g < 0) continue;
      grid[g].sus.push({ dur: s.end - s.start, pc: s.pc, pitch: s.pitch, strength: s.strength });
      // A sustained note starting on a grid point is an event there even without a strong onset.
      grid[g].onset = Math.max(grid[g].onset, 0.25 + 0.5 * s.strength);
    }
  } else {
    // No spectrogram events: accents on beats stand in for onsets.
    for (const p of grid) if (p.level === 0) p.onset = Math.max(0.2, Math.min(1, 0.4 + C.accentAt(p.t) / 8));
  }

  const notes: TileNote[] = [];
  const laneFree = [0, 0, 0, 0]; // time each lane is free again
  const lastHit = [-9, -9, -9, -9];
  let lastLane = -1;
  let lastPerc = -1;
  let lastPitch = -1;
  let lastNoteT = -9;
  let runLen = 0;
  const maxPress = D === 0 ? 1 : D === 1 ? 2 : 3;
  const jackGap = (D === 0 ? 1 : D === 1 ? 0.5 : 0.25) * ibi - 0.02;
  const active = (t: number) => laneFree.filter((u) => u > t + 0.02).length;
  const place = (t: number, lane: number, dur: number, tag: TileNote["tag"], kind: TileNote["kind"] = dur > 0 ? "hold" : "tap") => {
    // Find the nearest lane that is free (no hold running, no jack too close).
    const order = [lane, (lane + 1) % 4, (lane + 3) % 4, (lane + 2) % 4];
    for (const l of order) {
      if (laneFree[l] > t + 0.02 || t - lastHit[l] < jackGap) continue;
      notes.push({ at: t, lane: l, dur, kind, tag, state: "pending", grade: null, ticks: 0 });
      laneFree[l] = t + dur + 0.04;
      lastHit[l] = t + dur;
      lastLane = l;
      lastNoteT = t;
      return l;
    }
    return -1;
  };

  // Thresholds: weaker events make it in on beats and in intense passages; 16ths need strong ones.
  const base = [
    [0.18, 0.62, 9],
    [0.13, 0.34, 9],
    [0.08, 0.2, 0.35],
  ][D];
  const minHold = (D === 0 ? 0.9 : 0.45) * ibi;
  const maxHold = (D === 0 ? 2 : 4) * ibi;

  for (let gi = 0; gi < grid.length; gi++) {
    const p = grid[gi];
    if (p.t < 1.5 || nearDrop(p.t)) continue;
    const I = C.intensityAt(p.t);
    const busy = usedEvents ? events!.densityAt(p.t) : I;
    // Normal, fast passages: taps only, and only where the recording has an onset, so every
    // tap lands on something you can hear. Eighths are allowed there to follow the rhythm.
    const fast = D === 1 && usedEvents && (busy > 0.5 || (I > 0.6 && ibi < 0.5));
    if (fast && !p.hit) continue;
    // 16ths only inside genuinely busy passages (runs); 8ths when intense or on hard.
    // In fast passages every audible onset on a beat or 8th is a candidate.
    let thr = fast ? (p.level === 0 ? 0.04 : p.level === 1 ? 0.3 : 9) : base[p.level] - 0.22 * I;
    if (p.level === 2 && busy < 0.55) thr += 0.3;
    if (p.onset < thr && !(p.sus.length && p.level <= D)) continue;
    // Normal: nothing new while a hold is still ringing (Hard allows taps over holds).
    if (active(p.t) >= (D === 1 ? 1 : maxPress)) continue;

    // Sustained notes starting here → holds (variable length = how long the note rings).
    const sus = p.sus.filter((s) => s.dur >= minHold && s.strength > 0.35).sort((a, b) => b.dur - a.dur || b.strength - a.strength);
    const percussive = usedEvents && p.sharp > 0.7 && p.onset > 0.35;
    if (sus.length && !fast && !(percussive && sus[0].dur < ibi)) {
      const s0 = sus[0];
      // Normal: a hold never outlasts the music around it (shorter when the passage is busy).
      const holdCap = D === 1 ? (busy > 0.4 ? 1 : 2) * ibi : maxHold;
      const dur = Math.min(holdCap, Math.max(0.5 * ibi, snapEnd(p.t + s0.dur) - p.t)) - 0.04;
      const legato = p.t - lastNoteT < 0.6 * ibi && notes.length > 0 && notes[notes.length - 1].kind === "hold";
      const tag: TileNote["tag"] = legato ? "legato" : dur >= 1.4 * ibi ? "long" : "short";
      const l0 = place(p.t, laneOfPc(p.t, s0.pc), dur, tag);
      // Two notes starting together (distinct pitch classes) → a double.
      const s1 = sus.find((s) => s.pc !== s0.pc && s.dur >= minHold * 0.8);
      if (s1 && D >= 1 && l0 >= 0 && active(p.t) < maxPress) {
        const d1 = Math.min(maxHold, Math.max(0.5 * ibi, snapEnd(p.t + s1.dur) - p.t)) - 0.04;
        let l1 = laneOfPc(p.t, s1.pc);
        if (l1 === l0) l1 = (l0 + 2) % 4;
        place(p.t, l1, D === 1 ? Math.min(d1, dur) : d1, "chord");
      }
      lastPitch = s0.pitch;
      continue;
    }

    // Everything else is a tap. Runs: consecutive events at ≤ ¼–½ beat.
    const prevGap = p.t - lastNoteT;
    let inRun = prevGap <= ibi * 0.55 && usedEvents;
    runLen = inRun ? runLen + 1 : 0;
    // Normal caps runs at three notes, then lets a beat breathe.
    if (D === 1 && runLen >= 4) {
      runLen = 0;
      continue;
    }
    if (D === 0) inRun = false;
    let lane: number;
    let tag: TileNote["tag"] = "tap";
    if (inRun) {
      tag = "run";
      // Follow the melody's direction if pitched, otherwise roll across the lanes.
      const pc = domPc(p.t);
      const pitchLane = laneOfPc(p.t, pc);
      lane = pitchLane !== lastLane ? pitchLane : (lastLane + (lastPitch >= 0 && pc < lastPitch % 12 ? 3 : 1)) % 4;
      lastPitch = pc;
    } else if (percussive) {
      // Kick-like (low) left, hat/snare-like (bright) right; alternate inside the pair.
      const pair = p.low > 0.35 ? [0, 1] : [2, 3];
      lane = pair[0] === lastPerc ? pair[1] : pair[0];
      lastPerc = lane;
    } else lane = laneOfPc(p.t, domPc(p.t));
    const placed = place(p.t, lane, 0, tag);
    // Big broadband accents on downbeats of intense passages → doubles.
    const chordI = D === 2 ? 0.45 : 0.68;
    if (placed >= 0 && D >= 1 && p.level === 0 && p.onset > 0.7 && I > chordI && active(p.t) < maxPress && !inRun) {
      if (place(p.t, (placed + 2) % 4, 0, "chord") >= 0) notes[notes.length - 2].tag = "chord";
    }
  }

  // Keep something happening: in non-silent stretches with no note for two beats, add one on the beat.
  notes.sort((a, b) => a.at - b.at);
  const fill: TileNote[] = [];
  let k = 0;
  let last = -9;
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    while (k < notes.length && notes[k].at <= b + 0.01) {
      last = Math.max(last, notes[k].at + notes[k].dur);
      k++;
    }
    const gb = nearestGrid(b, 0.02);
    const audible = !usedEvents || D !== 1 || (gb >= 0 && grid[gb].hit);
    const fastB = D === 1 && usedEvents && (events!.densityAt(b) > 0.5 || (C.intensityAt(b) > 0.6 && ibi < 0.5));
    const gapNeed = (fastB ? 1.5 : 2) * ibi - 0.02;
    if (b - last >= gapNeed && C.intensityAt(b) > 0.15 && !nearDrop(b) && b > 2 && audible) {
      const lane = laneOfPc(b, domPc(b));
      if (laneFree[lane] <= b) fill.push({ at: b, lane, dur: 0, kind: "tap", tag: "tap", state: "pending", grade: null, ticks: 0 });
      last = b;
    }
  }
  notes.push(...fill);
  for (const d of drops) {
    if (d.time > duration - 0.5) continue;
    for (let i = notes.length - 1; i >= 0; i--) if (Math.abs(notes[i].at - d.time) < 0.15 || (notes[i].at < d.time && notes[i].at + notes[i].dur > d.time - 0.1)) notes.splice(i, 1);
    for (const lane of [1, 2]) notes.push({ at: d.time, lane, dur: 0, kind: "star", tag: "star", state: "pending", grade: null, ticks: 0 });
  }
  notes.sort((a, b) => a.at - b.at || a.lane - b.lane);

  return {
    id: r.id,
    title: r.track.title,
    duration,
    bpm: Number(fp.bpm) || 60 / ibi,
    ibi,
    keyName: (fp.key as string) || `${NOTE[C.key.tonic]} ${C.key.minor ? "minor" : "major"}`,
    beats,
    notes,
    sections,
    drops,
    peaks: C.peaks,
    fxAt: C.fxAt,
    intensityAt: C.intensityAt,
    hueAt: (t) => valenceHue(C.valenceAt(t)),
    sectionAt,
    usedEvents,
  };
}
