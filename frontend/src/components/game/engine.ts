import { getAnalyser, getAudio, usePlayer } from "@/lib/player";
import { NOTE, PH, PW, REF_FPS, SPIKE_H, type Level, type MoodGroup, type Tunnel, type Vehicle } from "@/lib/game/level";
import { nearby, newBody, press, release, rescueSpot, setVehicle, step, tunnelAt, type Body } from "@/lib/game/physics";
import { Bands } from "@/lib/game/bands";
import type { Theme } from "@/lib/game/theme";
import { Synth } from "@/lib/game/synth";
import { Backdrop } from "./backdrop";

/*
  Resonance Run engine: canvas, input, physics, rules and drawing. React only shows the menus.

  Song time comes from the music player's <audio> element (smoothed between currentTime
  updates). The runner moves through the level at song time, so x = seconds; the physics runs in
  fixed 1/240 s steps and applies each key press at its own timestamp. Portals switch the
  vehicle (cube, robot, ship, UFO, wave, ball, spider) and gravity, as the level generator placed
  them from the music.
*/

export type Judge = "perfect" | "great" | "good";

export interface Plant {
  t: number;
  hue: number;
  size: number;
  group: MoodGroup;
}

export interface SongStats {
  id: string;
  title: string;
  world: string;
  score: number;
  maxCombo: number;
  failed: boolean;
  progress: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  moves: [number, number];
  crashes: number;
  echo: [number, number];
  stars: [number, number];
  vehicles: Vehicle[];
  constellation: boolean;
  meanErrMs: number | null;
  plants: Plant[];
  duration: number;
  keyName: string;
  bpm: number;
  scores: Level["scores"];
  ridge: Level["ridge"];
}

export interface BridgeSpec {
  title: string;
  bpm: number;
  keyName: string;
  matchLabel: string;
  matchTier: "perfect" | "compatible" | "clash";
}

export interface EngineCallbacks {
  onSongEnd: (s: SongStats) => void;
  onBridgeEnd: (bonus: number, accuracy: number) => void;
}

export const VEHICLE_INFO: Record<Vehicle, { label: string; hint: string; hue: number }> = {
  cube: { label: "CUBE", hint: "press to jump · hold at the top to glide", hue: 190 },
  robot: { label: "ROBOT", hint: "hold longer to jump higher", hue: 140 },
  ship: { label: "SHIP", hint: "hold to rise · release to fall", hue: 330 },
  ufo: { label: "UFO", hint: "tap to flap upward, even in the air", hue: 280 },
  wave: { label: "WAVE", hint: "hold to go up · release to go down", hue: 45 },
  ball: { label: "BALL", hint: "tap to flip gravity", hue: 15 },
  spider: { label: "SPIDER", hint: "tap to teleport to the other side", hue: 95 },
};

const MOVE_WIN = { perfect: 0.05, great: 0.1, good: 0.18 };
const TAP_WIN = { perfect: 0.045, great: 0.09, good: 0.14 };
const PAD_HUE = [188, 258, 320, 38];
const LANE_KEYS = ["D", "F", "J", "K"];
const GROUP_HUE: Record<MoodGroup, number> = { Positive: 42, Negative: 225, Energy: 335, Atmospheric: 176 };
const CORRIDOR: Vehicle[] = ["ship", "wave", "ufo", "ball", "spider"];
const DT = 1 / 240;

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  decay: number;
  size: number;
  hue: number;
  sat: number;
  grav: number;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  color: string;
  born: number;
  size: number;
}

export class Engine {
  private c: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private box: HTMLElement;
  private cb: EngineCallbacks;
  private W = 0;
  private H = 0;
  private raf = 0;
  private ro: ResizeObserver;
  private sans: string;
  private mono: string;
  private reduceMotion: boolean;
  readonly synth = new Synth();
  private bands = new Bands();
  private backdrop: Backdrop | null = null;
  private theme: Theme | null = null;

  offsetMs = 0;
  noFail = false;
  bonusMult = 1;

  private stage: "idle" | "song" | "bridge" | "over" = "idle";
  private L: Level | null = null;
  private now = 0;
  private clock = { media: -1, perf: 0 };

  // song state
  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private resonance = 100;
  private counts = { perfect: 0, great: 0, good: 0, miss: 0 };
  private tally = { moves: [0, 0], echo: [0, 0], stars: [0, 0] } as Record<string, [number, number]>;
  private crashes = 0;
  private errors: number[] = [];
  private body: Body = newBody();
  private simX = 0;
  private events: { t: number; down: boolean }[] = [];
  private buffered: number | null = null;
  private holdingSim = false;
  private invulnUntil = 0;
  private autoUntil = 0;
  private floatUntil = 0;
  private portalIdx = 0;
  private dropIdx = 0;
  private actionIdx = 0;
  private activeHold: Level["actions"][number] | null = null;
  private padFlash = [0, 0, 0, 0];
  private claimed = new Set<number>();
  private constellationDone = false;
  private plants: Plant[] = [];
  private vehicles = new Set<Vehicle>();
  private pointerMap = new Map<number, number>();

  // view state
  private camY = 0;
  private pxs = 260;
  private speed = 1;
  private scroll = 0;
  private lastFrame = 0;
  private fx = 0.3;
  private hue = 280;
  private beatIdx = 0;
  private beatPulse = 0;
  private peakIdx = 0;
  private climax = 0;
  private flash = 0;
  private shake = 0;
  private hurt = 0;
  private spin = 0;
  private squash = 0;
  private skyRot = 0;
  private morph = 0;
  private trail: { x: number; y: number }[] = [];
  private particles: Particle[] = [];
  private shocks: { x: number; y: number; r: number; a: number; hue: number; w: number }[] = [];
  private popups: Popup[] = [];
  private banner: { text: string; sub: string; born: number; hue: number } | null = null;
  private lastSeg: string | null = null;
  private chroma = new Float32Array(12);

  private bridge: { spec: BridgeSpec; start: number; ibi: number; clicks: number; taps: number[]; errs: number[] } | null = null;

  constructor(canvas: HTMLCanvasElement, box: HTMLElement, cb: EngineCallbacks) {
    this.c = canvas;
    this.box = box;
    this.cb = cb;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D is not available");
    this.ctx = ctx;
    const cs = getComputedStyle(document.body);
    this.sans = cs.getPropertyValue("--font-sans").trim() || "system-ui, sans-serif";
    this.mono = cs.getPropertyValue("--font-mono").trim() || "ui-monospace, monospace";
    this.reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.resize();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(box);
    window.addEventListener("keydown", this.onKeyDown, { capture: true });
    window.addEventListener("keyup", this.onKeyUp, { capture: true });
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    window.removeEventListener("keydown", this.onKeyDown, { capture: true });
    window.removeEventListener("keyup", this.onKeyUp, { capture: true });
    this.c.removeEventListener("pointerdown", this.onPointerDown);
    this.c.removeEventListener("pointerup", this.onPointerUp);
    this.c.removeEventListener("pointercancel", this.onPointerUp);
    this.synth.close();
  }

  get running() {
    return this.stage === "song" || this.stage === "bridge";
  }

  /** Show a level's world behind the menu before play starts. */
  preview(level: Level, theme: Theme) {
    if (this.running) return;
    this.L = level;
    this.setTheme(theme);
    this.stage = "idle";
  }

  private setTheme(theme: Theme) {
    if (this.theme !== theme) {
      this.theme = theme;
      this.backdrop = new Backdrop(theme);
    }
  }

  startSong(level: Level, theme: Theme, bonusMult = 1) {
    this.L = level;
    this.setTheme(theme);
    this.bonusMult = bonusMult;
    this.stage = "song";
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.resonance = 100;
    this.counts = { perfect: 0, great: 0, good: 0, miss: 0 };
    this.tally = { moves: [0, 0], echo: [0, 0], stars: [0, 0] };
    this.crashes = 0;
    this.errors = [];
    this.body = newBody(0, "cube");
    this.simX = 0;
    this.events = [];
    this.buffered = null;
    this.holdingSim = false;
    this.invulnUntil = 0;
    this.autoUntil = 0;
    this.floatUntil = 0;
    this.portalIdx = 0;
    this.dropIdx = 0;
    this.actionIdx = 0;
    this.activeHold = null;
    this.claimed = new Set();
    this.constellationDone = false;
    this.plants = [];
    this.vehicles = new Set(["cube"]);
    this.particles = [];
    this.shocks = [];
    this.popups = [];
    this.trail = [];
    this.beatIdx = 0;
    this.peakIdx = 0;
    this.climax = 0;
    this.camY = 0;
    this.lastSeg = null;
    this.clock = { media: -1, perf: 0 };
    this.skyRot = this.skyAngleFor(level.tonic);
    this.synth.ensure();
  }

