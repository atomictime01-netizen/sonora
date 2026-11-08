import { getAnalyser, getAudio, usePlayer } from "@/lib/player";
import { Bands } from "@/lib/game/bands";
import type { Theme } from "@/lib/game/theme";
import { NOTE } from "@/lib/game/level";
import type { Chart, TileJudge, TileNote } from "@/lib/game/tiles";
import { Backdrop } from "./backdrop";

/*
  Piano Tiles engine: a perspective note highway in front of the song's world.

  Reactive layers:
    beat grid           → lane separators and the hit line pulse
    live bass / highs   → side light strips, speed streaks, sparkle size
    analysed energy     → how much of all that is allowed (fxAt), plus peaks and drops
    combo tiers         → 25: receptors ignite · 50: sweeping light beams · 100: overdrive (rainbow edges, streaks)
*/

export interface TilesStats {
  title: string;
  world: string;
  score: number;
  maxCombo: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  holds: [number, number];
  stars: [number, number];
  failed: boolean;
  progress: number;
  meanErrMs: number | null;
  bestSection: string | null;
  byTag: Record<string, [number, number]>;
}

const WIN = { perfect: 0.045, great: 0.09, good: 0.135 };
const KEYS = ["KeyD", "KeyF", "KeyJ", "KeyK"];
const LABELS = ["D", "F", "J", "K"];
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
  light: number;
}

export class TilesEngine {
  private c: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private box: HTMLElement;
  private onEnd: (s: TilesStats) => void;
  private W = 0;
  private H = 0;
  private raf = 0;
  private ro: ResizeObserver;
  private sans: string;
  private mono: string;
  private reduceMotion: boolean;
  private bands = new Bands();
  private backdrop: Backdrop | null = null;
  private theme: Theme | null = null;
  private chart: Chart | null = null;

  offsetMs = 0;
  noFail = false;

  private stage: "idle" | "playing" | "over" = "idle";
  private now = 0;
  private clock = { media: -1, perf: 0 };
  private lastFrame = 0;
  private scroll = 0;

  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private health = 100;
  private counts = { perfect: 0, great: 0, good: 0, miss: 0 };
  private holds: [number, number] = [0, 0];
  private stars: [number, number] = [0, 0];
  private errors: number[] = [];
  private sectionHits = new Map<string, [number, number]>();
  private byTag: Record<string, [number, number]> = {};
  private noteIdx = 0;
  private down = [false, false, false, false];
  private beam = [0, 0, 0, 0];
  private missFlash = [0, 0, 0, 0];
  private pointerLane = new Map<number, number>();

  private fx = 0.3;
  private hue = 280;
  private beatIdx = 0;
  private beatPulse = 0;
  private peakIdx = 0;
  private climax = 0;
  private flash = 0;
  private shake = 0;
  private comboPop = 0;
  private particles: Particle[] = [];
  private rings: { x: number; y: number; r: number; a: number; hue: number; w: number }[] = [];
  private popups: { lane: number; text: string; color: string; born: number }[] = [];
  private streaks: { a: number; d: number; v: number; hue: number }[] = [];
  private banner: { text: string; born: number } | null = null;

  constructor(canvas: HTMLCanvasElement, box: HTMLElement, onEnd: (s: TilesStats) => void) {
    this.c = canvas;
    this.box = box;
    this.onEnd = onEnd;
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
  }

  preview(chart: Chart, theme: Theme) {
    if (this.stage === "playing") return;
    this.chart = chart;
    this.setTheme(theme);
    this.stage = "idle";
  }

  private setTheme(theme: Theme) {
    if (this.theme !== theme) {
      this.theme = theme;
      this.backdrop = new Backdrop(theme);
    }
  }

  start(chart: Chart, theme: Theme) {
    this.chart = chart;
    this.setTheme(theme);
    this.stage = "playing";
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.health = 100;
    this.counts = { perfect: 0, great: 0, good: 0, miss: 0 };
    this.holds = [0, 0];
    this.stars = [0, 0];
    this.errors = [];
    this.sectionHits = new Map();
    this.byTag = {};
    this.noteIdx = 0;
    this.particles = [];
    this.rings = [];
    this.popups = [];
    this.beatIdx = 0;
    this.peakIdx = 0;
    this.climax = 0;
    this.clock = { media: -1, perf: 0 };
  }

  stop() {
    this.stage = "idle";
  }

  get playing() {
    return this.stage === "playing";
  }

  // --- clock & input ---------------------------------------------------------------------------

