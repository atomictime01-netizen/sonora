"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import * as THREE from "three";
import { Maximize2, Minimize2, Pause, Play } from "lucide-react";
import type { AnalysisResult, Mood } from "@/lib/types";
import { audioSampleRate, getAnalyser, getAudio, useIsActive, usePlayer } from "@/lib/player";
import { mmss } from "@/lib/format";
import { IconButton, Segmented, Toggle } from "@/components/ui";
import type { SphereColour } from "./NcsSphere";

const NcsSphere = dynamic(() => import("./NcsSphere"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-[12px] text-ink-3">Building the sphere…</div>,
});

/*
  Emotion Halo — a circular audio visualiser in the spirit of the classic YouTube spectrum
  rings, but driven by two sources at once:

    live audio (Web Audio analyser)      → bar heights, kick detection, inner waveform
    the analysis itself (timeline, beats,
    sections, events, moods)             → colour, reach, glow, pulse, wobble, shockwaves

  Every emotional mapping reads a value SONORA measured or estimated for this moment of the
  track, so the picture changes when the music's character changes, not just its loudness.
*/

type Style = "emotion" | "classic" | "sphere";

const GROUP_HUE: Record<Mood["group"], number> = { Positive: 38, Negative: 228, Energy: 335, Atmospheric: 186 };
const IMPACT_EVENTS = new Set(["energy_surge", "emotional_peak", "dynamic_drop", "key_change", "rhythmic_entrance", "vocal_entrance"]);

// Valence → hue: cold blues for dark material, magenta through the middle, gold for euphoric.
const HUE_STOPS: [number, number][] = [
  [0, 222],
  [30, 258],
  [50, 292],
  [70, 330],
  [85, 360],
  [100, 400],
];
function valenceHue(v: number): number {
  for (let i = 1; i < HUE_STOPS.length; i++) {
    const [v1, h1] = HUE_STOPS[i];
    const [v0, h0] = HUE_STOPS[i - 1];
    if (v <= v1) return (h0 + ((v - v0) / (v1 - v0)) * (h1 - h0)) % 360;
  }
  return 40;
}

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

interface Model {
  duration: number;
  times: number[];
  energy: number[];
  valence: number[];
  intensity: number[];
  dance: number[];
  tension: number[];
  topMood: { name: string; group: Mood["group"] }[];
  beats: number[];
  events: { time: number; type: string; label: string }[];
  sections: { start: number; end: number; name: string }[];
}

function buildModel(r: AnalysisResult): Model {
  const tl = r.timeline;
  const groupOf = new Map(r.moods.map((m) => [m.id, m.group] as const));
  const fallbackMood = r.moods[0];
  const tens = tl.curves.tension;
  const tMin = Math.min(...tens);
  const tMax = Math.max(...tens);
  return {
    duration: r.track.duration,
    times: tl.times,
    energy: tl.curves.energy,
    valence: tl.curves.valence,
    intensity: tl.curves.emotional_intensity,
    dance: tl.curves.danceability,
    // Tension is relative within the track: the wobble shows where it rises and falls.
    tension: tens.map((x) => (tMax - tMin > 1e-6 ? (x - tMin) / (tMax - tMin) : 0.5)),
    topMood: tl.windows.map((w) => {
      const m = w.moods[0] ?? { id: fallbackMood?.id, name: fallbackMood?.name ?? "" };
      return { name: m.name, group: groupOf.get(m.id) ?? fallbackMood?.group ?? "Atmospheric" };
    }),
    beats: r.beats ?? [],
    events: (r.events ?? []).filter((e) => IMPACT_EVENTS.has(e.type)).sort((a, b) => a.time - b.time),
    sections: (r.sections ?? []).map((s) => ({ start: s.start, end: s.end, name: s.name })),
  };
}

/** Linear interpolation of a timeline curve at time t. */
function at(times: number[], ys: number[], t: number): number {
  const n = times.length;
  if (!n) return 50;
  if (t <= times[0]) return ys[0];
  if (t >= times[n - 1]) return ys[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const k = (t - times[lo]) / (times[hi] - times[lo] || 1);
  return ys[lo] + (ys[hi] - ys[lo]) * k;
}

function nearestIndex(times: number[], t: number): number {
  let best = 0;
  for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - t) < Math.abs(times[best] - t)) best = i;
  return best;
}