  startBridge(spec: BridgeSpec) {
    this.stage = "bridge";
    this.bridge = { spec, start: performance.now() / 1000 + 0.6, ibi: 60 / clamp(spec.bpm, 60, 200), clicks: 0, taps: [], errs: [] };
    this.synth.ensure();
  }

  stop() {
    this.stage = "idle";
    this.bridge = null;
  }

  // -------------------------------------------------------------------------------------------
  // clock & input
  // -------------------------------------------------------------------------------------------

  private mediaTime(stamp: number) {
    const a = getAudio();
    if (a.paused) return a.currentTime;
    if (a.currentTime !== this.clock.media) {
      this.clock.media = a.currentTime;
      this.clock.perf = performance.now();
    }
    return this.clock.media + ((stamp - this.clock.perf) / 1000) * (a.playbackRate || 1);
  }
  private songTime(stamp: number) {
    return this.mediaTime(stamp) - this.offsetMs / 1000;
  }

  private isTyping(e: KeyboardEvent) {
    const el = e.target as HTMLElement | null;
    return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (!this.running || this.isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    const code = e.code;
    const pad = ["KeyD", "KeyF", "KeyJ", "KeyK"].indexOf(code);
    const action = code === "Space" || code === "ArrowUp" || code === "KeyW";
    if (!(action || pad >= 0 || ["Escape", "ArrowLeft", "ArrowRight", "Home", "KeyL"].includes(code))) return;
    e.preventDefault();
    e.stopImmediatePropagation(); // keep the transport bar from seeking or pausing
    if (e.repeat) return;
    if (code === "Escape") {
      if (this.stage === "song") usePlayer.getState().toggle();
    } else if (action) this.actionDown(e.timeStamp);
    else if (pad >= 0) this.padDown(pad, e.timeStamp);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    if (!this.running || this.isTyping(e)) return;
    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.actionUp(e.timeStamp);
    }
  };

  private onPointerDown = (e: PointerEvent) => {
    if (!this.running || e.button > 0) return;
    e.preventDefault();
    this.c.setPointerCapture(e.pointerId);
    const rect = this.c.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (this.stage === "song" && this.L?.segmentAt(this.now).mode === "echo") {
      const pg = this.padGeom();
      const pad = Math.floor((x - pg.x0) / pg.w);
      if (pad >= 0 && pad < 4 && Math.abs(y - pg.y) < pg.w * 0.6) {
        this.pointerMap.set(e.pointerId, pad);
        this.padDown(pad, e.timeStamp);
        return;
      }
    }
    this.pointerMap.set(e.pointerId, -1);
    this.actionDown(e.timeStamp);
  };

  private onPointerUp = (e: PointerEvent) => {
    const m = this.pointerMap.get(e.pointerId);
    this.pointerMap.delete(e.pointerId);
    if (m === -1 && this.running) this.actionUp(e.timeStamp);
  };

  private actionDown(stamp: number) {
    if (this.stage === "bridge") return this.bridgeTap(stamp);
    const L = this.L;
    if (!L || this.stage !== "song") return;
    if (getAudio().paused) {
      usePlayer.getState().play();
      return;
    }
    const t = this.songTime(stamp);
    this.events.push({ t, down: true });
    this.judgePress(t);
  }

  private actionUp(stamp: number) {
    if (this.stage !== "song") return;
    const t = this.songTime(stamp);
    this.events.push({ t, down: false });
    const a = this.activeHold;
    if (a) {
      this.activeHold = null;
      if (t - a.release > -0.15) {
        this.score += Math.round(150 * this.mult());
        this.popup(this.playerX, this.sy(this.body.y) - 50, "GLIDE", "#fab219", 16);
      }
    }
  }

  /** Grade a press against the planned move nearest in time. */
  private judgePress(t: number) {
    const L = this.L!;
    let best: Level["actions"][number] | null = null;
    for (let i = this.actionIdx; i < L.actions.length; i++) {
      const a = L.actions[i];
      if (a.t > t + MOVE_WIN.good) break;
      if (a.judged || Math.abs(a.t - t) > MOVE_WIN.good) continue;
      if (!best || Math.abs(a.t - t) < Math.abs(best.t - t)) best = a;
    }
    if (!best) return;
    best.judged = true;
    const err = t - best.t;
    this.errors.push(err);
    this.tally.moves[0]++;
    this.tally.moves[1]++;
    const j: Judge = Math.abs(err) <= MOVE_WIN.perfect ? "perfect" : Math.abs(err) <= MOVE_WIN.great ? "great" : "good";
    if (best.kind === "hold") this.activeHold = best;
    this.award(j, 100, this.playerX, this.sy(this.body.y) - 30, this.hue, j !== "perfect");
  }

  private padDown(pad: number, stamp: number) {
    if (this.stage === "bridge") return this.bridgeTap(stamp);
    const L = this.L;
    if (!L || this.stage !== "song") return;
    const t = this.songTime(stamp);
    this.padFlash[pad] = Math.max(this.padFlash[pad], 0.7);
    const resp = L.echo.find((n) => !n.call && !n.done && Math.abs(t - n.at) <= TAP_WIN.good);
    this.synth.note(L.segmentAt(t).lanes[pad] ?? 0, resp ? 0.22 : 0.12);
    if (!resp) return;
    resp.done = true;
    this.tally.echo[1]++;
    const pg = this.padGeom();
    const x = pg.x0 + pg.w * (pad + 0.5);
    if (resp.pad === pad) {
      resp.ok = true;
      this.tally.echo[0]++;
      this.errors.push(t - resp.at);
      const a = Math.abs(t - resp.at);
      this.award(a <= TAP_WIN.perfect ? "perfect" : a <= TAP_WIN.great ? "great" : "good", 150, x, pg.y, PAD_HUE[pad]);
    } else this.miss(5, "WRONG PAD", x, pg.y - 60);
  }

  // -------------------------------------------------------------------------------------------
  // rules
  // -------------------------------------------------------------------------------------------

  private mult() {
    return (1 + Math.min(this.combo, 60) / 20) * this.bonusMult;
  }

  private award(j: Judge, base: number, x: number, y: number, hue: number, quiet = false) {
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.counts[j]++;
    const k = j === "perfect" ? 1 : j === "great" ? 0.7 : 0.4;
    this.score += Math.round(base * k * this.mult());
    this.resonance = Math.min(100, this.resonance + (j === "good" ? 0.5 : 1.2));
    if (!quiet) this.popup(x, y - 24, j.toUpperCase(), j === "perfect" ? "#3fd8f0" : j === "great" ? "#8b6cff" : "#ecebf3", 14);
    this.burst(x, y, (8 + 14 * k) * (0.5 + this.fx), 2 + 3 * k, hue);
    this.plant(j);
  }

  private miss(damage: number, text: string, x: number, y: number) {
    this.combo = 0;
    this.counts.miss++;
    this.resonance -= damage;
    this.hurt = 1;
    this.popup(x, y, text, "#ec835a", 16);
    if (!this.reduceMotion) this.shake = Math.max(this.shake, 7);
    this.synth.thud();
    if (this.resonance <= 0) {
      this.resonance = 0;
      if (!this.noFail) this.fail();
    }
  }

  private plant(j: Judge | "bloom") {
    const L = this.L;
    if (!L) return;
    const group = L.groupAt(this.now);
    this.plants.push({
      t: this.now,
      hue: GROUP_HUE[group] + (Math.random() - 0.5) * 30,
      size: j === "bloom" ? 1.8 : j === "perfect" ? 1.2 : j === "great" ? 0.95 : 0.7,
      group,
    });
  }

  private fail() {
    this.stage = "over";
    usePlayer.getState().pause();
    this.cb.onSongEnd(this.collect(true));
  }

  private collect(failed: boolean): SongStats {
    const L = this.L!;
    const errs = this.errors.filter((e) => Math.abs(e) < 0.3);
    return {
      id: L.id,
      title: L.title,
      world: this.theme?.label ?? "",
      score: this.score,
      maxCombo: this.maxCombo,
      failed,
      progress: clamp(this.now / L.duration),
      ...this.counts,
      moves: this.tally.moves,
      crashes: this.crashes,
      echo: this.tally.echo,
      stars: this.tally.stars,
      vehicles: [...this.vehicles],
      constellation: this.constellationDone,
      meanErrMs: errs.length >= 4 ? Math.round((errs.reduce((a, b) => a + b, 0) / errs.length) * 1000) : null,
      plants: this.plants,
      duration: L.duration,
      keyName: L.keyName,
      bpm: L.bpm,
      scores: L.scores,
      ridge: L.ridge,
    };
  }

