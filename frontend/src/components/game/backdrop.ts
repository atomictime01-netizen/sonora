import type { Theme } from "@/lib/game/theme";

/*
  Song-specific, layered backgrounds. Each world has its own sky, parallax layers and animated
  elements, laid out from the theme's seed. Animation is driven by the music: `bass`, `mid`,
  `high` and `kick` come from the live analyser, `beat` from the beat grid, and `fx` (0–1) is the
  analysed energy at the playhead, raised at peaks and drops. Quiet passages stay restrained.
*/

export interface BackdropInput {
  t: number; // song time, seconds
  scroll: number; // horizontal world scroll in pixels
  camY: number; // vertical camera offset in pixels (positive = camera moved up)
  bass: number;
  mid: number;
  high: number;
  kick: number;
  beat: number;
  fx: number;
}

function rnd(seed: number, i: number) {
  let h = (Math.imul(i, 374761393) + Math.imul(seed, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(seed: number, x: number) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return rnd(seed, i) + (rnd(seed, i + 1) - rnd(seed, i)) * u;
}

export class Backdrop {
  private th: Theme;
  private bolt: { pts: [number, number][]; life: number } | null = null;
  private lastKickBolt = 0;
  private shoot: { x: number; y: number; life: number } | null = null;

  constructor(theme: Theme) {
    this.th = theme;
  }

  get theme() {
    return this.th;
  }

  draw(ctx: CanvasRenderingContext2D, W: number, H: number, inp: BackdropInput) {
    switch (this.th.world) {
      case "neon":
        return this.neon(ctx, W, H, inp);
      case "aurora":
        return this.aurora(ctx, W, H, inp);
      case "storm":
        return this.storm(ctx, W, H, inp);
      case "bloom":
        return this.bloom(ctx, W, H, inp);
      case "cosmos":
        return this.cosmos(ctx, W, H, inp);
      case "grove":
        return this.grove(ctx, W, H, inp);
      case "cavern":
        return this.cavern(ctx, W, H, inp);
      case "dawn":
        return this.dawn(ctx, W, H, inp);
    }
  }

  // --- shared pieces ----------------------------------------------------------------------------

  private sky(ctx: CanvasRenderingContext2D, W: number, H: number, stops: [number, string][]) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    for (const [o, c] of stops) g.addColorStop(o, c);
    ctx.fillStyle = g;
    ctx.fillRect(-30, -30, W + 60, H + 60);
  }

  /** A silhouette ridge: noise-based heights, scrolled with parallax factor k. */
  private ridge(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    inp: BackdropInput,
    o: { k: number; base: number; amp: number; freq: number; seed: number; fill: string | CanvasGradient; jag?: number },
  ) {
    const off = inp.scroll * o.k;
    const yOff = inp.camY * o.k * 0.5;
    ctx.beginPath();
    ctx.moveTo(-10, H + 10);
    for (let x = -10; x <= W + 10; x += 8) {
      const wx = (x + off) / o.freq;
      let n = noise(o.seed, wx) * 0.7 + noise(o.seed + 7, wx * 2.3) * 0.3;
      if (o.jag) n = Math.pow(n, 1 + o.jag) + (rnd(o.seed, Math.floor(wx * 4)) - 0.5) * 0.08 * o.jag;
      ctx.lineTo(x, o.base + yOff - n * o.amp);
    }
    ctx.lineTo(W + 10, H + 10);
    ctx.closePath();
    ctx.fillStyle = o.fill;
    ctx.fill();
  }

  private glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, a: number) {
    if (a <= 0.01 || r <= 0) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color.replace("ALPHA", String(a)));
    g.addColorStop(1, color.replace("ALPHA", "0"));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // --- worlds -----------------------------------------------------------------------------------

  /** Neon grid: synth sun or sweeping lasers, a lit skyline and a perspective grid that pulses with the bass. */
  private neon(ctx: CanvasRenderingContext2D, W: number, H: number, inp: BackdropInput) {
    const { hue, hue2, seed, variant } = this.th;
    const horizon = H * 0.56 + inp.camY * 0.08;
    this.sky(ctx, W, H, [
      [0, `hsl(${hue},70%,5%)`],
      [0.55, `hsl(${hue},75%,${12 + 8 * inp.bass * inp.fx}%)`],
      [1, "hsl(260,60%,3%)"],
    ]);
    if (variant === 0) {
      const R = Math.min(W, H) * 0.16 * (1 + 0.06 * inp.kick * inp.fx);
      const cx = W * 0.68;
      const cy = horizon - R * 0.35;
      this.glow(ctx, cx, cy, R * 2.6, `hsla(${hue2},100%,60%,ALPHA)`, 0.25 + 0.3 * inp.bass * inp.fx);
      const g = ctx.createLinearGradient(0, cy - R, 0, cy + R);
      g.addColorStop(0, `hsl(${hue2 + 30},100%,65%)`);
      g.addColorStop(1, `hsl(${hue},100%,55%)`);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = g;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
      ctx.fillStyle = `hsl(${hue},70%,8%)`;
      for (let i = 0; i < 7; i++) {
        const y = cy + R * (0.05 + i * 0.14) + ((inp.t * 18) % (R * 0.14));
        ctx.fillRect(cx - R, y, R * 2, 2 + i * 1.3);
      }
      ctx.restore();
    } else {
      // Lasers fan out from below the horizon, only when the music pushes.
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const n = 6;
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + Math.sin(inp.t * 0.7 + i * 1.3) * 0.9;
        const x0 = W * (0.15 + (0.7 * i) / (n - 1));
        ctx.strokeStyle = `hsla(${i % 2 ? hue : hue2},100%,65%,${0.06 + 0.3 * inp.fx * inp.mid})`;
        ctx.lineWidth = 2 + 3 * inp.kick * inp.fx;
        ctx.beginPath();
        ctx.moveTo(x0, horizon);
        ctx.lineTo(x0 + Math.cos(a) * H * 1.4, horizon + Math.sin(a) * H * 1.4);
        ctx.stroke();
      }
      ctx.restore();
    }
    // Skyline.
    const off = inp.scroll * 0.18;
    let x = -((off % 60) + 60);
    let i = Math.floor(off / 60) - 1;
    while (x < W + 60) {
      const w = 26 + rnd(seed, i) * 38;
      const h = H * (0.08 + rnd(seed + 1, i) * 0.22);
      ctx.fillStyle = `hsl(${hue},55%,6%)`;
      ctx.fillRect(x, horizon - h, w, h);
      ctx.fillStyle = `hsla(${hue2},100%,70%,${0.25 + 0.6 * inp.high})`;
      for (let wy = horizon - h + 6; wy < horizon - 4; wy += 11)
        for (let wx = x + 4; wx < x + w - 4; wx += 9) if (rnd(seed + 9, i * 131 + Math.floor(wy) + Math.floor(wx)) > 0.72) ctx.fillRect(wx, wy, 2, 3);
      x += w + 6;
      i++;
    }
    // Grid floor.
    ctx.fillStyle = `hsl(${hue},70%,4%)`;
    ctx.fillRect(0, horizon, W, H - horizon);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, horizon, W, H - horizon);
    ctx.clip();
    const lineA = 0.18 + 0.5 * inp.bass * inp.fx + 0.2 * inp.beat;
    ctx.strokeStyle = `hsla(${hue2},100%,60%,${lineA})`;
    ctx.lineWidth = 1.2;
    const vx = W / 2;
    for (let k = -14; k <= 14; k++) {
      ctx.beginPath();
      ctx.moveTo(vx + k * 18, horizon);
      ctx.lineTo(vx + k * W * 0.18, H);
      ctx.stroke();
    }
    const phase = (inp.scroll * 0.02) % 1;
    for (let k = 0; k < 14; k++) {
      const z = (k + 1 - phase) / 14;
      const y = horizon + (H - horizon) * z * z;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Aurora drift: ribbons of light that brighten with the mids, soft hills, rising motes. */
  private aurora(ctx: CanvasRenderingContext2D, W: number, H: number, inp: BackdropInput) {
    const { hue, hue2, seed } = this.th;
    this.sky(ctx, W, H, [
      [0, `hsl(${hue + 40},55%,6%)`],
      [0.6, `hsl(${hue},45%,12%)`],
      [1, `hsl(${hue - 20},40%,8%)`],
    ]);
    for (let i = 0; i < 70; i++) {
      const sx = (rnd(seed, i) * W * 1.5 - inp.scroll * 0.03) % (W * 1.5);
      const tw = 0.3 + 0.7 * Math.abs(Math.sin(inp.t * (0.5 + rnd(seed, i + 99)) + i));
      ctx.fillStyle = `rgba(230,240,255,${0.15 + 0.4 * tw * (0.5 + inp.high)})`;
      ctx.fillRect((sx + W * 1.5) % (W * 1.5), rnd(seed + 3, i) * H * 0.5, 1.4, 1.4);
    }
    // Ribbons: one path and one gradient per band; brightness follows the mids, scaled by energy.
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let b = 0; b < 3; b++) {
      const h = b === 1 ? hue2 : hue + b * 20;
      const amp = 0.08 + 0.05 * b;
      const top: number[] = [];
      const len: number[] = [];
      for (let x = 0; x <= W + 12; x += 12) {
        const wx = (x + inp.scroll * (0.05 + b * 0.02)) / 220;
        top.push(H * (0.18 + 0.1 * b) + Math.sin(wx * 2 + inp.t * 0.35 + b) * H * amp + (noise(seed + b, wx) - 0.5) * H * 0.12);
        len.push(H * (0.12 + 0.14 * noise(seed + 11 + b, wx * 1.7 + inp.t * 0.05)));
      }
      const y0 = Math.min(...top);
      const y1 = Math.max(...top.map((y, i) => y + len[i]));
      const a = 0.06 + 0.2 * inp.mid * (0.4 + inp.fx);
      const g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, `hsla(${h},90%,65%,0)`);
      g.addColorStop(0.35, `hsla(${h},90%,65%,${a})`);
      g.addColorStop(1, `hsla(${h},90%,55%,0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      top.forEach((y, i) => (i ? ctx.lineTo(i * 12, y) : ctx.moveTo(0, y)));
      for (let i = top.length - 1; i >= 0; i--) ctx.lineTo(i * 12, top[i] + len[i]);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    this.ridge(ctx, W, H, inp, { k: 0.12, base: H * 0.72, amp: H * 0.22, freq: 340, seed: seed + 21, fill: `hsla(${hue},35%,10%,0.9)` });
    this.ridge(ctx, W, H, inp, { k: 0.3, base: H * 0.86, amp: H * 0.2, freq: 260, seed: seed + 22, fill: `hsla(${hue},30%,6%,0.95)` });
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const motes = 18 + Math.round(30 * inp.fx);
    for (let i = 0; i < motes; i++) {
      const life = (inp.t * (0.05 + 0.05 * rnd(seed, i)) + rnd(seed + 2, i)) % 1;
      const x = ((rnd(seed + 4, i) * W - inp.scroll * 0.2) % W + W) % W;
      const y = H * (1 - life);
      this.glow(ctx, x, y, 6 + 6 * inp.high, `hsla(${hue2},90%,75%,ALPHA)`, 0.3 * Math.sin(life * Math.PI));
    }
    ctx.restore();
  }

  /** Storm front: rolling clouds, jagged monoliths, rain, and lightning on strong kicks in intense passages. */
  private storm(ctx: CanvasRenderingContext2D, W: number, H: number, inp: BackdropInput) {
    const { hue, hue2, seed, variant } = this.th;
    this.sky(ctx, W, H, [
      [0, `hsl(${hue},30%,5%)`],
      [0.5, `hsl(${hue},28%,10%)`],
      [1, `hsl(${hue2},35%,6%)`],
    ]);
    for (let layer = 0; layer < 3; layer++) {
      for (let i = 0; i < 9; i++) {
        const x = (((rnd(seed + layer, i) * W * 1.6 - inp.scroll * (0.04 + layer * 0.04) - inp.t * 6 * (layer + 1)) % (W * 1.6)) + W * 1.6) % (W * 1.6) - W * 0.3;
        const y = H * (0.08 + 0.12 * layer + rnd(seed + 5, i) * 0.08);
        const r = W * (0.12 + rnd(seed + 6, i) * 0.12);
        this.glow(ctx, x, y, r, `hsla(${hue},20%,${18 + layer * 4}%,ALPHA)`, 0.55);
      }
    }
    // Lightning: only on a strong kick while the analysed energy is high.
    if (inp.kick > 0.6 && inp.fx > 0.45 && inp.t - this.lastKickBolt > 0.9) {
      this.lastKickBolt = inp.t;
      const pts: [number, number][] = [];
      let x = W * (0.2 + Math.random() * 0.6);
      for (let y = 0; y < H * 0.6; y += H * 0.05) {
        pts.push([x, y]);
        x += (Math.random() - 0.5) * 50;
      }
      this.bolt = { pts, life: 1 };
    }
    if (this.bolt) {
      const b = this.bolt;
      ctx.fillStyle = `hsla(${hue2},60%,80%,${0.18 * b.life})`;
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = `rgba(240,245,255,${b.life})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      b.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      b.life *= 0.82;
      if (b.life < 0.05) this.bolt = null;
    }
    this.ridge(ctx, W, H, inp, { k: 0.1, base: H * 0.7, amp: H * 0.35, freq: 120, seed: seed + 31, fill: `hsl(${hue},28%,15%)`, jag: 1.5 });
    this.ridge(ctx, W, H, inp, { k: 0.25, base: H * 0.85, amp: H * 0.3, freq: 90, seed: seed + 32, fill: `hsl(${hue},28%,9%)`, jag: 2 });
    if (variant === 1) this.glow(ctx, W * 0.5, H * 0.95, W * 0.6, `hsla(${hue2},90%,50%,ALPHA)`, 0.1 + 0.25 * inp.bass * inp.fx);
    ctx.strokeStyle = `rgba(200,215,235,${0.12 + 0.2 * inp.fx})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const drops = 40 + Math.round(90 * inp.fx);
    for (let i = 0; i < drops; i++) {
      const x = ((rnd(seed + 40, i) * W - inp.t * 120 - inp.scroll * 0.4) % W + W) % W;
      const y = ((rnd(seed + 41, i) * H + inp.t * 700) % H + H) % H;
      ctx.moveTo(x, y);
      ctx.lineTo(x - 6, y + 16);
    }
    ctx.stroke();
  }

  /** Bloom fields: a bright sky, a rotating sun, rolling coloured hills and confetti that bounces on the beat. */
  private bloom(ctx: CanvasRenderingContext2D, W: number, H: number, inp: BackdropInput) {
    const { hue, hue2, seed } = this.th;
    this.sky(ctx, W, H, [
      [0, `hsl(${hue + 180},70%,62%)`],
      [0.6, `hsl(${hue + 200},70%,80%)`],
      [1, `hsl(${hue},80%,85%)`],
    ]);
    const cx = W * 0.78;
    const cy = H * 0.2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(inp.t * 0.15 + inp.beat * 0.05);
    ctx.fillStyle = `hsla(${hue},100%,70%,${0.18 + 0.2 * inp.fx})`;
    for (let i = 0; i < 12; i++) {
      ctx.rotate(Math.PI / 6);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(W, -30);
      ctx.lineTo(W, 30);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = `hsl(${hue + 10},100%,62%)`;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.min(W, H) * 0.07 * (1 + 0.08 * inp.beat), 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 5; i++) {
      const x = ((rnd(seed, i) * W * 1.4 - inp.scroll * 0.06 - inp.t * 8) % (W * 1.4) + W * 1.4) % (W * 1.4) - W * 0.2;
      const y = H * (0.1 + rnd(seed + 1, i) * 0.25);
      ctx.fillStyle = "rgba(255,255,255,0.75)";
      for (let k = 0; k < 4; k++) {
        ctx.beginPath();
        ctx.arc(x + k * 22, y - (k % 2) * 10, 18 + (k % 2) * 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const hills = [
      { k: 0.08, base: 0.66, amp: 0.18, h: hue2, l: 62 },
      { k: 0.18, base: 0.76, amp: 0.16, h: hue2 + 30, l: 50 },
      { k: 0.35, base: 0.88, amp: 0.14, h: hue + 120, l: 40 },
    ];
    hills.forEach((hl, i) =>
      this.ridge(ctx, W, H, inp, { k: hl.k, base: H * hl.base, amp: H * hl.amp, freq: 300 - i * 60, seed: seed + 50 + i, fill: `hsl(${hl.h},60%,${hl.l}%)` }),
    );
    const n = 20 + Math.round(40 * inp.fx);
    for (let i = 0; i < n; i++) {
      const x = ((rnd(seed + 60, i) * W - inp.scroll * 0.5) % W + W) % W;
      const fall = (inp.t * (0.05 + 0.08 * rnd(seed + 61, i)) + rnd(seed + 62, i)) % 1;
      const y = H * fall - inp.beat * 8 * inp.fx;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(inp.t * 3 + i);
      ctx.fillStyle = `hsl(${(hue + i * 47) % 360},90%,60%)`;
      ctx.fillRect(-3, -1.5, 6, 3);
      ctx.restore();
    }
  }

  /** Night cosmos: deep sky, twinkling stars, nebula clouds, a moon and shooting stars at peaks. */
  private cosmos(ctx: CanvasRenderingContext2D, W: number, H: number, inp: BackdropInput) {
    const { hue, hue2, seed, variant } = this.th;
    this.sky(ctx, W, H, [
      [0, `hsl(${hue},55%,4%)`],
      [0.7, `hsl(${hue},45%,9%)`],
      [1, `hsl(${hue + 20},40%,12%)`],
    ]);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 5; i++) {
      const x = ((rnd(seed, i) * W * 1.6 - inp.scroll * 0.02) % (W * 1.6) + W * 1.6) % (W * 1.6) - W * 0.3;
      this.glow(ctx, x, H * (0.15 + rnd(seed + 1, i) * 0.4), W * (0.18 + rnd(seed + 2, i) * 0.2), `hsla(${i % 2 ? hue2 : hue},70%,45%,ALPHA)`, 0.12 + 0.1 * inp.mid * inp.fx);
    }
    for (let i = 0; i < 160; i++) {
      const x = ((rnd(seed + 3, i) * W * 2 - inp.scroll * (0.01 + 0.03 * rnd(seed + 4, i))) % (W * 2) + W * 2) % (W * 2);
      if (x > W) continue;
      const tw = 0.4 + 0.6 * Math.abs(Math.sin(inp.t * (0.3 + rnd(seed + 5, i) * 2) + i));
      const s = rnd(seed + 6, i) < 0.08 ? 2.2 : 1.1;
      ctx.fillStyle = `rgba(235,235,255,${(0.2 + 0.6 * tw) * (0.6 + 0.6 * inp.high)})`;
      ctx.fillRect(x, rnd(seed + 7, i) * H * 0.75, s, s);
    }
    ctx.restore();
    const mx = W * (variant ? 0.25 : 0.75);
    const my = H * 0.2;
    const mr = Math.min(W, H) * 0.06;
    this.glow(ctx, mx, my, mr * 4, `hsla(${hue2},40%,85%,ALPHA)`, 0.18);
    ctx.fillStyle = "hsl(220,30%,88%)";
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `hsl(${hue},55%,6%)`;
    ctx.beginPath();
    ctx.arc(mx + mr * 0.45, my - mr * 0.15, mr * 0.95, 0, Math.PI * 2);
    ctx.fill();
    if (!this.shoot && inp.fx > 0.55 && inp.kick > 0.5 && Math.random() < 0.08) this.shoot = { x: W * Math.random(), y: H * 0.1 * Math.random(), life: 1 };
    if (this.shoot) {
      const s = this.shoot;
      ctx.strokeStyle = `rgba(255,255,255,${s.life})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x - 80, s.y + 30);
      ctx.stroke();
      s.x += 14;
      s.y -= 5;
      s.life *= 0.9;
      if (s.life < 0.05) this.shoot = null;
    }
    this.ridge(ctx, W, H, inp, { k: 0.08, base: H * 0.82, amp: H * 0.14, freq: 260, seed: seed + 70, fill: `hsl(${hue},40%,6%)` });
  }

  /** Lantern grove: layered tree lines, warm haze and fireflies that glow with the mids. */
  private grove(ctx: CanvasRenderingContext2D, W: number, H: number, inp: BackdropInput) {
    const { hue, hue2, seed, variant } = this.th;
    this.sky(ctx, W, H, variant
      ? [
          [0, `hsl(${hue + 190},45%,10%)`],
          [0.7, `hsl(${hue + 200},35%,18%)`],
          [1, `hsl(${hue},40%,14%)`],
        ]
      : [
          [0, `hsl(${hue + 200},35%,22%)`],
          [0.55, `hsl(${hue},70%,40%)`],
          [1, `hsl(${hue + 10},80%,28%)`],
        ]);
    this.glow(ctx, W * 0.3, H * 0.62, W * 0.5, `hsla(${hue},90%,60%,ALPHA)`, 0.18 + 0.1 * inp.bass * inp.fx);
    const layers = [
      { k: 0.08, base: 0.7, l: variant ? 12 : 20, size: 60 },
      { k: 0.2, base: 0.8, l: variant ? 8 : 13, size: 80 },
      { k: 0.4, base: 0.92, l: variant ? 5 : 8, size: 110 },
    ];
    layers.forEach((ly, li) => {
      const off = inp.scroll * ly.k;
      const step = ly.size * 0.55;
      let i = Math.floor(off / step) - 1;
      ctx.fillStyle = `hsl(${hue + 150},30%,${ly.l}%)`;
      ctx.fillRect(0, H * ly.base, W, H);
      for (let x = -(off % step) - step; x < W + step; x += step, i++) {
        const h = ly.size * (0.9 + rnd(seed + li, i) * 1.1);
        const w = ly.size * (0.35 + rnd(seed + 10 + li, i) * 0.3);
        const y = H * ly.base;
        ctx.beginPath();
        if (rnd(seed + 20 + li, i) > 0.5) {
          ctx.moveTo(x, y);
          ctx.lineTo(x + w / 2, y - h);
          ctx.lineTo(x + w, y);
        } else {
          ctx.ellipse(x + w / 2, y - h * 0.55, w * 0.6, h * 0.5, 0, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    });
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const flies = 16 + Math.round(30 * inp.fx);
    for (let i = 0; i < flies; i++) {
      const x = ((rnd(seed + 30, i) * W + Math.sin(inp.t * 0.5 + i) * 30 - inp.scroll * 0.3) % W + W) % W;
      const y = H * (0.45 + rnd(seed + 31, i) * 0.45) + Math.cos(inp.t * 0.7 + i) * 15;
      const blink = 0.5 + 0.5 * Math.sin(inp.t * (1 + rnd(seed + 32, i) * 2) + i * 3);
      this.glow(ctx, x, y, 7 + 5 * inp.mid, `hsla(${hue2 - 60},100%,70%,ALPHA)`, (0.15 + 0.6 * blink) * (0.5 + inp.mid));
    }
    ctx.restore();
  }

  /** Crystal cavern: stalactites, stalagmites and crystals that pulse with the bass. */
  private cavern(ctx: CanvasRenderingContext2D, W: number, H: number, inp: BackdropInput) {
    const { hue, hue2, seed } = this.th;
    this.sky(ctx, W, H, [
      [0, `hsl(${hue},40%,4%)`],
      [0.5, `hsl(${hue},35%,9%)`],
      [1, `hsl(${hue},40%,4%)`],
    ]);
    for (const [k, l, size] of [
      [0.12, 9, 70],
      [0.3, 6, 100],
    ] as const) {
      const off = inp.scroll * k;
      const step = size * 0.7;
      let i = Math.floor(off / step) - 1;
      ctx.fillStyle = `hsl(${hue},30%,${l}%)`;
      for (let x = -(off % step) - step; x < W + step; x += step, i++) {
        const h1 = size * (0.6 + rnd(seed + k * 10, i) * 1.4);
        const h2 = size * (0.4 + rnd(seed + k * 20, i) * 1.0);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + step * 0.5, h1);
        ctx.lineTo(x + step, 0);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x + step * 0.2, H);
        ctx.lineTo(x + step * 0.6, H - h2);
        ctx.lineTo(x + step * 1.1, H);
        ctx.fill();
      }
    }
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const off = inp.scroll * 0.22;
    for (let i = Math.floor(off / 140) - 1, x = -(off % 140) - 140; x < W + 140; x += 140, i++) {
      if (rnd(seed + 80, i) < 0.4) continue;
      const cy = H * (0.6 + rnd(seed + 81, i) * 0.3);
      const s = 18 + rnd(seed + 82, i) * 26;
      const pulse = 0.3 + 0.7 * inp.bass * (0.4 + inp.fx);
      this.glow(ctx, x, cy, s * 3, `hsla(${hue2},100%,60%,ALPHA)`, 0.25 * pulse);
      ctx.fillStyle = `hsla(${hue2},90%,${55 + 20 * pulse}%,0.85)`;
      ctx.beginPath();
      ctx.moveTo(x, cy - s);
      ctx.lineTo(x + s * 0.35, cy);
      ctx.lineTo(x, cy + s * 0.5);
      ctx.lineTo(x - s * 0.35, cy);
      ctx.closePath();
      ctx.fill();
    }
    for (let i = 0; i < 40; i++) {
      const x = ((rnd(seed + 90, i) * W - inp.t * 6 - inp.scroll * 0.1) % W + W) % W;
      const y = ((rnd(seed + 91, i) * H + inp.t * 10) % H + H) % H;
      ctx.fillStyle = `hsla(${hue2},60%,80%,${0.15 + 0.3 * inp.high})`;
      ctx.fillRect(x, y, 1.5, 1.5);
    }
    ctx.restore();
  }

  /** First light: a low sun with god rays, soft mountains and cloud bands. */
  private dawn(ctx: CanvasRenderingContext2D, W: number, H: number, inp: BackdropInput) {
    const { hue, hue2, seed } = this.th;
    this.sky(ctx, W, H, [
      [0, `hsl(${hue2},45%,45%)`],
      [0.55, `hsl(${hue + 20},75%,72%)`],
      [0.8, `hsl(${hue},85%,68%)`],
      [1, `hsl(${hue - 10},60%,55%)`],
    ]);
    const cx = W * 0.4;
    const cy = H * 0.66;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 9; i++) {
      const a = -Math.PI + (i / 8) * Math.PI + Math.sin(inp.t * 0.1 + i) * 0.05;
      ctx.fillStyle = `hsla(${hue + 30},100%,85%,${0.05 + 0.1 * inp.fx})`;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a - 0.05) * W, cy + Math.sin(a - 0.05) * W);
      ctx.lineTo(cx + Math.cos(a + 0.05) * W, cy + Math.sin(a + 0.05) * W);
      ctx.closePath();
      ctx.fill();
    }
    this.glow(ctx, cx, cy, Math.min(W, H) * 0.3, `hsla(${hue + 30},100%,80%,ALPHA)`, 0.5 + 0.2 * inp.bass * inp.fx);
    ctx.restore();
    ctx.fillStyle = "rgba(255,250,240,0.35)";
    for (let i = 0; i < 4; i++) {
      const y = H * (0.18 + i * 0.08);
      const x = ((rnd(seed, i) * W - inp.scroll * (0.03 + i * 0.01) - inp.t * 4) % (W * 1.5) + W * 1.5) % (W * 1.5) - W * 0.25;
      ctx.beginPath();
      ctx.ellipse(x, y, W * 0.22, 7 + i * 2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    this.ridge(ctx, W, H, inp, { k: 0.08, base: H * 0.74, amp: H * 0.24, freq: 320, seed: seed + 100, fill: `hsla(${hue2},30%,45%,0.75)` });
    this.ridge(ctx, W, H, inp, { k: 0.2, base: H * 0.86, amp: H * 0.18, freq: 240, seed: seed + 101, fill: `hsla(${hue2},35%,30%,0.9)` });
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 20 + Math.round(20 * inp.fx); i++) {
      const life = (inp.t * 0.04 + rnd(seed + 110, i)) % 1;
      const x = ((rnd(seed + 111, i) * W - inp.scroll * 0.25) % W + W) % W;
      this.glow(ctx, x, H * (0.95 - 0.6 * life), 5, `hsla(${hue + 30},100%,85%,ALPHA)`, 0.4 * Math.sin(life * Math.PI) * (0.5 + inp.high));
    }
    ctx.restore();
  }
}