  private songTime(stamp: number) {
    const a = getAudio();
    let m = a.currentTime;
    if (!a.paused) {
      if (a.currentTime !== this.clock.media) {
        this.clock.media = a.currentTime;
        this.clock.perf = performance.now();
      }
      m = this.clock.media + ((stamp - this.clock.perf) / 1000) * (a.playbackRate || 1);
    }
    return m - this.offsetMs / 1000;
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (this.stage !== "playing" || e.metaKey || e.ctrlKey || e.altKey) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    const lane = KEYS.indexOf(e.code);
    if (lane < 0 && !["Space", "Escape", "ArrowLeft", "ArrowRight", "Home", "KeyL"].includes(e.code)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.code === "Space" || e.code === "Escape") usePlayer.getState().toggle();
    else if (lane >= 0) this.press(lane, e.timeStamp);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    if (this.stage !== "playing") return;
    const lane = KEYS.indexOf(e.code);
    if (lane < 0) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.release(lane, e.timeStamp);
  };

  private onPointerDown = (e: PointerEvent) => {
    if (this.stage !== "playing" || e.button > 0) return;
    e.preventDefault();
    this.c.setPointerCapture(e.pointerId);
    const rect = this.c.getBoundingClientRect();
    const g = this.geom();
    const lane = Math.floor((e.clientX - rect.left - (this.W / 2 - g.wb / 2)) / (g.wb / 4));
    if (lane < 0 || lane > 3) return;
    this.pointerLane.set(e.pointerId, lane);
    this.press(lane, e.timeStamp);
  };

  private onPointerUp = (e: PointerEvent) => {
    const lane = this.pointerLane.get(e.pointerId);
    this.pointerLane.delete(e.pointerId);
    if (lane != null) this.release(lane, e.timeStamp);
  };

  private press(lane: number, stamp: number) {
    const ch = this.chart;
    if (!ch) return;
    if (getAudio().paused) {
      usePlayer.getState().play();
      return;
    }
    const t = this.songTime(stamp);
    this.down[lane] = true;
    this.beam[lane] = Math.max(this.beam[lane], 0.45);
    let best: TileNote | null = null;
    for (let i = this.noteIdx; i < ch.notes.length; i++) {
      const n = ch.notes[i];
      if (n.at > t + WIN.good) break;
      if (n.lane !== lane || n.state !== "pending" || Math.abs(n.at - t) > WIN.good) continue;
      if (!best || Math.abs(n.at - t) < Math.abs(best.at - t)) best = n;
    }
    if (!best) return;
    const err = t - best.at;
    const a = Math.abs(err);
    const j: TileJudge = a <= WIN.perfect ? "perfect" : a <= WIN.great ? "great" : "good";
    best.grade = j;
    this.errors.push(err);
    if (best.kind === "hold") {
      best.state = "holding";
      this.holds[1]++;
    } else best.state = "hit";
    if (best.kind === "star") this.stars[0]++;
    this.hit(best, j);
  }

  private release(lane: number, stamp: number) {
    this.down[lane] = false;
    const ch = this.chart;
    if (!ch) return;
    const t = this.songTime(stamp);
    for (let i = Math.max(0, this.noteIdx - 40); i < ch.notes.length; i++) {
      const n = ch.notes[i];
      if (n.at > t) break;
      if (n.state !== "holding" || n.lane !== lane) continue;
      if (t >= n.at + n.dur - 0.12) this.finishHold(n);
      else {
        n.state = "miss";
        this.combo = 0;
        this.popups.push({ lane, text: "RELEASED", color: "#ec835a", born: performance.now() });
      }
    }
  }

  private finishHold(n: TileNote) {
    n.state = "hit";
    this.holds[0]++;
    this.score += Math.round(120 * this.mult());
    const g = this.geom();
    this.burst(this.laneX(n.lane, g.hitY), g.hitY, 30, 5, this.laneHue(n.lane));
  }

  // --- rules -------------------------------------------------------------------------------------

  private mult() {
    return 1 + Math.min(this.combo, 100) / 25;
  }

  private tier() {
    return this.combo >= 100 ? 3 : this.combo >= 50 ? 2 : this.combo >= 25 ? 1 : 0;
  }