  private refAt(x: number) {
    const L = this.L!;
    const i = Math.round(x * REF_FPS);
    const y = L.refY[i];
    return Number.isFinite(y) ? { y, g: (L.refG[i] as 1 | -1) || 1 } : null;
  }

  /** Portals the runner passes: vehicle and gravity changes, with a flash scaled by the music. */
  private applyPortals(x: number) {
    const L = this.L!;
    while (this.portalIdx < L.portals.length && L.portals[this.portalIdx].x <= x) {
      const p = L.portals[this.portalIdx++];
      if (x - p.x > 0.5) continue;
      const px = this.playerX;
      const py = this.sy(this.body.y);
      if (p.kind === "gravity") {
        if (this.body.gdir !== p.gdir) {
          this.body.gdir = p.gdir;
          this.body.grounded = false;
          this.shocks.push({ x: px, y: py, r: 8, a: 0.8, hue: p.gdir === -1 ? 50 : 200, w: 4 });
          this.banner = { text: p.gdir === -1 ? "GRAVITY ↑" : "GRAVITY ↓", sub: "the key shifts; the world turns over", born: performance.now(), hue: 50 };
        }
        continue;
      }
      if (this.body.mode === p.kind) continue;
      setVehicle(this.body, p.kind);
      this.vehicles.add(p.kind);
      this.morph = 1;
      const info = VEHICLE_INFO[p.kind];
      this.shocks.push({ x: px, y: py, r: 10, a: 1, hue: info.hue, w: 6 });
      this.burst(px, py, 40 + 60 * this.fx, 4 + 3 * this.fx, info.hue);
      this.flash = Math.max(this.flash, 0.25 + 0.3 * this.fx);
      if (p.kind !== "cube" || x > 1) this.banner = { text: info.label, sub: info.hint, born: performance.now(), hue: info.hue };
    }
  }

  /** Physics in fixed steps up to song time t, applying presses at their own timestamps. */
  private simulate(t: number) {
    const L = this.L!;
    if (t < this.simX - 0.5 || t - this.simX > 0.6) {
      // Seek or stall: put the runner on the reference path or the terrain at t.
      this.portalIdx = 0;
      this.applyPortals(t);
      const ref = this.refAt(t);
      const spot = ref ? { y: ref.y, until: t } : rescueSpot(L, t, null);
      Object.assign(this.body, { y: spot.y, vy: 0, grounded: false });
      this.floatUntil = spot.until;
      this.simX = t;
      this.events = [];
      this.buffered = null;
      return;
    }
    this.events.sort((a, b) => a.t - b.t);
    const near = nearby(L, this.simX - 0.6, t + 0.6);
    while (this.simX < t) {
      const x = Math.min(t, this.simX + DT);
      this.applyPortals(x);
      while (this.events.length && this.events[0].t <= x) {
        const ev = this.events.shift()!;
        this.holdingSim = ev.down;
        if (ev.down) this.buffered = ev.t;
        else release(this.body, x);
      }
      // A press acts at once, or (for vehicles that need a surface) as soon as one is touched.
      if (this.buffered !== null && x >= this.floatUntil) {
        const fy = this.sy(this.body.y);
        const r = press(this.body, L, near, x);
        if (r) {
          this.buffered = null;
          this.squash = -0.25;
          if (r === "teleport") {
            const ty = this.sy(this.body.y);
            for (let k = 0; k < 14; k++) this.particles.push({ x: this.playerX, y: lerp(fy, ty, k / 13), vx: (Math.random() - 0.5) * 2, vy: 0, life: 0.8, decay: 0.05, size: 2, hue: VEHICLE_INFO.spider.hue, sat: 90, grav: 0 });
          }
        } else if (x - this.buffered > 0.12 || this.body.mode === "ship" || this.body.mode === "wave") this.buffered = null;
      }
      const dt = x - this.simX;
      this.simX = x;
      if (x < this.floatUntil) {
        this.body.x = x;
        continue;
      }
      // After a crash in a corridor, autopilot along the reference path for a moment.
      if (x < this.autoUntil) {
        const ref = this.refAt(x);
        if (ref) {
          this.body.x = x;
          this.body.vy = (ref.y - this.body.y) / dt;
          this.body.y = ref.y;
          this.body.gdir = ref.g;
          continue;
        }
      }
      const wasAir = !this.body.grounded;
      const ev = step(this.body, L, near, x, dt, this.holdingSim, x < this.invulnUntil);
      if (ev.landed && wasAir && !CORRIDOR.includes(this.body.mode)) {
        this.squash = 0.35;
        this.burst(this.playerX, this.sy(this.body.y), 6 + 14 * this.fx, 1.5 + 2 * this.fx, this.theme?.hue2 ?? this.hue, 70, 0.08);
      }
      if ((ev.crash || ev.spike || ev.pit) && x >= this.invulnUntil) {
        this.crashes++;
        const px = this.playerX;
        const py = this.sy(this.body.y);
        this.burst(px, py, 40, 5, 15, 40, 0.15);
        this.miss(ev.pit ? 14 : ev.crash ? 12 : 10, ev.pit ? "FELL" : ev.crash ? "CRASH" : "SPIKED", px, py - 40);
        this.invulnUntil = x + 0.8;
        const ref = this.refAt(x);
        if (ref) {
          this.autoUntil = x + 0.45;
          Object.assign(this.body, { y: ref.y, vy: 0, gdir: ref.g, grounded: false });
        } else if (ev.crash || ev.pit) {
          const blk = ev.crash && "kind" in ev.crash ? ev.crash : null;
          const spot = rescueSpot(L, x, blk);
          Object.assign(this.body, { y: spot.y, vy: 0, grounded: spot.until <= x, gdir: 1 });
          this.floatUntil = spot.until;
        }
      }
    }
  }

  private updateSong(t: number) {
    const L = this.L!;
    this.simulate(t);
    // Moves that passed without a press.
    while (this.actionIdx < L.actions.length && L.actions[this.actionIdx].t < t - MOVE_WIN.good) {
      const a = L.actions[this.actionIdx++];
      if (!a.judged) {
        a.judged = true;
        this.tally.moves[1]++;
        this.combo = 0;
      }
    }
    // Stars and beat orbs: caught when the runner touches them.
    let passed = 0;
    for (const s of L.stars) {
      if (s.x > t + 0.1) break;
      if (s.x < t) passed++;
      if (s.got || s.x < t - 0.1) continue;
      if (Math.abs(s.x - this.body.x) < PW / 2 + 0.05 && this.body.y + PH > s.y - 0.16 && this.body.y < s.y + 0.16) {
        s.got = true;
        this.tally.stars[0]++;
        this.score += Math.round(150 * this.mult());
        this.combo++;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.claimed.add(s.pc);
        this.synth.note(s.pc, 0.14);
        const x = this.sx(s.x);
        const y = this.sy(s.y);
        this.burst(x, y, 14 + 10 * this.fx, 3, 48, 95);
        this.popup(x, y - 22, NOTE[s.pc], "#fab219", 14);
        if (!this.constellationDone && L.scale.every((pc) => this.claimed.has(pc))) {
          this.constellationDone = true;
          this.score += Math.round(2500 * this.bonusMult);
          this.banner = { text: "CONSTELLATION COMPLETE", sub: `every note of ${L.keyName} caught · +2500`, born: performance.now(), hue: 45 };
          this.flash = 0.6;
          this.synth.sparkle();
        }
      }
    }
    this.tally.stars[1] = passed;
    // Echo calls play themselves; unanswered responses are misses.
    for (const n of L.echo) {
      if (n.done || n.at > t + 0.2) continue;
      if (n.call && t >= n.at) {
        n.done = true;
        this.synth.note(L.segmentAt(n.at).lanes[n.pad] ?? 0);
        this.padFlash[n.pad] = 1;
      } else if (!n.call && t > n.at + TAP_WIN.good) {
        n.done = true;
        this.tally.echo[1]++;
        const pg = this.padGeom();
        this.miss(5, "MISS", pg.x0 + pg.w * (n.pad + 0.5), pg.y - 60);
      }
    }
    // Drops: the biggest visual moment, usually where a portal changes the vehicle.
    while (this.dropIdx < L.drops.length && L.drops[this.dropIdx].time <= t) {
      const d = L.drops[this.dropIdx++];
      if (t - d.time > 0.5) continue;
      const px = this.playerX;
      const py = this.sy(this.body.y);
      const power = 0.6 + d.strength;
      this.burst(px, py, 140 + 200 * power, 4 + 8 * power, this.hue);
      this.burst(px, py, 60 * power, 3 + 5 * power, this.theme?.hue2 ?? 188, 95);
      this.shocks.push({ x: px, y: py, r: 20, a: 1, hue: this.hue, w: 10 * power });
      this.shocks.push({ x: this.W / 2, y: this.H / 2, r: 10, a: 0.7, hue: this.theme?.hue2 ?? 188, w: 5 });
      this.climax = 1;
      if (!this.reduceMotion) {
        this.flash = Math.max(this.flash, 0.5 + 0.4 * d.strength);
        this.shake = 8 + 12 * d.strength;
      }
      this.score += Math.round(300 * this.mult());
      this.plant("bloom");
      this.synth.sparkle();
      if (!this.banner || performance.now() - this.banner.born > 400) this.banner = { text: "DROP", sub: d.label, born: performance.now(), hue: 330 };
    }
    const seg = L.segmentAt(t + 2 * L.ibi);
    const key = `${seg.start}`;
    if (this.lastSeg !== key) {
      if (this.lastSeg !== null && seg.mode === "echo" && L.segmentAt(t).mode !== "echo")
        this.banner = { text: "ECHO", sub: "listen to the pads, then play it back on D F J K", born: performance.now(), hue: 258 };
      this.lastSeg = key;
    }
    if (getAudio().ended || (t >= L.duration - 0.05 && getAudio().paused)) {
      this.stage = "over";
      this.cb.onSongEnd(this.collect(false));
    }
  }