function lowerBound(xs: number[], t: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface Particle {
  a: number;
  r: number;
  v: number;
  life: number;
  decay: number;
  size: number;
  hue: number;
  spin: number;
}

export function EmotionHalo({ result }: { result: AnalysisResult }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const model = useMemo(() => buildModel(result), [result]);
  const active = useIsActive(result.id);
  const playing = usePlayer((s) => s.playing) && active;
  const [style, setStyle] = useState<Style>("emotion");
  const [particlesOn, setParticlesOn] = useState(true);
  const [hud, setHud] = useState(true);
  const [sphereTint, setSphereTint] = useState<"ncs" | "emotion">("ncs");
  const [fullscreen, setFullscreen] = useState(false);
  const opts = useRef({ style, particlesOn, hud });
  useEffect(() => {
    opts.current = { style, particlesOn, hud };
  }, [style, particlesOn, hud]);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === wrap.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => {
    const c = canvas.current;
    const box = wrap.current;
    if (!c || !box) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const font = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
    const trackId = result.id;

    let W = 0;
    let H = 0;
    const resize = () => {
      const rect = box.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = Math.max(280, rect.width);
      H = Math.max(260, rect.height);
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      c.style.width = `${W}px`;
      c.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#07060c";
      ctx.fillRect(0, 0, W, H);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);

    // --- per-bar frequency bands (log-spaced, built once the analyser exists) -------------
    const N = 84; // bars per half; the ring is mirrored left/right
    const bars = new Float32Array(N);
    let bands: [number, number][] | null = null;
    let freq: Uint8Array<ArrayBuffer> | null = null;
    let wave: Uint8Array<ArrayBuffer> | null = null;
    let bassBins: [number, number] = [1, 4];
    const ensureBands = (an: AnalyserNode) => {
      if (bands) return;
      const sr = audioSampleRate();
      const bins = an.frequencyBinCount;
      const binOf = (f: number) => Math.round((f / (sr / 2)) * bins);
      bands = [];
      const fmin = 32;
      const fmax = 15000;
      for (let i = 0; i < N; i++) {
        const f0 = fmin * Math.pow(fmax / fmin, i / N);
        const f1 = fmin * Math.pow(fmax / fmin, (i + 1) / N);
        const b0 = Math.max(1, binOf(f0));
        bands.push([b0, Math.max(b0 + 1, binOf(f1))]);
      }
      bassBins = [Math.max(1, binOf(30)), Math.max(2, binOf(150))];
      freq = new Uint8Array(bins);
      wave = new Uint8Array(an.fftSize);
    };

    // --- animation state --------------------------------------------------------------------
    const emo = { e: 0.4, v: 0.5, i: 0.5, d: 0.5, x: 0.5 }; // smoothed energy/valence/intensity/dance/tension
    let bassFast = 0;
    let bassSlow = 0;
    let pulse = 0;
    let beatPulse = 0;
    let flash = 0;
    let shake = 0;
    let rot = 0;
    let lastT = -1;
    let beatIdx = 0;
    let eventIdx = 0;
    let sectionName = "";
    let sectionFade = 0;
    let toast: { text: string; born: number } | null = null;
    const shocks: { r: number; a: number; hue: number; w: number }[] = [];
    const particles: Particle[] = [];
    const stars = Array.from({ length: 150 }, () => ({
      a: Math.random() * Math.PI * 2,
      r: Math.sqrt(Math.random()),
      s: 0.4 + Math.random() * 1.3,
      tw: Math.random() * Math.PI * 2,
    }));

    const spawn = (count: number, ringR: number, hue: number, speed: number) => {
      for (let k = 0; k < count && particles.length < 700; k++) {
        const bi = Math.floor(Math.random() * N);
        const side = Math.random() < 0.5 ? 1 : -1;
        const a = -Math.PI / 2 + side * ((bi + 0.5) / N) * Math.PI;
        particles.push({
          a,
          r: ringR + bars[bi] * 40,
          v: speed * (0.45 + Math.random() * 0.9),
          life: 1,
          decay: 0.006 + Math.random() * 0.014,
          size: 0.7 + Math.random() * 2.2,
          hue: hue + (Math.random() - 0.5) * 40,
          spin: (Math.random() - 0.5) * 0.004,
        });
      }
    };

    let raf = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const { style: st, particlesOn: pOn, hud: showHud } = opts.current;
      if (st === "sphere") return;
      const classic = st === "classic";
      const player = usePlayer.getState();
      const isActive = player.track?.id === trackId;
      const isPlaying = isActive && player.playing;
      const t = isActive ? getAudio().currentTime : 0;

      // Emotional state at the playhead, eased so colour changes glide instead of jumping.
      const target = {
        e: at(model.times, model.energy, t) / 100,
        v: at(model.times, model.valence, t) / 100,
        i: at(model.times, model.intensity, t) / 100,
        d: at(model.times, model.dance, t) / 100,
        x: at(model.times, model.tension, t),
      };
      const ease = isPlaying ? 0.04 : 0.02;
      emo.e = lerp(emo.e, target.e, ease);
      emo.v = lerp(emo.v, target.v, ease);
      emo.i = lerp(emo.i, target.i, ease);
      emo.d = lerp(emo.d, target.d, ease);
      emo.x = lerp(emo.x, target.x, ease);
      const E = classic ? 0.75 : emo.e;
      const I = classic ? 0.6 : emo.i;
      const D = classic ? 0.7 : emo.d;
      const X = classic ? 0 : emo.x;
      const baseHue = classic ? 196 : valenceHue(emo.v * 100);
      const mood = model.topMood[nearestIndex(model.times, t)] ?? { name: "", group: "Atmospheric" as const };
      const moodHue = classic ? 300 : GROUP_HUE[mood.group];

      // --- live spectrum ---------------------------------------------------------------------
      let bass = 0;
      const an = isPlaying ? getAnalyser() : null;
      if (an) {
        ensureBands(an);
        an.getByteFrequencyData(freq!);
        an.getByteTimeDomainData(wave!);
        for (let i = 0; i < N; i++) {
          const [b0, b1] = bands![i];
          let m = 0;
          for (let b = b0; b < b1; b++) if (freq![b] > m) m = freq![b];
          // Tilt up the highs so the ring reads as a whole, not as a bass blob.
          let v = Math.pow(m / 255, 1.7) * (0.78 + 0.55 * (i / N));
          v = clamp(v);
          bars[i] = v > bars[i] ? lerp(bars[i], v, 0.6) : lerp(bars[i], v, 0.16);
        }
        let s = 0;
        for (let b = bassBins[0]; b <= bassBins[1]; b++) s += freq![b];
        bass = s / ((bassBins[1] - bassBins[0] + 1) * 255);
      } else {
        for (let i = 0; i < N; i++) {
          const idle = 0.05 + 0.03 * Math.sin(now / 900 + i * 0.35);
          bars[i] = lerp(bars[i], idle, 0.05);
        }
      }
      bassFast = lerp(bassFast, bass, 0.5);
      bassSlow = lerp(bassSlow, bass, 0.035);
      const kick = clamp((bassFast - bassSlow * 1.04) * 4);

      // --- beat grid, sections and events (only while this track plays) ---------------------
      if (isActive) {
        if (lastT < 0 || t < lastT - 0.25 || t > lastT + 1.5) {
          beatIdx = lowerBound(model.beats, t);
          eventIdx = lowerBound(
            model.events.map((e) => e.time),
            t,
          );
        }
        while (beatIdx < model.beats.length && model.beats[beatIdx] <= t) {
          if (isPlaying && t - model.beats[beatIdx] < 0.12) {
            beatPulse = 1;
            if (pOn) spawn(Math.round((3 + 16 * D * E) * (reduceMotion ? 0.3 : 1)), 0, moodHue, 1.2 + 4 * E);
          }
          beatIdx++;
        }
        while (eventIdx < model.events.length && model.events[eventIdx].time <= t) {
          const ev = model.events[eventIdx];
          if (isPlaying && t - ev.time < 0.5 && !classic) {
            const big = ev.type === "energy_surge" || ev.type === "emotional_peak" || ev.type === "dynamic_drop";
            shocks.push({ r: 0, a: 1, hue: ev.type === "dynamic_drop" ? 228 : moodHue, w: big ? 5 : 2.5 });
            if (big && !reduceMotion) {
              flash = 1;
              shake = Math.max(shake, 7 + 10 * I);
            }
            if (pOn) spawn(big ? 90 : 30, 0, moodHue, 3 + 6 * E);
            toast = { text: `${ev.label} · ${mmss(ev.time)}`, born: now };
          }
          eventIdx++;
        }
        const sec = model.sections.find((s) => t >= s.start && t < s.end);
        if (sec && sec.name !== sectionName) {
          if (sectionName && isPlaying && !classic) shocks.push({ r: 0, a: 0.6, hue: baseHue, w: 1.5 });
          sectionName = sec.name;
          sectionFade = 0;
        }
        lastT = t;
      }
      sectionFade = Math.min(1, sectionFade + 0.03);
      beatPulse *= 0.86;
      pulse = Math.max(pulse * 0.84, kick * 0.9, beatPulse * (0.3 + 0.7 * D));
      if (!reduceMotion && kick > 0.55 && E > 0.55) shake = Math.max(shake, kick * 6 * E);
      shake *= 0.85;
      flash *= 0.9;
      rot += (0.0006 + 0.004 * E) * (isPlaying ? 1 : 0.25);

      // --- layout -----------------------------------------------------------------------------
      const S = Math.min(W, H);
      const cx = W / 2;
      const cy = H / 2;
      const R = S * 0.19 * (1 + pulse * (0.05 + 0.05 * I));
      const orbitR = S * 0.445;
      const maxLen = Math.max(10, orbitR - 18 - S * 0.19);
      const reach = classic ? 1 : 0.5 + 0.5 * E;

      // Motion trail: clear partially, more of a smear when the music is calm.
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = `rgba(7,6,12,${classic ? 0.42 : 0.26 + 0.3 * E})`;
      ctx.fillRect(0, 0, W, H);

      // Ambient glow behind everything, breathing with intensity and the pulse.
      const g = ctx.createRadialGradient(cx, cy, R * 0.3, cx, cy, S * 0.7);
      g.addColorStop(0, `hsla(${baseHue},80%,55%,${0.05 + 0.12 * I + 0.1 * pulse})`);
      g.addColorStop(0.55, `hsla(${moodHue},70%,40%,${0.03 + 0.05 * I})`);
      g.addColorStop(1, "rgba(7,6,12,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);

      ctx.globalCompositeOperation = "lighter";
      // Star dust drifting with the energy.
      for (const s of stars) {
        const a = s.a + rot * (0.6 + s.s * 0.4);
        const rr = s.r * S * 0.75 + pulse * 6 * s.s;
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        const tw = 0.35 + 0.35 * Math.sin(now / 700 + s.tw);
        ctx.fillStyle = `hsla(${baseHue + 30 * s.s},70%,80%,${0.12 + tw * 0.25})`;
        ctx.fillRect(x, y, s.s, s.s);
      }

      ctx.save();
      if (shake > 0.2) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

      // --- outer orbit: the whole track's emotional journey -----------------------------------
      if (!classic && model.times.length > 1 && model.duration > 0) {
        const steps = 240;
        const progress = isActive ? t / model.duration : 0;
        ctx.lineCap = "round";
        for (let k = 0; k < steps; k++) {
          const tt = ((k + 0.5) / steps) * model.duration;
          const a = -Math.PI / 2 + (k / steps) * Math.PI * 2;
          const iv = at(model.times, model.intensity, tt) / 100;
          const vv = at(model.times, model.valence, tt);
          const past = k / steps <= progress;
          const len = 3 + iv * 16;
          ctx.strokeStyle = `hsla(${valenceHue(vv)},85%,${past ? 64 : 52}%,${past ? 0.9 : 0.22})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * orbitR, cy + Math.sin(a) * orbitR);
          ctx.lineTo(cx + Math.cos(a) * (orbitR + len), cy + Math.sin(a) * (orbitR + len));
          ctx.stroke();
        }
        // Section arcs just inside the orbit.
        model.sections.forEach((s, i) => {
          const a0 = -Math.PI / 2 + (s.start / model.duration) * Math.PI * 2 + 0.01;
          const a1 = -Math.PI / 2 + (s.end / model.duration) * Math.PI * 2 - 0.01;
          ctx.strokeStyle = `rgba(236,235,243,${i % 2 ? 0.14 : 0.26})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, orbitR - 6, a0, a1);
          ctx.stroke();
        });
        for (const ev of model.events) {
          const a = -Math.PI / 2 + (ev.time / model.duration) * Math.PI * 2;
          ctx.fillStyle = "rgba(255,79,168,0.75)";
          ctx.beginPath();
          ctx.arc(cx + Math.cos(a) * (orbitR + 25), cy + Math.sin(a) * (orbitR + 25), 2, 0, Math.PI * 2);
          ctx.fill();
        }
        // Playhead.
        const pa = -Math.PI / 2 + progress * Math.PI * 2;
        const px = cx + Math.cos(pa) * (orbitR + 9);
        const py = cy + Math.sin(pa) * (orbitR + 9);
        const pg = ctx.createRadialGradient(px, py, 0, px, py, 14);
        pg.addColorStop(0, `hsla(${baseHue},90%,80%,0.9)`);
        pg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = pg;
        ctx.fillRect(px - 14, py - 14, 28, 28);
      }

      // --- the ring -------------------------------------------------------------------------------
      const span = classic ? 120 : 40 + 70 * I;
      const barW = Math.max(1.5, ((Math.PI * R) / N) * 0.62);
      const wobbleAmp = X * S * 0.012 * (isPlaying ? 1 : 0.3);
      ctx.lineCap = !classic && result.scores.acousticness.value > 55 ? "round" : "butt";
      for (let pass = 0; pass < 2; pass++) {
        ctx.lineWidth = pass === 0 ? barW * 2.6 : barW;
        for (let i = 0; i < N; i++) {
          const len = bars[i] * maxLen * reach * (1 + pulse * 0.25) + 2;
          const hue = baseHue + (i / N) * span;
          const light = 52 + 18 * bars[i];
          ctx.strokeStyle = pass === 0 ? `hsla(${hue},90%,${light}%,${0.1 + 0.12 * I})` : `hsla(${hue},${70 + 25 * E}%,${light}%,0.95)`;
          for (const side of [1, -1]) {
            const a = -Math.PI / 2 + side * ((i + 0.5) / N) * Math.PI;
            const rin = R + Math.sin(a * 6 + now / 420) * wobbleAmp;
            const ca = Math.cos(a);
            const sa = Math.sin(a);
            ctx.beginPath();
            ctx.moveTo(cx + ca * rin, cy + sa * rin);
            ctx.lineTo(cx + ca * (rin + len), cy + sa * (rin + len));
            ctx.stroke();
            if (pass === 1 && len > 6) {
              // Short inner echo gives the ring depth.
              ctx.beginPath();
              ctx.moveTo(cx + ca * (rin - 3), cy + sa * (rin - 3));
              ctx.lineTo(cx + ca * (rin - 3 - len * 0.18), cy + sa * (rin - 3 - len * 0.18));
              ctx.stroke();
            }
          }
        }
      }

      // Inner waveform loop from the live time-domain signal.
      if (an && wave) {
        ctx.strokeStyle = `hsla(${moodHue},80%,70%,0.45)`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        const M = 180;
        const step = Math.floor(wave.length / M);
        for (let k = 0; k <= M; k++) {
          const s = (wave[(k % M) * step] - 128) / 128;
          const a = -Math.PI / 2 + (k / M) * Math.PI * 2;
          const rr = R * 0.7 + s * R * 0.16;
          const x = cx + Math.cos(a) * rr;
          const y = cy + Math.sin(a) * rr;
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // Shockwaves from detected events and section changes.
      for (let k = shocks.length - 1; k >= 0; k--) {
        const sh = shocks[k];
        sh.r += S * 0.012;
        sh.a *= 0.955;
        if (sh.a < 0.02) {
          shocks.splice(k, 1);
          continue;
        }
        ctx.strokeStyle = `hsla(${sh.hue},90%,70%,${sh.a})`;
        ctx.lineWidth = sh.w;
        ctx.beginPath();
        ctx.arc(cx, cy, R + sh.r, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Particles.
      if (pOn && isPlaying && Math.random() < 0.3 + E * 1.6) spawn(1, 0, moodHue, 0.8 + 2.4 * E);
      for (let k = particles.length - 1; k >= 0; k--) {
        const p = particles[k];
        if (p.r === 0 || p.r < R) p.r = R + 4 + Math.random() * maxLen * 0.4;
        p.r += p.v * (1 + pulse);
        p.a += p.spin;
        p.life -= p.decay;
        if (p.life <= 0 || p.r > S) {
          particles.splice(k, 1);
          continue;
        }
        ctx.fillStyle = `hsla(${p.hue},90%,72%,${p.life * 0.8})`;
        const x = cx + Math.cos(p.a) * p.r;
        const y = cy + Math.sin(p.a) * p.r;
        ctx.beginPath();
        ctx.arc(x, y, p.size * (0.6 + p.life * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }

      // --- centre disc -------------------------------------------------------------------------
      ctx.globalCompositeOperation = "source-over";
      const dg = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.92);
      dg.addColorStop(0, "rgba(10,9,16,0.96)");
      dg.addColorStop(0.78, "rgba(12,11,20,0.94)");
      dg.addColorStop(1, `hsla(${baseHue},70%,45%,${0.35 + 0.4 * pulse})`);
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.92, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `hsla(${baseHue},90%,70%,${0.4 + 0.5 * pulse})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (showHud && !classic && mood.name) {
        ctx.fillStyle = `hsla(${moodHue},90%,80%,0.98)`;
        ctx.font = `600 ${Math.round(R * 0.21)}px ${font}`;
        ctx.fillText(mood.name, cx, cy - R * 0.16);
        ctx.fillStyle = `rgba(236,235,243,${0.55 * sectionFade + 0.2})`;
        ctx.font = `500 ${Math.round(R * 0.1)}px ${font}`;
        ctx.fillText(sectionName ? `${sectionName} · ${mmss(t)}` : mmss(t), cx, cy + R * 0.08);
        ctx.fillStyle = "rgba(182,180,198,0.8)";
        ctx.font = `500 ${Math.round(R * 0.085)}px ${font}`;
        ctx.fillText(
          `Energy ${Math.round(target.e * 100)}  ·  Valence ${Math.round(target.v * 100)}  ·  Intensity ${Math.round(target.i * 100)}`,
          cx,
          cy + R * 0.3,
        );
      } else {
        ctx.fillStyle = "rgba(236,235,243,0.92)";
        ctx.font = `600 ${Math.round(R * 0.15)}px ${font}`;
        const title = result.track.title.length > 22 ? `${result.track.title.slice(0, 21)}…` : result.track.title;
        ctx.fillText(title, cx, cy - R * 0.06);
        ctx.fillStyle = "rgba(182,180,198,0.75)";
        ctx.font = `500 ${Math.round(R * 0.09)}px ${font}`;
        ctx.fillText(result.track.artist ?? mmss(t), cx, cy + R * 0.16);
      }
      ctx.restore();

      // Event toast at the top.
      if (toast && showHud) {
        const age = (now - toast.born) / 1000;
        if (age > 2.6) toast = null;
        else {
          const a = age < 0.25 ? age / 0.25 : age > 2 ? (2.6 - age) / 0.6 : 1;
          ctx.textAlign = "center";
          ctx.font = `600 ${Math.max(11, Math.round(S * 0.026))}px ${font}`;
          ctx.fillStyle = `rgba(255,79,168,${a})`;
          ctx.fillText(toast.text.toUpperCase(), cx, Math.max(18, cy - orbitR - 30));
        }
      }

      if (flash > 0.02) {
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = `hsla(${baseHue},100%,80%,${flash * 0.14})`;
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = "source-over";
      }
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [model, result]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrap.current?.requestFullscreen?.();
  };

  const quick = result.analysis.mode === "quick";
  const sphere = style === "sphere";
  const sphereColour = useMemo<SphereColour>(() => {
    const ncs = new THREE.Color("#39ff5a");
    const c = new THREE.Color();
    return {
      at: (t) => {
        if (sphereTint === "ncs") return ncs;
        // The timeline is interpolated between windows, so the colour already glides.
        return c.setHSL(valenceHue(at(model.times, model.valence, t)) / 360, 0.95, 0.58);
      },
    };
  }, [model, sphereTint]);
  const energyAt = useMemo(() => (t: number) => at(model.times, model.energy, t) / 100, [model]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Segmented
          label="Visualiser style"
          value={style}
          onChange={setStyle}
          options={[
            { id: "emotion", label: "Emotion", title: "Colour, reach, glow and pulse follow the analysis" },
            { id: "classic", label: "Classic", title: "Spectrum only, fixed colours" },
            { id: "sphere", label: "NCS sphere", title: "A 3D sphere of glowing dots that ripples with the music" },
          ]}
        />
        {sphere ? (
          <Segmented
            size="sm"
            label="Sphere colour"
            value={sphereTint}
            onChange={setSphereTint}
            options={[
              { id: "ncs", label: "NCS green" },
              { id: "emotion", label: "Emotion colour", title: "Follows the valence timeline" },
            ]}
          />
        ) : (
          <>
            <Toggle checked={particlesOn} onChange={setParticlesOn} label="Particles" />
            <Toggle checked={hud} onChange={setHud} label="Mood labels" />
          </>
        )}
        <div className="ml-auto">
          <IconButton label={fullscreen ? "Exit full screen" : "Full screen"} onClick={toggleFullscreen}>
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </IconButton>
        </div>
      </div>

      <div
        ref={wrap}
        className={
          fullscreen
            ? "relative h-screen w-screen overflow-hidden bg-[#07060c]"
            : "relative aspect-[16/10] max-h-[72vh] min-h-[320px] w-full overflow-hidden rounded-lg border border-line bg-[#07060c]"
        }
        onDoubleClick={toggleFullscreen}
      >
        {sphere && (
          <div
            className="absolute inset-0 cursor-pointer"
            role="img"
            aria-label={`3D sphere visualiser for ${result.track.title}, rippling with the live audio`}
            onClick={() => active && usePlayer.getState().toggle()}
          >
            <NcsSphere trackId={result.id} colour={sphereColour} energyAt={energyAt} />
          </div>
        )}
        <canvas
          ref={canvas}
          className={sphere ? "hidden" : "absolute inset-0 block cursor-pointer"}
          role="img"
          aria-label={`Circular visualiser for ${result.track.title}: spectrum ring coloured by the track's emotional timeline`}
          onClick={() => {
            const p = usePlayer.getState();
            if (active) p.toggle();
          }}
        />
        {!playing && (
          <button
            onClick={() => active && usePlayer.getState().play()}
            className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line-2 bg-panel/80 px-3.5 py-1.5 text-[12px] text-ink-2 backdrop-blur hover:text-ink"
          >
            <Play size={13} fill="currentColor" /> {active ? "Press play to bring it to life" : "Load this track in the player"}
          </button>
        )}
        {playing && fullscreen && (
          <button
            onClick={() => usePlayer.getState().pause()}
            aria-label="Pause"
            className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full border border-line-2 bg-panel/70 p-2 text-ink-2 opacity-0 transition-opacity hover:opacity-100 focus:opacity-100"
          >
            <Pause size={14} fill="currentColor" />
          </button>
        )}
      </div>

      <dl className="grid gap-x-6 gap-y-1.5 text-[12px] leading-snug text-ink-3 sm:grid-cols-2 lg:grid-cols-3">
        {(sphere
          ? [
              ["Dots", "about 18,000 points on a sphere, pushed outwards by layered noise"],
              ["Large ripples", "bass (30–160 Hz) from the live audio"],
              ["Fine texture", "mids (0.25–2 kHz) and highs (4–12 kHz)"],
              ["Swell", "kick-drum transients"],
              ["Spin", "energy from the analysis timeline"],
              ["Colour", sphereTint === "ncs" ? "NCS green" : "valence at this moment: blue = dark, magenta = mixed, gold = bright"],
            ]
          : [
              ["Bars", "live spectrum from the player, 32 Hz – 15 kHz, mirrored"],
              ["Colour", "valence at this moment: blue = dark, magenta = mixed, gold = bright"],
              ["Reach", "energy: calm passages pull the ring in, loud ones let it fly"],
              ["Glow & colour spread", "emotional intensity"],
              ["Pulse", "kick drum (live) plus the beat grid, scaled by danceability"],
              ["Wobble", "tonal tension, relative to the rest of the track"],
              ["Particles", "burst on beats; colour = the dominant mood family"],
              ["Outer orbit", "the whole track's intensity, coloured by valence, with the playhead"],
              [
                "Shockwaves",
                quick ? "section changes and events (run Deep analysis to detect them)" : "detected events and section changes",
              ],
            ]
        ).map(([k, v]) => (
          <div key={k} className="flex gap-2">
            <dt className="shrink-0 font-medium text-ink-2">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