  private hit(n: TileNote, j: TileJudge) {
    const prevTier = this.tier();
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.counts[j]++;
    const k = j === "perfect" ? 1 : j === "great" ? 0.7 : 0.4;
    this.score += Math.round((n.kind === "star" ? 600 : 100) * k * this.mult());
    this.health = Math.min(100, this.health + (j === "good" ? 0.5 : 1.2));
    this.comboPop = 1;
    const bt = (this.byTag[n.tag] ??= [0, 0]);
    bt[0]++;
    bt[1]++;
    const sec = this.chart!.sectionAt(n.at).name;
    const sh = this.sectionHits.get(sec) ?? [0, 0];
    sh[0]++;
    sh[1]++;
    this.sectionHits.set(sec, sh);
    const g = this.geom();
    const x = this.laneX(n.lane, g.hitY);
    const hue = this.laneHue(n.lane);
    this.beam[n.lane] = 1;
    const tier = this.tier();
    this.burst(x, g.hitY, (14 + 22 * k) * (1 + 0.5 * tier) * (0.6 + 0.6 * this.fx), 3 + 4 * k + tier, hue);
    this.rings.push({ x, y: g.hitY, r: 8, a: 0.9, hue, w: 2 + 2 * k });
    this.popups.push({ lane: n.lane, text: j.toUpperCase(), color: j === "perfect" ? "#3fd8f0" : j === "great" ? "#b9a6ff" : "#ecebf3", born: performance.now() });
    if (n.kind === "star") {
      this.burst(this.W / 2, g.hitY, 220, 10, 48);
      this.rings.push({ x: this.W / 2, y: g.hitY, r: 20, a: 1, hue: 48, w: 10 });
      this.flash = 0.8;
      this.climax = 1;
      if (!this.reduceMotion) this.shake = 14;
    }
    if (tier > prevTier) this.banner = { text: ["", "IGNITE ×25", "FLARE ×50", "OVERDRIVE ×100"][tier], born: performance.now() };
  }

  private miss(n: TileNote) {
    n.state = "miss";
    this.combo = 0;
    this.counts.miss++;
    this.missFlash[n.lane] = 1;
    if (n.kind === "hold") this.holds[1]++;
    (this.byTag[n.tag] ??= [0, 0])[1]++;
    const sec = this.chart!.sectionAt(n.at).name;
    const sh = this.sectionHits.get(sec) ?? [0, 0];
    sh[1]++;
    this.sectionHits.set(sec, sh);
    this.health -= n.kind === "star" ? 10 : 6;
    this.popups.push({ lane: n.lane, text: "MISS", color: "#ec835a", born: performance.now() });
    if (!this.reduceMotion) this.shake = Math.max(this.shake, 4);
    if (this.health <= 0) {
      this.health = 0;
      if (!this.noFail) this.end(true);
    }
  }

  private end(failed: boolean) {
    this.stage = "over";
    if (failed) usePlayer.getState().pause();
    const ch = this.chart!;
    let best: string | null = null;
    let bestAcc = -1;
    for (const [name, [h, n]] of this.sectionHits) {
      if (n >= 6 && h / n > bestAcc) {
        bestAcc = h / n;
        best = name;
      }
    }
    const errs = this.errors.filter((e) => Math.abs(e) < 0.2);
    this.onEnd({
      title: ch.title,
      world: this.theme?.label ?? "",
      score: this.score,
      maxCombo: this.maxCombo,
      ...this.counts,
      holds: this.holds,
      stars: [this.stars[0], ch.notes.filter((n) => n.kind === "star" && n.at <= this.now).length],
      failed,
      progress: clamp(this.now / ch.duration),
      meanErrMs: errs.length >= 6 ? Math.round((errs.reduce((a, b) => a + b, 0) / errs.length) * 1000) : null,
      bestSection: best,
      byTag: this.byTag,
    });
  }

  private update(t: number) {
    const ch = this.chart!;
    while (this.noteIdx < ch.notes.length && ch.notes[this.noteIdx].at < t - 2) this.noteIdx++;
    for (let i = this.noteIdx; i < ch.notes.length; i++) {
      const n = ch.notes[i];
      if (n.at > t) break;
      if (n.state === "pending" && t > n.at + WIN.good) this.miss(n);
      else if (n.state === "holding") {
        // Holding pays out a combo tick every half beat, so long notes feel alive.
        const step = ch.ibi / 2;
        while (n.at + (n.ticks + 1) * step <= Math.min(t, n.at + n.dur)) {
          n.ticks++;
          this.combo++;
          this.maxCombo = Math.max(this.maxCombo, this.combo);
          this.score += Math.round(30 * this.mult());
          this.comboPop = 0.6;
          const g = this.geom();
          this.burst(this.laneX(n.lane, g.hitY), g.hitY, 6, 3, this.laneHue(n.lane));
        }
        if (t >= n.at + n.dur) this.finishHold(n);
        else if (Math.random() < 0.7) {
          const g = this.geom();
          this.burst(this.laneX(n.lane, g.hitY), g.hitY, 1, 2.5, this.laneHue(n.lane));
          this.beam[n.lane] = Math.max(this.beam[n.lane], 0.55);
        }
      }
    }
    if (getAudio().ended || (t >= ch.duration - 0.05 && getAudio().paused)) this.end(false);
  }