  // -------------------------------------------------------------------------------------------
  // bridge between songs: tap along to the next song's tempo
  // -------------------------------------------------------------------------------------------

  private bridgeTap(stamp: number) {
    const b = this.bridge;
    if (!b) return;
    const t = stamp / 1000 - b.start;
    const k = Math.round(t / b.ibi);
    if (k < 4 || k > 11 || b.taps.includes(k)) return;
    const err = t - k * b.ibi;
    b.taps.push(k);
    b.errs.push(err);
    const a = Math.abs(err);
    const label = a <= 0.04 ? "PERFECT" : a <= 0.08 ? "GREAT" : a <= 0.14 ? "GOOD" : "OFF";
    this.popup(this.W / 2, this.H * 0.62, label, a <= 0.04 ? "#3fd8f0" : a <= 0.08 ? "#8b6cff" : a <= 0.14 ? "#ecebf3" : "#ec835a", 20);
    this.burst(this.W / 2, this.H * 0.42, a <= 0.08 ? 30 : 10, 3, 188);
  }

  private updateBridge(nowS: number) {
    const b = this.bridge!;
    const t = nowS - b.start;
    while (b.clicks <= 12 && t >= b.clicks * b.ibi) {
      if (b.clicks < 12) this.synth.click(b.clicks % 4 === 0);
      this.beatPulse = 1;
      b.clicks++;
    }
    if (t > 12.3 * b.ibi) {
      const good = b.errs.filter((e) => Math.abs(e) <= 0.14);
      const accuracy = good.length / 8;
      const bonus = Math.round(good.reduce((s, e) => s + (Math.abs(e) <= 0.04 ? 250 : Math.abs(e) <= 0.08 ? 160 : 80), 0));
      this.stage = "idle";
      this.bridge = null;
      this.cb.onBridgeEnd(bonus, accuracy);
    }
  }

  // -------------------------------------------------------------------------------------------
  // geometry
  // -------------------------------------------------------------------------------------------

  private resize() {
    const rect = this.box.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = Math.max(320, rect.width);
    this.H = Math.max(260, rect.height);
    this.c.width = Math.round(this.W * dpr);
    this.c.height = Math.round(this.H * dpr);
    this.c.style.width = `${this.W}px`;
    this.c.style.height = `${this.H}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private get playerX() {
    return this.W * 0.28;
  }
  /** Pixels per jump unit. */
  private get U() {
    return this.H * 0.16;
  }
  private get baseY() {
    return this.H * 0.68;
  }
  private sx(x: number) {
    return this.playerX + (x - this.now) * this.pxs;
  }
  private sy(y: number) {
    return this.baseY - (y - this.camY) * this.U;
  }
  private padGeom() {
    const w = clamp(this.W * 0.1, 56, 104);
    return { x0: this.W / 2 - 2 * w, w, y: this.H * 0.86 };
  }
  private skyAngleFor(tonic: number) {
    return -(((tonic * 7) % 12) / 12) * Math.PI * 2;
  }

  // -------------------------------------------------------------------------------------------
  // effects
  // -------------------------------------------------------------------------------------------

  private burst(x: number, y: number, n: number, speed: number, hue: number, sat = 90, grav = 0) {
    const count = Math.round(n * (this.reduceMotion ? 0.3 : 1));
    for (let k = 0; k < count && this.particles.length < 1100; k++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.3 + Math.random());
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: 1,
        decay: 0.012 + Math.random() * 0.022,
        size: 1 + Math.random() * 2.6,
        hue: hue + (Math.random() - 0.5) * 40,
        sat,
        grav,
      });
    }
  }

  private popup(x: number, y: number, text: string, color: string, size: number) {
    this.popups.push({ x, y, text, color, born: performance.now(), size });
    if (this.popups.length > 10) this.popups.shift();
  }

  // -------------------------------------------------------------------------------------------
  // frame
  // -------------------------------------------------------------------------------------------

  private frame = (stamp: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const ctx = this.ctx;
    const { W, H } = this;
    const dtF = this.lastFrame ? Math.min(0.1, (stamp - this.lastFrame) / 1000) : 0.016;
    this.lastFrame = stamp;
    if (this.stage === "bridge" && this.bridge) {
      this.updateBridge(stamp / 1000);
      if (this.bridge) this.drawBridge(stamp);
      this.drawEffects(dtF);
      return;
    }
    const L = this.L;
    if (!L || !this.backdrop) {
      ctx.fillStyle = "#07060c";
      ctx.fillRect(0, 0, W, H);
      return;
    }
    const player = usePlayer.getState();
    const active = player.track?.id === L.id;
    const playing = active && player.playing;
    const t = this.stage === "idle" ? this.now + dtF * 0.4 : active ? this.songTime(stamp) : this.now;
    this.now = t;
    if (this.stage === "song" && active) this.updateSong(t);
    else if (this.stage === "idle") this.body.y = rescueSpot(L, t, null).y;

    // Music-driven view parameters.
    this.bands.update(playing ? getAnalyser() : null);
    this.fx = lerp(this.fx, clamp(L.fxAt(t) + 0.35 * this.climax), 0.05);
    this.climax *= 0.995;
    this.hue = lerp(this.hue, L.hueAt(t), 0.03);
    const span = L.spanAt(t);
    // A fixed number of beats on screen (spacing follows the tempo); spans set the speed.
    const k0 = Math.max(1, Math.min(L.beats.length - 1, this.beatIdx));
    const localIbi = L.beats.length > 2 ? clamp(L.beats[k0] - L.beats[k0 - 1], L.ibi * 0.7, L.ibi * 1.4) : L.ibi;
    this.speed = lerp(this.speed, span.speed, 0.03);
    this.pxs = lerp(this.pxs, (W / (7.5 * localIbi)) * this.speed, 0.04);
    this.scroll += this.pxs * dtF * (playing || this.stage === "idle" ? 1 : 0.1) * (this.stage === "idle" ? 0.4 : 1);
    // Camera: corridors are framed whole; on terrain the camera follows the runner.
    const corridor = CORRIDOR.includes(span.mode) && !span.echo && this.stage !== "idle";
    const camTarget = corridor
      ? span.base + span.band / 2 - 1.25
      : this.body.grounded
        ? this.body.y
        : this.body.gdir === -1
          ? Math.max(this.camY - 0.4, this.body.y - 1.2)
          : Math.min(this.camY + 0.4, this.body.y);
    this.camY = lerp(this.camY, clamp(camTarget, -1, 5), corridor ? 0.08 : 0.06);
    let tonic = L.tonic;
    for (const f of L.keyShifts) if (f.at <= t) tonic = f.tonic;
    this.skyRot = lerp(this.skyRot, this.skyAngleFor(tonic), 0.04);
    for (let i = 0; i < 4; i++) this.padFlash[i] *= 0.9;
    this.hurt *= 0.9;
    this.squash *= 0.8;
    this.morph *= 0.9;
    if (this.body.mode === "cube" || this.body.mode === "robot") {
      if (!this.body.grounded) this.spin += dtF * (Math.PI / Math.max(0.2, L.J)) * 1.1 * this.body.gdir;
      else this.spin = lerp(this.spin, Math.round(this.spin / (Math.PI / 2)) * (Math.PI / 2), 0.4);
    } else if (this.body.mode === "ball") this.spin += dtF * 9 * this.body.gdir;
    else this.spin = lerp(this.spin, 0, 0.2);
    const beats = L.beats;
    if (this.beatIdx > 0 && beats[this.beatIdx - 1] > t + 0.3) this.beatIdx = 0;
    while (this.beatIdx < beats.length && beats[this.beatIdx] <= t) {
      if (playing && t - beats[this.beatIdx] < 0.12) this.beatPulse = 1;
      this.beatIdx++;
    }
    this.beatPulse *= 0.86;
    if (this.peakIdx > 0 && L.peaks[this.peakIdx - 1] > t + 0.5) this.peakIdx = 0;
    while (this.peakIdx < L.peaks.length && L.peaks[this.peakIdx] <= t) {
      if (playing && t - L.peaks[this.peakIdx] < 0.3) {
        this.shocks.push({ x: W / 2, y: H * 0.4, r: 10, a: 0.8, hue: this.theme?.hue2 ?? 188, w: 6 });
        this.flash = Math.max(this.flash, 0.35);
        this.climax = Math.max(this.climax, 0.6);
      }
      this.peakIdx++;
    }
    if (!this.reduceMotion && this.bands.kick > 0.6 && this.fx > 0.55) this.shake = Math.max(this.shake, 3 * this.bands.kick * this.fx);

    ctx.save();
    if (this.shake > 0.3) ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    this.shake *= 0.86;
    this.backdrop.draw(ctx, W, H, {
      t,
      scroll: this.scroll,
      camY: this.camY * this.U,
      bass: this.bands.bass,
      mid: this.bands.mid,
      high: this.bands.high,
      kick: this.bands.kick,
      beat: this.beatPulse,
      fx: this.fx,
    });
    this.drawSky(t);
    const scrim = ctx.createLinearGradient(0, H * 0.25, 0, H);
    scrim.addColorStop(0, "rgba(5,4,10,0)");
    scrim.addColorStop(1, `rgba(5,4,10,${0.15 + 0.35 * (this.theme?.light ?? 0.3)})`);
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, W, H);
    this.drawGarden(t);
    this.drawWorld(t);
    if (this.stage !== "idle") this.drawPlayer();
    if (this.stage === "song" && (L.segmentAt(t + 0.6).mode === "echo" || L.segmentAt(t).mode === "echo")) this.drawEcho(t);
    ctx.restore();
    this.drawEffects(dtF);
    if (this.hurt > 0.05) {
      ctx.fillStyle = `rgba(236,131,90,${this.hurt * 0.16})`;
      ctx.fillRect(0, 0, W, H);
    }
    if (this.stage !== "idle") {
      this.drawHud(t);
      this.drawBanner();
    }
  };

  // -------------------------------------------------------------------------------------------
  // drawing
  // -------------------------------------------------------------------------------------------

  /** The 12 pitch classes on a circle of fifths: lit by the live chroma, joined when caught. */
  private drawSky(t: number) {
    const { ctx, W, H } = this;
    const L = this.L!;
    const has = L.chromaAt(t, this.chroma);
    const R = Math.min(W, H) * 0.075;
    const cx = W - R - 26;
    const cy = R + 62;
    const pos = (pc: number) => {
      const a = -Math.PI / 2 + ((pc * 7) % 12) * ((Math.PI * 2) / 12) + this.skyRot;
      return { x: cx + Math.cos(a) * R, y: cy + Math.sin(a) * R };
    };
    ctx.save();
    const claimed = L.scale.filter((pc) => this.claimed.has(pc));
    if (claimed.length > 1) {
      ctx.strokeStyle = this.constellationDone ? "rgba(250,178,25,0.8)" : "rgba(250,178,25,0.4)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      claimed.forEach((pc, i) => (i ? ctx.lineTo(pos(pc).x, pos(pc).y) : ctx.moveTo(pos(pc).x, pos(pc).y)));
      ctx.closePath();
      ctx.stroke();
    }
    for (let pc = 0; pc < 12; pc++) {
      const p = pos(pc);
      const v = has ? this.chroma[pc] : 0.3;
      const got = this.claimed.has(pc);
      ctx.fillStyle = got ? `rgba(250,178,25,${0.6 + 0.4 * v})` : `rgba(236,235,243,${0.15 + 0.7 * v})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.4 + 3.5 * v * v + (got ? 1.5 : 0), 0, Math.PI * 2);
      ctx.fill();
      if (L.scale.includes(pc) && !got) {
        ctx.strokeStyle = "rgba(236,235,243,0.2)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.font = `500 10px ${this.mono}`;
    ctx.fillStyle = "rgba(236,235,243,0.65)";
    ctx.textAlign = "center";
    ctx.fillText(`${claimed.length}/${L.scale.length} ${L.keyName}`, cx, cy + R + 16);
    ctx.restore();
  }