  // --- geometry ----------------------------------------------------------------------------------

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

  private geom() {
    const wb = Math.min(this.W * 0.62, 560);
    return { wb, wt: wb * 0.36, topY: this.H * 0.07, hitY: this.H * 0.84 };
  }
  /** Depth 0 = hit line, 1 = far end. */
  private depthY(d: number) {
    const g = this.geom();
    return g.hitY - (g.hitY - g.topY) * (1 - Math.pow(1 - clamp(d, 0, 1.2) / 1.2, 1.6)) * 1.0;
  }
  private widthAt(y: number) {
    const g = this.geom();
    return lerp(g.wb, g.wt, (g.hitY - y) / (g.hitY - g.topY));
  }
  private laneX(lane: number, y: number, frac = 0.5) {
    const w = this.widthAt(y);
    return this.W / 2 - w / 2 + (w / 4) * (lane + frac);
  }
  private laneHue(lane: number) {
    const base = this.theme?.hue2 ?? 190;
    return (base + [0, 70, 160, 250][lane]) % 360;
  }

  private burst(x: number, y: number, n: number, speed: number, hue: number) {
    const count = Math.round(n * (this.reduceMotion ? 0.3 : 1));
    for (let k = 0; k < count && this.particles.length < 1200; k++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.4;
      const v = speed * (0.3 + Math.random());
      this.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, decay: 0.015 + Math.random() * 0.025, size: 1 + Math.random() * 2.6, hue: hue + (Math.random() - 0.5) * 30, light: 65 + Math.random() * 20 });
    }
  }

  // --- frame -------------------------------------------------------------------------------------

  private frame = (stamp: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const { ctx, W, H } = this;
    const dtF = this.lastFrame ? Math.min(0.1, (stamp - this.lastFrame) / 1000) : 0.016;
    this.lastFrame = stamp;
    const ch = this.chart;
    if (!ch || !this.backdrop) {
      ctx.fillStyle = "#07060c";
      ctx.fillRect(0, 0, W, H);
      return;
    }
    const player = usePlayer.getState();
    const active = player.track?.id === ch.id;
    const playing = active && player.playing;
    const t = this.stage === "idle" ? this.now + dtF * 0.5 : active ? this.songTime(stamp) : this.now;
    this.now = t;
    if (this.stage === "playing" && active) this.update(t);

    this.bands.update(playing ? getAnalyser() : null);
    const tier = this.tier();
    this.fx = lerp(this.fx, clamp(ch.fxAt(t) + 0.3 * this.climax + 0.08 * tier), 0.05);
    this.climax *= 0.993;
    this.hue = lerp(this.hue, ch.hueAt(t), 0.03);
    this.scroll += dtF * 60 * (playing || this.stage === "idle" ? 1 : 0.1);
    while (this.beatIdx < ch.beats.length && ch.beats[this.beatIdx] <= t) {
      if (playing && t - ch.beats[this.beatIdx] < 0.12) this.beatPulse = 1;
      this.beatIdx++;
    }
    if (this.beatIdx > 0 && ch.beats[this.beatIdx - 1] > t + 0.3) this.beatIdx = 0;
    this.beatPulse *= 0.86;
    while (this.peakIdx < ch.peaks.length && ch.peaks[this.peakIdx] <= t) {
      if (playing && t - ch.peaks[this.peakIdx] < 0.3) {
        this.flash = Math.max(this.flash, 0.3);
        this.climax = Math.max(this.climax, 0.6);
      }
      this.peakIdx++;
    }
    for (let i = 0; i < 4; i++) {
      this.beam[i] *= 0.88;
      this.missFlash[i] *= 0.88;
    }
    this.comboPop *= 0.85;

    ctx.save();
    if (this.shake > 0.3) ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    this.shake *= 0.85;
    this.backdrop.draw(ctx, W, H, {
      t,
      scroll: this.scroll * (1 + this.fx),
      camY: 0,
      bass: this.bands.bass,
      mid: this.bands.mid,
      high: this.bands.high,
      kick: this.bands.kick,
      beat: this.beatPulse,
      fx: this.fx,
    });
    // Dim the world so the highway stays the focus; overdrive lets more of it through.
    ctx.fillStyle = `rgba(4,3,9,${0.55 - 0.12 * tier - 0.1 * this.fx * this.bands.bass})`;
    ctx.fillRect(0, 0, W, H);
    this.drawStreaks(t);
    this.drawHighway(t);
    this.drawNotes(t);
    this.drawReceptors();
    ctx.restore();
    this.drawEffects(dtF);
    if (this.stage !== "idle") this.drawHud(t);
  };

  private drawStreaks(t: number) {
    const { ctx, W } = this;
    const g = this.geom();
    const want = Math.round((this.fx > 0.45 ? 40 * (this.fx - 0.45) * (1 + this.bands.bass) : 0) + (this.tier() >= 3 ? 25 : 0));
    while (this.streaks.length < want) this.streaks.push({ a: Math.random() * Math.PI * 2, d: Math.random() * 0.3, v: 0.008 + Math.random() * 0.02, hue: this.tier() >= 3 ? Math.random() * 360 : this.theme?.hue2 ?? 190 });
    if (this.streaks.length > want) this.streaks.length = want;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const cx = W / 2;
    const cy = g.topY;
    for (const s of this.streaks) {
      s.d += s.v * (1 + 2 * this.fx);
      if (s.d > 1.3) {
        s.d = 0;
        s.a = Math.random() * Math.PI * 2;
      }
      const r0 = s.d * W * 0.8;
      const r1 = r0 + 20 + 80 * s.d;
      ctx.strokeStyle = `hsla(${s.hue},90%,70%,${0.4 * s.d})`;
      ctx.lineWidth = 1 + 2 * s.d;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(s.a) * r0, cy + Math.abs(Math.sin(s.a)) * r0);
      ctx.lineTo(cx + Math.cos(s.a) * r1, cy + Math.abs(Math.sin(s.a)) * r1);
      ctx.stroke();
    }
    ctx.restore();
    void t;
  }

  private drawHighway(t: number) {
    const { ctx, W } = this;
    const ch = this.chart!;
    const g = this.geom();
    const tier = this.tier();
    const xl = (y: number) => W / 2 - this.widthAt(y) / 2;
    const xr = (y: number) => W / 2 + this.widthAt(y) / 2;
    // Floor.
    const floor = ctx.createLinearGradient(0, g.topY, 0, g.hitY);
    floor.addColorStop(0, "rgba(10,8,18,0.35)");
    floor.addColorStop(1, "rgba(10,8,18,0.82)");
    ctx.fillStyle = floor;
    ctx.beginPath();
    ctx.moveTo(xl(g.topY), g.topY);
    ctx.lineTo(xr(g.topY), g.topY);
    ctx.lineTo(xr(this.H), this.H);
    ctx.lineTo(xl(this.H), this.H);
    ctx.closePath();
    ctx.fill();
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    // Lane light beams on press / hit, and red on a miss.
    for (let i = 0; i < 4; i++) {
      const b = this.beam[i];
      const m = this.missFlash[i];
      if (b < 0.03 && m < 0.03) continue;
      const hue = m > b ? 5 : this.laneHue(i);
      const a = Math.max(b, m);
      const gr = ctx.createLinearGradient(0, g.hitY, 0, g.topY);
      gr.addColorStop(0, `hsla(${hue},90%,60%,${0.45 * a})`);
      gr.addColorStop(1, `hsla(${hue},90%,60%,0)`);
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.moveTo(this.laneX(i, g.hitY, 0), g.hitY);
      ctx.lineTo(this.laneX(i, g.hitY, 1), g.hitY);
      ctx.lineTo(this.laneX(i, g.topY, 1), g.topY);
      ctx.lineTo(this.laneX(i, g.topY, 0), g.topY);
      ctx.closePath();
      ctx.fill();
    }
    // Beat lines travelling down the highway.
    const lead = ch.sectionAt(t).lead;
    for (let i = Math.max(0, this.beatIdx - 2); i < ch.beats.length; i++) {
      const b = ch.beats[i];
      const d = (b - t) / lead;
      if (d < -0.05) continue;
      if (d > 1.2) break;
      const y = this.depthY(d);
      ctx.strokeStyle = `rgba(236,235,243,${0.05 + 0.06 * this.fx})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xl(y), y);
      ctx.lineTo(xr(y), y);
      ctx.stroke();
    }
    // Separators and edges pulse with the beat; edges glow with the bass, rainbow in overdrive.
    for (let i = 0; i <= 4; i++) {
      const edge = i === 0 || i === 4;
      const hue = tier >= 3 ? (t * 120 + i * 60) % 360 : this.theme?.hue2 ?? 190;
      const a = edge ? 0.35 + 0.5 * this.fx * this.bands.bass + 0.25 * this.beatPulse + 0.15 * tier : 0.08 + 0.18 * this.beatPulse;
      ctx.strokeStyle = `hsla(${hue},90%,65%,${a})`;
      ctx.lineWidth = edge ? 2 + 4 * this.fx * this.bands.bass + tier : 1;
      ctx.beginPath();
      ctx.moveTo(this.laneX(0, g.topY, i), g.topY);
      ctx.lineTo(this.laneX(0, this.H, i), this.H);
      ctx.stroke();
    }
    // Flare tier: beams sweeping up from the sides.
    if (tier >= 2) {
      for (const side of [-1, 1]) {
        const ang = -Math.PI / 2 + side * (0.5 + 0.35 * Math.sin(t * 1.7 + side));
        const x0 = W / 2 + (side * g.wb) / 2;
        const gr = ctx.createLinearGradient(x0, g.hitY, x0 + Math.cos(ang) * this.H, g.hitY + Math.sin(ang) * this.H);
        gr.addColorStop(0, `hsla(${this.theme?.hue2 ?? 190},95%,70%,${0.18 + 0.2 * this.bands.mid})`);
        gr.addColorStop(1, "rgba(0,0,0,0)");
        ctx.strokeStyle = gr;
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.moveTo(x0, g.hitY);
        ctx.lineTo(x0 + Math.cos(ang) * this.H, g.hitY + Math.sin(ang) * this.H);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawNotes(t: number) {
    const { ctx } = this;
    const ch = this.chart!;
    const g = this.geom();
    const lead = ch.sectionAt(t).lead;
    const glowA = 0.25 + 0.5 * this.fx;
    // Doubles: a light bar joins notes that must be hit together.
    for (let i = this.noteIdx; i < ch.notes.length - 1; i++) {
      const a = ch.notes[i];
      const d = (a.at - t) / lead;
      if (d > 1.2) break;
      const b = ch.notes[i + 1];
      if (b.at !== a.at || a.state !== "pending" || b.state !== "pending" || d < -0.1) continue;
      const y = this.depthY(Math.max(0, d));
      ctx.strokeStyle = a.kind === "star" ? "rgba(250,210,90,0.9)" : `rgba(255,255,255,${0.35 + 0.3 * this.fx})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(this.laneX(a.lane, y), y);
      ctx.lineTo(this.laneX(b.lane, y), y);
      ctx.stroke();
    }
    for (let i = this.noteIdx; i < ch.notes.length; i++) {
      const n = ch.notes[i];
      const d = (n.at - t) / lead;
      if (d > 1.2) break;
      if (n.state === "hit" || (n.state === "miss" && d < -0.15)) continue;
      const hue = n.kind === "star" ? 48 : this.laneHue(n.lane);
      const miss = n.state === "miss";
      // Hold tails.
      if (n.dur > 0) {
        const dEnd = (n.at + n.dur - t) / lead;
        const y0 = n.state === "holding" ? g.hitY : this.depthY(Math.max(0, d));
        const y1 = this.depthY(Math.max(0, dEnd));
        if (y1 < y0) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.fillStyle = miss ? "rgba(141,139,160,0.25)" : `hsla(${hue},90%,60%,${n.state === "holding" ? 0.65 : 0.35})`;
          ctx.beginPath();
          ctx.moveTo(this.laneX(n.lane, y0, 0.32), y0);
          ctx.lineTo(this.laneX(n.lane, y0, 0.68), y0);
          ctx.lineTo(this.laneX(n.lane, y1, 0.68), y1);
          ctx.lineTo(this.laneX(n.lane, y1, 0.32), y1);
          ctx.closePath();
          ctx.fill();
          // Long holds: energy flowing down the tail toward the hit line.
          if (!miss && (n.tag === "long" || n.dur > ch.ibi * 1.4)) {
            ctx.strokeStyle = `hsla(${hue},100%,80%,${0.35 + 0.35 * this.fx})`;
            ctx.lineWidth = 2;
            const span = y0 - y1;
            const stepPx = 26;
            const phase = ((t * 90) % stepPx + stepPx) % stepPx;
            ctx.beginPath();
            for (let yy = y1 + phase; yy < y0; yy += stepPx) {
              const xl = this.laneX(n.lane, yy, 0.36);
              const xr = this.laneX(n.lane, yy, 0.64);
              const xm = this.laneX(n.lane, yy + 7, 0.5);
              ctx.moveTo(xl, yy);
              ctx.lineTo(xm, yy + 7);
              ctx.lineTo(xr, yy);
            }
            ctx.stroke();
            void span;
          }
          ctx.restore();
        }
      }
      if (n.state === "holding") continue;
      const y = this.depthY(Math.max(-0.15, d));
      const w = this.widthAt(y) / 4;
      const x0 = this.laneX(n.lane, y, 0) + w * 0.08;
      const tw = w * 0.84;
      const th = Math.max(8, w * 0.32);
      // Glow halo.
      if (!miss) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const r = tw * (0.9 + 0.5 * this.fx + (n.kind === "star" ? 0.6 : 0));
        const gl = ctx.createRadialGradient(x0 + tw / 2, y, 0, x0 + tw / 2, y, r);
        gl.addColorStop(0, `hsla(${hue},95%,65%,${glowA * (n.kind === "star" ? 1.4 : 1)})`);
        gl.addColorStop(1, `hsla(${hue},95%,60%,0)`);
        ctx.fillStyle = gl;
        ctx.fillRect(x0 + tw / 2 - r, y - r, r * 2, r * 2);
        ctx.restore();
      }
      const body = ctx.createLinearGradient(0, y - th / 2, 0, y + th / 2);
      body.addColorStop(0, miss ? "rgba(141,139,160,0.5)" : `hsl(${hue},95%,${n.kind === "star" ? 70 : 68}%)`);
      body.addColorStop(1, miss ? "rgba(90,88,100,0.5)" : `hsl(${hue},85%,${n.kind === "star" ? 50 : 45}%)`);
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.roundRect(x0, y - th / 2, tw, th, Math.min(6, th / 2));
      ctx.fill();
      if (!miss && n.tag === "run") {
        ctx.strokeStyle = "rgba(255,255,255,0.85)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      if (!miss) {
        ctx.fillStyle = "rgba(255,255,255,0.55)";
        ctx.fillRect(x0 + 4, y - th / 2 + 2, tw - 8, Math.max(1.5, th * 0.15));
        if (n.kind === "star") {
          ctx.fillStyle = "rgba(255,255,255,0.95)";
          ctx.font = `800 ${Math.round(th * 0.75)}px ${this.sans}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("★", x0 + tw / 2, y + 1);
          ctx.textBaseline = "alphabetic";
        }
      }
    }
  }

  private drawReceptors() {
    const { ctx } = this;
    const g = this.geom();
    const tier = this.tier();
    const ch = this.chart!;
    const sec = ch.sectionAt(this.now);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = `hsla(${this.theme?.hue2 ?? 190},95%,70%,${0.5 + 0.4 * this.beatPulse})`;
    ctx.lineWidth = 3 + 2 * this.beatPulse;
    ctx.beginPath();
    ctx.moveTo(this.laneX(0, g.hitY, 0) - 6, g.hitY);
    ctx.lineTo(this.laneX(3, g.hitY, 1) + 6, g.hitY);
    ctx.stroke();
    ctx.restore();
    for (let i = 0; i < 4; i++) {
      const x = this.laneX(i, g.hitY);
      const w = this.widthAt(g.hitY) / 4;
      const hue = this.laneHue(i);
      const lit = this.down[i] ? 1 : this.beam[i];
      if (tier >= 1 || lit > 0.05) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const r = w * (0.5 + 0.3 * lit + 0.1 * tier);
        const gl = ctx.createRadialGradient(x, g.hitY, 0, x, g.hitY, r);
        gl.addColorStop(0, `hsla(${hue},95%,65%,${0.15 * tier + 0.5 * lit})`);
        gl.addColorStop(1, `hsla(${hue},95%,60%,0)`);
        ctx.fillStyle = gl;
        ctx.fillRect(x - r, g.hitY - r, r * 2, r * 2);
        ctx.restore();
      }
      ctx.strokeStyle = `hsla(${hue},85%,${60 + 20 * lit}%,${0.6 + 0.4 * lit})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x - w * 0.4, g.hitY - w * 0.16, w * 0.8, w * 0.32, 6);
      ctx.stroke();
      ctx.font = `700 ${Math.round(clamp(w * 0.2, 11, 16))}px ${this.mono}`;
      ctx.fillStyle = this.down[i] ? "#ffffff" : "rgba(236,235,243,0.75)";
      ctx.textAlign = "center";
      ctx.fillText(LABELS[i], x, g.hitY + w * 0.16 + 18);
      ctx.font = `500 10px ${this.mono}`;
      ctx.fillStyle = "rgba(182,180,198,0.8)";
      ctx.fillText(NOTE[sec.lanes[i] ?? 0], x, g.hitY + w * 0.16 + 32);
    }
  }

  private drawEffects(dtF: number) {
    const { ctx, W, H } = this;
    const k = dtF * 60;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * k;
      p.y += p.vy * k;
      p.vy += 0.12 * k;
      p.vx *= 0.97;
      p.life -= p.decay * k;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      ctx.fillStyle = `hsla(${p.hue},95%,${p.light}%,${p.life})`;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.r += (5 + r.w) * k;
      r.a *= Math.pow(0.9, k);
      if (r.a < 0.02) {
        this.rings.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = `hsla(${r.hue},95%,70%,${r.a})`;
      ctx.lineWidth = r.w;
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, r.r, r.r * 0.4, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
    if (this.flash > 0.02) {
      ctx.fillStyle = `hsla(48,90%,85%,${this.flash * 0.3})`;
      ctx.fillRect(0, 0, W, H);
    }
    this.flash *= Math.pow(0.86, k);
    const g = this.geom();
    const now = performance.now();
    ctx.textAlign = "center";
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      const age = (now - p.born) / 1000;
      if (age > 0.6) {
        this.popups.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = 1 - clamp((age - 0.3) / 0.3);
      ctx.font = `800 13px ${this.sans}`;
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, this.laneX(p.lane, g.hitY), g.hitY - 46 - age * 30);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  private drawHud(t: number) {
    const { ctx, W, H } = this;
    const ch = this.chart!;
    const tier = this.tier();
    ctx.save();
    ctx.fillStyle = "rgba(255,255,255,0.1)";
    ctx.fillRect(0, 0, W, 3);
    ctx.fillStyle = this.theme?.edge ?? "#3fd8f0";
    ctx.fillRect(0, 0, W * clamp(t / ch.duration), 3);
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.font = `600 ${Math.round(clamp(W * 0.026, 18, 28))}px ${this.mono}`;
    ctx.fillStyle = "#ffffff";
    ctx.fillText(this.score.toLocaleString(), 16, 14);
    const judged = this.counts.perfect + this.counts.great + this.counts.good + this.counts.miss;
    const acc = judged ? (this.counts.perfect + 0.8 * this.counts.great + 0.5 * this.counts.good) / judged : 1;
    ctx.font = `600 12px ${this.mono}`;
    ctx.fillStyle = "rgba(236,235,243,0.8)";
    ctx.fillText(`${(acc * 100).toFixed(1)}% · ×${this.mult().toFixed(2)}`, 16, 14 + clamp(W * 0.026, 18, 28) + 6);
    ctx.textAlign = "right";
    ctx.font = `600 10px ${this.sans}`;
    ctx.fillText(this.noFail ? "HEALTH (no-fail)" : "HEALTH", W - 16, 10);
    const rw = Math.min(170, W * 0.22);
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.fillRect(W - 16 - rw, 26, rw, 6);
    const r = this.health / 100;
    ctx.fillStyle = r > 0.5 ? "#3fd8f0" : r > 0.25 ? "#fab219" : "#ec835a";
    ctx.fillRect(W - 16 - rw, 26, rw * r, 6);
    ctx.fillStyle = "rgba(236,235,243,0.7)";
    ctx.fillText(`${this.theme?.label ?? ""} · ${ch.sectionAt(t).name}`, W - 16, 40);
    // Combo, big and centred above the hit line; it grows with each tier.
    if (this.combo >= 5) {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const size = Math.round((26 + 6 * tier) * (1 + 0.25 * this.comboPop));
      ctx.font = `800 ${size}px ${this.mono}`;
      const hue = tier >= 3 ? (t * 160) % 360 : this.theme?.hue2 ?? 190;
      ctx.fillStyle = `hsla(${hue},90%,${tier ? 70 : 85}%,0.9)`;
      ctx.fillText(String(this.combo), W / 2, H * 0.36);
      ctx.font = `700 11px ${this.sans}`;
      ctx.fillStyle = "rgba(236,235,243,0.7)";
      ctx.fillText(tier ? ["", "IGNITE", "FLARE", "OVERDRIVE"][tier] : "COMBO", W / 2, H * 0.36 + size * 0.7);
    }
    if (this.banner) {
      const age = (performance.now() - this.banner.born) / 1000;
      if (age > 1.6) this.banner = null;
      else {
        ctx.globalAlpha = 1 - clamp((age - 1) / 0.6);
        ctx.textAlign = "center";
        ctx.font = `800 ${Math.round(clamp(W * 0.045, 22, 40))}px ${this.sans}`;
        ctx.fillStyle = "#ffffff";
        ctx.fillText(this.banner.text, W / 2, H * 0.22);
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }
}