  private drawGarden(t: number) {
    const { ctx, W, H } = this;
    const bedY = H - 4;
    const pxs = W / 18;
    for (const p of this.plants) {
      const x = this.playerX + (p.t - t) * pxs;
      if (x < -20 || x > W + 20) continue;
      const age = clamp((t - p.t) / 0.6);
      const h = (8 + 18 * p.size) * (0.3 + 0.7 * age);
      ctx.strokeStyle = `hsla(${p.hue - 40},50%,50%,0.8)`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, bedY);
      ctx.quadraticCurveTo(x - 3, bedY - h * 0.5, x, bedY - h);
      ctx.stroke();
      ctx.fillStyle = `hsla(${p.hue},90%,65%,0.9)`;
      ctx.beginPath();
      ctx.arc(x, bedY - h, 2 + 1.6 * p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** A corridor: filled walls outside the floor and ceiling lines, glowing edges; hazard walls get teeth. */
  private drawTunnel(tn: Tunnel, t0: number, t1: number, glow: number) {
    const { ctx, W, H } = this;
    const th = this.theme!;
    const a = Math.max(tn.x0, t0);
    const b = Math.min(tn.x1, t1);
    if (b <= a) return;
    const step = Math.max(1 / REF_FPS, 3 / this.pxs);
    const xs: number[] = [];
    for (let x = a; x < b; x += step) xs.push(x);
    xs.push(b);
    for (const which of ["floor", "ceil"] as const) {
      const pts = xs.map((x) => ({ x: this.sx(x), y: this.sy(tunnelAt(tn, x, which)) }));
      const edgeY = which === "floor" ? H + 10 : -10;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, edgeY);
      for (const p of pts) ctx.lineTo(p.x, p.y);
      ctx.lineTo(pts[pts.length - 1].x, edgeY);
      ctx.closePath();
      ctx.fillStyle = th.fill;
      ctx.fill();
      const color = tn.hazard ? th.hazard : th.edge;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = tn.hazard ? `hsla(8,95%,60%,${0.12 * glow})` : `hsla(${th.hue2},95%,65%,${0.14 * glow})`;
      ctx.lineWidth = 3 + 9 * glow;
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 + 1.5 * this.fx;
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
      if (tn.hazard) {
        // Saw teeth along hazard walls.
        ctx.fillStyle = th.hazard;
        const dir = which === "floor" ? -1 : 1;
        ctx.beginPath();
        for (let i = 0; i < pts.length - 1; i += 2) {
          const p = pts[i];
          const q = pts[Math.min(pts.length - 1, i + 2)];
          if (p.x < -20 || p.x > W + 20) continue;
          ctx.moveTo(p.x, p.y);
          ctx.lineTo((p.x + q.x) / 2, (p.y + q.y) / 2 + dir * 7);
          ctx.lineTo(q.x, q.y);
        }
        ctx.fill();
      }
    }
  }

  private drawPortal(x: number, kind: Vehicle | "gravity", gdir: 1 | -1) {
    const { ctx } = this;
    const sx = this.sx(x);
    if (sx < -60 || sx > this.W + 60) return;
    const hue = kind === "gravity" ? (gdir === -1 ? 50 : 200) : VEHICLE_INFO[kind].hue;
    const cy = this.sy(this.camY + 1.3);
    const rh = this.U * 1.5;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const g = ctx.createRadialGradient(sx, cy, 0, sx, cy, rh * 1.3);
    g.addColorStop(0, `hsla(${hue},95%,65%,${0.25 + 0.2 * this.beatPulse})`);
    g.addColorStop(1, `hsla(${hue},95%,60%,0)`);
    ctx.fillStyle = g;
    ctx.fillRect(sx - rh * 1.3, cy - rh * 1.3, rh * 2.6, rh * 2.6);
    ctx.restore();
    ctx.strokeStyle = `hsl(${hue},95%,65%)`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(sx, cy, 13, rh, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(sx, cy, 7, rh * 0.85, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = `800 11px ${this.sans}`;
    ctx.fillStyle = `hsl(${hue},95%,75%)`;
    ctx.textAlign = "center";
    ctx.fillText(kind === "gravity" ? (gdir === -1 ? "GRAVITY ↑" : "GRAVITY ↓") : VEHICLE_INFO[kind].label, sx, cy - rh - 10);
  }

  private drawWorld(t: number) {
    const { ctx, W, H } = this;
    const L = this.L!;
    const th = this.theme!;
    const t0 = t - this.playerX / this.pxs - 0.3;
    const t1 = t + (W - this.playerX) / this.pxs + 0.3;
    const glow = 0.2 + 0.8 * this.fx * (0.4 + 0.6 * this.bands.bass) + 0.3 * this.beatPulse * this.fx;
    const edgeW = 2 + 1.5 * this.fx;

    for (const f of L.keyShifts) {
      const x = this.sx(f.at);
      if (x < -40 || x > W + 40) continue;
      ctx.font = `600 10px ${this.sans}`;
      ctx.fillStyle = `hsla(${th.hue2},90%,75%,0.8)`;
      ctx.textAlign = "center";
      ctx.fillText(`KEY → ${NOTE[f.tonic]}`, x, 54);
    }
    for (const tn of L.tunnels) if (tn.x1 > t0 && tn.x0 < t1) this.drawTunnel(tn, t0, t1, glow);

    // Blocks: bodies, then additive glow on the edges, then crisp edges.
    const vis = L.blocks.filter((k) => k.x1 > t0 && k.x0 < t1);
    const span = (k: (typeof vis)[number]) => {
      const x0 = this.sx(k.x0);
      const x1 = this.sx(k.x1);
      const yt = k.kind === "ceiling" ? Math.max(-10, this.sy(k.top)) : this.sy(k.top);
      const yb = k.kind === "ground" ? H + 10 : Math.min(H + 10, this.sy(k.bottom));
      return { x0, x1, yt, yb, edgeY: k.kind === "ceiling" ? yb : yt };
    };
    for (const k of vis) {
      const s = span(k);
      ctx.fillStyle = th.fill;
      ctx.fillRect(s.x0, s.yt, s.x1 - s.x0, s.yb - s.yt);
      ctx.strokeStyle = `hsla(${th.hue2},60%,60%,${0.05 + 0.07 * this.fx})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const stepY = this.U / 2;
      for (let y = Math.max(s.yt, 0) + stepY / 2; y < Math.min(s.yb, H); y += stepY) {
        ctx.moveTo(s.x0, y);
        ctx.lineTo(s.x1, y);
      }
      ctx.stroke();
    }
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const k of vis) {
      const s = span(k);
      ctx.strokeStyle = `hsla(${th.hue2},95%,65%,${0.14 * glow})`;
      ctx.lineWidth = edgeW + 9 * glow;
      ctx.beginPath();
      ctx.moveTo(s.x0, s.edgeY);
      ctx.lineTo(s.x1, s.edgeY);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = th.edge;
    ctx.lineWidth = edgeW;
    ctx.beginPath();
    for (const k of vis) {
      const s = span(k);
      ctx.moveTo(s.x0, s.yt);
      ctx.lineTo(s.x1, s.yt);
      ctx.moveTo(s.x0, s.yt);
      ctx.lineTo(s.x0, s.yb);
      ctx.moveTo(s.x1, s.yt);
      ctx.lineTo(s.x1, s.yb);
      if (k.kind !== "ground") {
        ctx.moveTo(s.x0, s.yb);
        ctx.lineTo(s.x1, s.yb);
      }
    }
    ctx.stroke();

    // Spikes.
    const sh = SPIKE_H * this.U;
    ctx.fillStyle = th.hazard;
    ctx.strokeStyle = th.hazardEdge;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const s of L.spikes) {
      if (s.x > t1) break;
      if (s.x + s.w < t0) continue;
      const xa = this.sx(s.x);
      const xb = this.sx(s.x + s.w);
      const y = this.sy(s.y);
      const n = Math.max(1, Math.round((xb - xa) / (sh * 0.85)));
      const stepW = (xb - xa) / n;
      for (let k = 0; k < n; k++) {
        const a = xa + k * stepW;
        ctx.moveTo(a, y);
        ctx.lineTo(a + stepW / 2, y - s.dir * sh);
        ctx.lineTo(a + stepW, y);
        ctx.closePath();
      }
    }
    ctx.fill();
    ctx.stroke();
    for (const p of L.portals) if (p.x > t0 - 0.2 && p.x < t1) this.drawPortal(p.x, p.kind, p.gdir);
    for (const hm of L.holds) {
      if (hm.x1 < t0 || hm.x0 > t1) continue;
      const xa = this.sx(hm.x0);
      const xb = this.sx(hm.x1);
      const y = this.sy(hm.y) - 6;
      ctx.fillStyle = "rgba(250,178,25,0.9)";
      ctx.fillRect(xa, y, xb - xa, 3);
      ctx.font = `700 10px ${this.sans}`;
      ctx.textAlign = "center";
      ctx.fillText("HOLD", (xa + xb) / 2, y - 6);
    }
    for (const s of L.stars) {
      if (s.x > t1) break;
      if (s.got || s.x < t0) continue;
      const x = this.sx(s.x);
      const y = this.sy(s.y);
      const r = 6 + 2.5 * this.beatPulse;
      ctx.fillStyle = "#fab219";
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 - Math.PI / 2;
        const rr = k % 2 ? r * 0.45 : r;
        ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
    }
  }

  private drawPlayer() {
    const { ctx } = this;
    const th = this.theme!;
    const b = this.body;
    const px = this.playerX;
    const py = this.sy(b.y);
    const size = clamp(this.U * 0.3, 14, 26);
    const cy = py - size / 2;
    const mode = b.mode;
    const hue = VEHICLE_INFO[mode].hue;
    // Trail: length and brightness follow the energy; rainbow after a drop; a sharp line for the wave.
    this.trail.unshift({ x: this.now, y: b.y });
    const maxTrail = Math.round(mode === "wave" ? 40 : 6 + 26 * this.fx);
    if (this.trail.length > maxTrail) this.trail.length = maxTrail;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    if (mode === "wave") {
      ctx.strokeStyle = `hsla(${this.climax > 0.2 ? this.hue : hue},100%,65%,0.9)`;
      ctx.lineWidth = 3 + 3 * this.fx;
      ctx.beginPath();
      this.trail.forEach((p, i) => (i ? ctx.lineTo(this.sx(p.x), this.sy(p.y) - size / 2) : ctx.moveTo(this.sx(p.x), this.sy(p.y) - size / 2)));
      ctx.stroke();
    } else {
      for (let i = this.trail.length - 1; i > 0; i--) {
        const p = this.trail[i];
        const k = 1 - i / this.trail.length;
        const hh = this.climax > 0.2 ? (this.hue + i * 14) % 360 : hue;
        ctx.fillStyle = `hsla(${hh},95%,65%,${0.06 + 0.3 * k * (0.4 + this.fx)})`;
        ctx.beginPath();
        ctx.arc(this.sx(p.x), this.sy(p.y) - size / 2, (size / 2) * (0.3 + 0.7 * k), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const bloom = size * (2.2 + 2.5 * this.fx * (0.5 + this.bands.bass) + 2 * this.climax + 2 * this.morph);
    const g = ctx.createRadialGradient(px, cy, 0, px, cy, bloom);
    g.addColorStop(0, `hsla(${hue},100%,72%,${0.35 + 0.35 * this.fx})`);
    g.addColorStop(1, `hsla(${hue},100%,60%,0)`);
    ctx.fillStyle = g;
    ctx.fillRect(px - bloom, cy - bloom, bloom * 2, bloom * 2);
    ctx.restore();
    // Exhaust: ship flame while rising, UFO puffs, energy sparks otherwise.
    if (!this.reduceMotion && this.stage === "song") {
      const thrust = mode === "ship" && this.holdingSim;
      if (thrust || Math.random() < this.fx * 1.1) {
        this.particles.push({
          x: px - size * 0.6,
          y: cy + (Math.random() - 0.5) * size * 0.4,
          vx: -2 - 3 * this.fx - (thrust ? 2 : 0),
          vy: (Math.random() - 0.5) * 0.8 + (thrust ? b.gdir * 1.2 : 0),
          life: 0.8,
          decay: 0.035,
          size: thrust ? 2.5 : 1.5 + 2 * this.bands.high,
          hue: thrust ? 30 + Math.random() * 30 : this.climax > 0.2 ? Math.random() * 360 : hue,
          sat: 95,
          grav: 0,
        });
      }
    }
    const blink = this.now < this.invulnUntil && Math.floor(this.now * 14) % 2 === 0;
    const fill = `hsl(${hue},90%,${th.light > 0.45 ? 45 : 60}%)`;
    ctx.save();
    ctx.translate(px, cy);
    ctx.globalAlpha = blink ? 0.35 : 1;
    ctx.scale(1 + this.squash * 0.4 + this.morph * 0.3, (1 - this.squash * 0.4 + this.morph * 0.3) * (b.gdir === -1 && mode !== "ball" ? -1 : 1));
    ctx.fillStyle = fill;
    ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.lineWidth = 2;
    const s = size;
    const tilt = clamp(-b.vy * 0.06 * b.gdir, -0.7, 0.7);
    switch (mode) {
      case "cube":
      case "robot": {
        ctx.rotate(this.spin);
        ctx.beginPath();
        ctx.roundRect(-s / 2, -s / 2, s, s, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,0.9)";
        if (mode === "cube") {
          ctx.beginPath();
          ctx.moveTo(0, -s * 0.28);
          ctx.lineTo(s * 0.28, 0);
          ctx.lineTo(0, s * 0.28);
          ctx.lineTo(-s * 0.28, 0);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.fillRect(-s * 0.3, -s * 0.2, s * 0.22, s * 0.16);
          ctx.fillRect(s * 0.08, -s * 0.2, s * 0.22, s * 0.16);
          ctx.rotate(-this.spin);
          const step = b.grounded ? Math.sin(this.now * 18) * s * 0.18 : s * 0.15;
          ctx.strokeStyle = fill;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(-s * 0.2, s * 0.5);
          ctx.lineTo(-s * 0.2 + step, s * 0.85);
          ctx.moveTo(s * 0.2, s * 0.5);
          ctx.lineTo(s * 0.2 - step, s * 0.85);
          ctx.stroke();
        }
        break;
      }
      case "ship": {
        ctx.rotate(tilt);
        ctx.beginPath();
        ctx.moveTo(s * 0.75, 0);
        ctx.lineTo(-s * 0.45, -s * 0.42);
        ctx.lineTo(-s * 0.25, 0);
        ctx.lineTo(-s * 0.45, s * 0.42);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,0.9)";
        ctx.beginPath();
        ctx.arc(s * 0.15, 0, s * 0.13, 0, Math.PI * 2);
        ctx.fill();
        if (this.holdingSim) {
          ctx.fillStyle = `hsla(${35 + Math.random() * 20},100%,60%,0.9)`;
          ctx.beginPath();
          ctx.moveTo(-s * 0.3, -s * 0.15);
          ctx.lineTo(-s * (0.75 + Math.random() * 0.3), 0);
          ctx.lineTo(-s * 0.3, s * 0.15);
          ctx.fill();
        }
        break;
      }
      case "ufo": {
        ctx.fillStyle = "rgba(200,240,255,0.55)";
        ctx.beginPath();
        ctx.ellipse(0, -s * 0.12, s * 0.28, s * 0.28, 0, Math.PI, 0);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.ellipse(0, s * 0.05, s * 0.62, s * 0.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,0.9)";
        for (const dx of [-0.35, 0, 0.35]) {
          ctx.beginPath();
          ctx.arc(dx * s, s * 0.06, s * 0.05, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case "wave": {
        ctx.rotate(Math.atan2(-b.vy * this.U, this.pxs) * b.gdir);
        ctx.beginPath();
        ctx.moveTo(s * 0.6, 0);
        ctx.lineTo(-s * 0.4, -s * 0.32);
        ctx.lineTo(-s * 0.2, 0);
        ctx.lineTo(-s * 0.4, s * 0.32);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        break;
      }
      case "ball": {
        ctx.rotate(this.spin);
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,0.9)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * Math.PI * 2;
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * s * 0.45, Math.sin(a) * s * 0.45);
        }
        ctx.stroke();
        break;
      }
      case "spider": {
        const leg = Math.sin(this.now * 22) * s * 0.12;
        ctx.strokeStyle = fill;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (const sx of [-1, 1]) {
          for (let k = 0; k < 3; k++) {
            const bx = sx * s * (0.1 + k * 0.14);
            ctx.moveTo(bx, 0);
            ctx.lineTo(bx + sx * s * 0.25, -s * 0.15);
            ctx.lineTo(bx + sx * s * 0.32 + (k % 2 ? leg : -leg), s * 0.5);
          }
        }
        ctx.stroke();
        ctx.fillStyle = fill;
        ctx.strokeStyle = "rgba(255,255,255,0.95)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(0, -s * 0.05, s * 0.36, s * 0.26, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,0.95)";
        ctx.fillRect(s * 0.12, -s * 0.12, s * 0.08, s * 0.08);
        ctx.fillRect(s * 0.24, -s * 0.12, s * 0.08, s * 0.08);
        break;
      }
    }
    ctx.restore();
  }

  private drawEcho(t: number) {
    const { ctx, W } = this;
    const L = this.L!;
    const pg = this.padGeom();
    const seg = L.segmentAt(t + 0.8);
    ctx.save();
    ctx.fillStyle = "rgba(7,6,12,0.55)";
    ctx.beginPath();
    ctx.roundRect(pg.x0 - 14, pg.y - pg.w * 0.55, pg.w * 4 + 28, pg.w * 1.05, 12);
    ctx.fill();
    for (let i = 0; i < 4; i++) {
      const cx = pg.x0 + pg.w * (i + 0.5);
      const r = pg.w * 0.34;
      const f = this.padFlash[i];
      if (f > 0.05) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const g = ctx.createRadialGradient(cx, pg.y, 0, cx, pg.y, r * 3);
        g.addColorStop(0, `hsla(${PAD_HUE[i]},90%,65%,${0.5 * f})`);
        g.addColorStop(1, `hsla(${PAD_HUE[i]},90%,60%,0)`);
        ctx.fillStyle = g;
        ctx.fillRect(cx - r * 3, pg.y - r * 3, r * 6, r * 6);
        ctx.restore();
      }
      ctx.fillStyle = `hsla(${PAD_HUE[i]},80%,${30 + 35 * f}%,${0.5 + 0.5 * f})`;
      ctx.beginPath();
      ctx.arc(cx, pg.y, r * (1 + 0.12 * f), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `hsla(${PAD_HUE[i]},80%,70%,0.95)`;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.font = `700 15px ${this.mono}`;
      ctx.fillStyle = "#ecebf3";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(LANE_KEYS[i], cx, pg.y - 5);
      ctx.font = `500 9px ${this.mono}`;
      ctx.fillText(NOTE[seg.lanes[i] ?? 0], cx, pg.y + 11);
      ctx.textBaseline = "alphabetic";
    }
    const ui = L.units.findIndex((u) => t >= u.start - 1.2 && t <= u.end + 0.3);
    const bx = W * 0.25;
    const bw = W * 0.5;
    const by = this.H * 0.2;
    ctx.font = `700 ${Math.round(clamp(W * 0.026, 15, 22))}px ${this.sans}`;
    ctx.textAlign = "center";
    if (ui >= 0) {
      const u = L.units[ui];
      const xOf = (time: number) => bx + ((time - u.start) / (u.end - u.start)) * bw;
      const listening = t < u.mid;
      ctx.fillStyle = listening ? "#b9a6ff" : "#3fd8f0";
      ctx.fillText(listening ? "LISTEN" : "YOUR TURN", W / 2, by - 24);
      ctx.fillStyle = "rgba(7,6,12,0.6)";
      ctx.fillRect(bx, by - 14, bw, 28);
      ctx.fillStyle = "rgba(63,216,240,0.08)";
      ctx.fillRect(bx + bw / 2, by - 14, bw / 2, 28);
      for (const b of u.beats) {
        ctx.fillStyle = "rgba(236,235,243,0.25)";
        ctx.fillRect(xOf(b) - 0.5, by - 14, 1, 28);
      }
      for (const n of L.echo) {
        if (n.unit !== ui) continue;
        const x = xOf(n.at);
        ctx.beginPath();
        ctx.arc(x, by, 7, 0, Math.PI * 2);
        if (n.call) {
          ctx.fillStyle = `hsla(${PAD_HUE[n.pad]},85%,62%,${t >= n.at ? 1 : 0.35})`;
          ctx.fill();
        } else {
          ctx.strokeStyle = n.done ? (n.ok ? "#3fd8f0" : "#ec835a") : "rgba(236,235,243,0.85)";
          ctx.lineWidth = 2;
          ctx.stroke();
          if (n.done && n.ok) {
            ctx.fillStyle = `hsla(${PAD_HUE[n.pad]},85%,62%,1)`;
            ctx.fill();
          }
        }
      }
      ctx.strokeStyle = "#3fd8f0";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(xOf(clamp(t, u.start, u.end)), by - 20);
      ctx.lineTo(xOf(clamp(t, u.start, u.end)), by + 20);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawEffects(dtF: number) {
    const { ctx } = this;
    const k = dtF * 60;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * k;
      p.y += p.vy * k;
      p.vy += p.grav * 30 * k;
      p.vx *= 0.975;
      p.vy *= 0.975;
      p.life -= p.decay * k;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      ctx.fillStyle = `hsla(${p.hue},${p.sat}%,70%,${p.life})`;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    }
    for (let i = this.shocks.length - 1; i >= 0; i--) {
      const s = this.shocks[i];
      s.r += (6 + s.w) * k;
      s.a *= Math.pow(0.92, k);
      if (s.a < 0.02) {
        this.shocks.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = `hsla(${s.hue},90%,70%,${s.a})`;
      ctx.lineWidth = s.w;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
    if (this.flash > 0.02) {
      ctx.fillStyle = `hsla(${this.hue},60%,88%,${this.flash * 0.3})`;
      ctx.fillRect(0, 0, this.W, this.H);
    }
    this.flash *= Math.pow(0.86, k);
    const now = performance.now();
    ctx.textAlign = "center";
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      const age = (now - p.born) / 1000;
      if (age > 0.9) {
        this.popups.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = 1 - clamp((age - 0.5) / 0.4);
      ctx.font = `800 ${p.size}px ${this.sans}`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(7,6,12,0.7)";
      ctx.strokeText(p.text, p.x, p.y - age * 24);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y - age * 24);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  private drawHud(t: number) {
    const { ctx, W } = this;
    const L = this.L;
    if (!L) return;
    ctx.save();
    const prog = clamp(t / L.duration);
    ctx.fillStyle = "rgba(255,255,255,0.1)";
    ctx.fillRect(0, 0, W, 3);
    ctx.fillStyle = this.theme?.edge ?? "#3fd8f0";
    ctx.fillRect(0, 0, W * prog, 3);
    // Vehicle spans along the progress bar.
    for (const sp of L.spans) {
      ctx.fillStyle = `hsla(${sp.echo ? 258 : VEHICLE_INFO[sp.mode].hue},90%,62%,0.9)`;
      ctx.fillRect((sp.x0 / L.duration) * W, 3, Math.max(1, ((sp.x1 - sp.x0) / L.duration) * W - 1), 2);
    }
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    const big = Math.round(clamp(W * 0.026, 18, 28));
    ctx.font = `600 ${big}px ${this.mono}`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(7,6,12,0.6)";
    ctx.strokeText(this.score.toLocaleString(), 16, 14);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(this.score.toLocaleString(), 16, 14);
    ctx.font = `600 12px ${this.mono}`;
    ctx.fillStyle = this.combo >= 10 ? "#3fd8f0" : "rgba(236,235,243,0.8)";
    const bonus = this.bonusMult > 1 ? ` · mix ×${this.bonusMult.toFixed(2)}` : "";
    ctx.fillText(`${this.combo} combo · ×${this.mult().toFixed(2)}${bonus}`, 16, 14 + big + 6);
    const span = L.spanAt(t);
    ctx.textAlign = "center";
    ctx.font = `700 11px ${this.sans}`;
    ctx.fillStyle = `hsl(${VEHICLE_INFO[this.body.mode].hue},90%,72%)`;
    ctx.fillText(`${VEHICLE_INFO[this.body.mode].label}${this.body.gdir === -1 ? " · GRAVITY ↑" : ""}`, W / 2, 12);
    ctx.font = `600 10px ${this.sans}`;
    ctx.fillStyle = "rgba(236,235,243,0.75)";
    ctx.fillText(`${this.theme?.label ?? ""} · ${span.why} · ${Math.round(prog * 100)}%`, W / 2, 27);
    const rw = Math.min(170, W * 0.22);
    const rx = W - rw - 16;
    ctx.textAlign = "right";
    ctx.font = `600 10px ${this.sans}`;
    ctx.fillStyle = "rgba(236,235,243,0.75)";
    ctx.fillText(this.noFail ? "RESONANCE (no-fail)" : "RESONANCE", W - 16, 10);
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.fillRect(rx, 26, rw, 6);
    const r = this.resonance / 100;
    ctx.fillStyle = r > 0.5 ? "#3fd8f0" : r > 0.25 ? "#fab219" : "#ec835a";
    ctx.fillRect(rx, 26, rw * r, 6);
    ctx.restore();
  }

  private drawBanner() {
    const b = this.banner;
    if (!b) return;
    const age = (performance.now() - b.born) / 1000;
    if (age > 1.8) {
      this.banner = null;
      return;
    }
    const { ctx, W, H } = this;
    ctx.save();
    ctx.globalAlpha = 1 - clamp((age - 1.2) / 0.6);
    ctx.textAlign = "center";
    ctx.font = `800 ${Math.round(clamp(W * 0.045, 22, 42))}px ${this.sans}`;
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(7,6,12,0.6)";
    const y = H * 0.26 - (1 - clamp(age * 4)) * 20;
    ctx.strokeText(b.text, W / 2, y);
    ctx.fillStyle = `hsl(${b.hue},95%,78%)`;
    ctx.fillText(b.text, W / 2, y);
    ctx.font = `500 13px ${this.sans}`;
    ctx.fillStyle = "rgba(236,235,243,0.92)";
    ctx.strokeText(b.sub, W / 2, H * 0.26 + 26);
    ctx.fillText(b.sub, W / 2, H * 0.26 + 26);
    ctx.restore();
  }

  private drawBridge(stamp: number) {
    const b = this.bridge!;
    const { ctx, W, H } = this;
    const t = stamp / 1000 - b.start;
    this.beatPulse *= 0.88;
    ctx.fillStyle = "#07060c";
    ctx.fillRect(0, 0, W, H);
    const cx = W / 2;
    const cy = H * 0.42;
    const R = Math.min(W, H) * 0.12 * (1 + 0.15 * this.beatPulse);
    const hue = b.spec.matchTier === "perfect" ? 188 : b.spec.matchTier === "compatible" ? 258 : 20;
    const gl = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 2.5);
    gl.addColorStop(0, `hsla(${hue},80%,70%,${0.5 + 0.4 * this.beatPulse})`);
    gl.addColorStop(1, `hsla(${hue},80%,40%,0)`);
    ctx.fillStyle = gl;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.fillStyle = "#ecebf3";
    const k = Math.floor(t / b.ibi);
    ctx.font = `800 ${Math.round(R * 0.8)}px ${this.mono}`;
    ctx.textBaseline = "middle";
    ctx.fillText(k < 0 ? "" : k < 4 ? String(4 - k) : k < 12 ? "TAP" : "", cx, cy);
    ctx.textBaseline = "alphabetic";
    ctx.font = `600 13px ${this.sans}`;
    ctx.fillStyle = "#b6b4c6";
    ctx.fillText("BRIDGE · tap Space on the clicks to lock into the next song's tempo", cx, H * 0.14);
    ctx.font = `700 22px ${this.sans}`;
    ctx.fillStyle = "#ecebf3";
    ctx.fillText(`Next: ${b.spec.title}`, cx, H * 0.7);
    ctx.font = `500 13px ${this.mono}`;
    ctx.fillStyle = "#8d8ba0";
    ctx.fillText(`${Math.round(b.spec.bpm)} BPM · ${b.spec.keyName}`, cx, H * 0.7 + 24);
    ctx.font = `600 13px ${this.sans}`;
    ctx.fillStyle = b.spec.matchTier === "clash" ? "#ec835a" : "#3fd8f0";
    ctx.fillText(`${b.spec.matchLabel}${b.spec.matchTier === "clash" ? "" : " · harmonic mix bonus"}`, cx, H * 0.7 + 48);
    ctx.font = `500 12px ${this.mono}`;
    ctx.fillStyle = "#8d8ba0";
    ctx.fillText(`${b.taps.length}/8 taps`, cx, H * 0.86);
  }
}
