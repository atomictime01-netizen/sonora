import { PH, PW, SPIKE_H, type Block, type Spike, type Tunnel, type Vehicle } from "./level";

/*
  Runner physics for every vehicle, shared by the game engine, the level generator (which flies
  each section's planned inputs through it to get a reference path) and the level checker.

  x is song time (seconds), y is in jump heights. gdir is the gravity direction (1 = falls down,
  -1 = falls up). Integration is exact under constant acceleration.

    cube    press: jump (hold at the apex to glide)
    robot   press: jump; holding keeps rising for up to `boost` seconds → variable height
    ship    hold: accelerate up, release: accelerate down (velocity capped)
    ufo     press: an upward impulse, also in mid-air
    wave    hold: move diagonally up, release: diagonally down
    ball    press on a surface: flip gravity and fall to the other side
    spider  press on a surface: teleport straight to the other side, gravity flips
*/

export interface PhysicsParams {
  g: number;
  v0: number;
  maxHover: number;
  waveV: number;
}

export interface Body {
  x: number;
  y: number;
  vy: number;
  gdir: 1 | -1;
  mode: Vehicle;
  grounded: boolean;
  canHover: boolean;
  hoverUsed: number;
  leftGround: number;
  boostUntil: number;
}

export interface StepEvents {
  landed: boolean;
  crash: Block | Tunnel | null;
  spike: Spike | null;
  pit: boolean;
}

export interface Near {
  blocks: Block[];
  spikes: Spike[];
  tunnels: Tunnel[];
}

export function newBody(y = 0, mode: Vehicle = "cube"): Body {
  return { x: 0, y, vy: 0, gdir: 1, mode, grounded: true, canHover: false, hoverUsed: 0, leftGround: -1, boostUntil: 0 };
}

/** Per-vehicle constants derived from the level's jump. */
export function vehicleConsts(P: PhysicsParams) {
  return {
    robotV: 0.8 * P.v0,
    robotBoost: 0.14,
    ufoG: 0.55 * P.g,
    ufoV: 0.62 * P.v0,
    ufoMaxFall: 0.8 * P.v0,
    ballG: 0.85 * P.g,
    shipA: 0.4 * P.g,
    shipV: 0.5 * P.v0,
  };
}

const overlapX = (x: number, k: { x0: number; x1: number }) => x + PW / 2 > k.x0 && x - PW / 2 < k.x1;

export function tunnelAt(tn: Tunnel, x: number, which: "floor" | "ceil") {
  const arr = which === "floor" ? tn.floor : tn.ceil;
  const f = (x - tn.x0) / tn.dx;
  const i = Math.max(0, Math.min(arr.length - 2, Math.floor(f)));
  const k = Math.max(0, Math.min(1, f - i));
  return arr[i] + (arr[i + 1] - arr[i]) * k;
}

/** Blocks, spikes and tunnels near [a, b] (lists sorted by start). */
export function nearby(L: { blocks: Block[]; spikes: Spike[]; tunnels: Tunnel[] }, a: number, b: number): Near {
  const blocks: Block[] = [];
  for (const k of L.blocks) {
    if (k.x0 > b) break;
    if (k.x1 >= a) blocks.push(k);
  }
  const spikes: Spike[] = [];
  for (const s of L.spikes) {
    if (s.x > b) break;
    if (s.x + s.w >= a) spikes.push(s);
  }
  const tunnels = L.tunnels.filter((t) => t.x1 >= a && t.x0 <= b);
  return { blocks, spikes, tunnels };
}

/** Is the body resting on a surface on its gravity side? */
function supported(b: Body, near: Near, x: number) {
  for (const k of near.blocks) {
    if (!overlapX(x, k)) continue;
    if (b.gdir === 1 && k.kind !== "ceiling" && Math.abs(k.top - b.y) < 1e-4) return true;
    if (b.gdir === -1 && Math.abs(k.bottom - (b.y + PH)) < 1e-4) return true;
  }
  for (const tn of near.tunnels) {
    if (tn.hazard || x < tn.x0 || x > tn.x1) continue;
    if (b.gdir === 1 && Math.abs(tunnelAt(tn, x, "floor") - b.y) < 2e-3) return true;
    if (b.gdir === -1 && Math.abs(tunnelAt(tn, x, "ceil") - (b.y + PH)) < 2e-3) return true;
  }
  return false;
}

/** A press. Returns "jump" | "flip" | "teleport" | null for effects. */
export function press(b: Body, P: PhysicsParams, near: Near, x: number): "jump" | "flip" | "teleport" | null {
  const V = vehicleConsts(P);
  const coyote = !b.grounded && b.leftGround >= 0 && x - b.leftGround <= 0.07 && b.gdir * b.vy <= 0;
  const onSurface = b.grounded || coyote;
  switch (b.mode) {
    case "cube":
      if (!onSurface) return null;
      b.vy = b.gdir * P.v0;
      b.canHover = true;
      b.hoverUsed = 0;
      break;
    case "robot":
      if (!onSurface) return null;
      b.vy = b.gdir * V.robotV;
      b.boostUntil = x + V.robotBoost;
      break;
    case "ufo":
      b.vy = b.gdir * V.ufoV;
      break;
    case "ball":
      if (!onSurface) return null;
      b.gdir = b.gdir === 1 ? -1 : 1;
      b.vy = b.gdir * 0.8;
      b.grounded = false;
      b.leftGround = -1;
      return "flip";
    case "spider": {
      if (!onSurface) return null;
      // Teleport to the nearest surface on the other side.
      let target: number | null = null;
      for (const k of near.blocks) {
        if (!overlapX(x, k)) continue;
        if (b.gdir === 1 && k.bottom >= b.y + PH - 1e-3 && (target === null || k.bottom - PH < target)) target = k.bottom - PH;
        if (b.gdir === -1 && k.kind !== "ceiling" && k.top <= b.y + 1e-3 && (target === null || k.top > target)) target = k.top;
      }
      for (const tn of near.tunnels) {
        if (tn.hazard || x < tn.x0 || x > tn.x1) continue;
        const v = b.gdir === 1 ? tunnelAt(tn, x, "ceil") - PH : tunnelAt(tn, x, "floor");
        if (target === null || (b.gdir === 1 ? v < target : v > target)) target = v;
      }
      b.gdir = b.gdir === 1 ? -1 : 1;
      b.vy = 0;
      b.leftGround = -1;
      if (target !== null) {
        b.y = target;
        b.grounded = true;
        return "teleport";
      }
      b.grounded = false;
      return "flip";
    }
    default:
      return null;
  }
  b.grounded = false;
  b.leftGround = -1;
  return "jump";
}

export function release(b: Body, x: number) {
  if (b.mode === "robot") b.boostUntil = Math.min(b.boostUntil, x);
}

export function setVehicle(b: Body, mode: Vehicle) {
  if (b.mode === mode) return;
  b.mode = mode;
  b.canHover = false;
  b.boostUntil = 0;
  if (mode === "cube" || mode === "robot") b.gdir = 1;
  if (mode === "wave" || mode === "ship") b.vy = 0;
}

export function step(b: Body, P: PhysicsParams, near: Near, x: number, dt: number, holding: boolean, invulnerable: boolean): StepEvents {
  const V = vehicleConsts(P);
  const ev: StepEvents = { landed: false, crash: null, spike: null, pit: false };
  b.x = x;
  const flying = b.mode === "ship" || b.mode === "wave";
  if (flying) b.grounded = false;
  else if (b.grounded && !supported(b, near, x)) {
    b.grounded = false;
    b.leftGround = x;
    if (b.mode !== "ufo") b.vy = 0;
  }
  const prevY = b.y;
  if (!b.grounded) {
    const grav = (g: number) => {
      const a = -b.gdir * g;
      b.y += b.vy * dt + 0.5 * a * dt * dt;
      b.vy += a * dt;
    };
    switch (b.mode) {
      case "cube":
        if (holding && b.canHover && b.gdir * b.vy <= 0 && b.hoverUsed < P.maxHover) {
          b.vy = 0;
          b.hoverUsed += dt;
        } else grav(P.g);
        break;
      case "robot":
        if (holding && x < b.boostUntil) b.y += b.vy * dt;
        else grav(P.g);
        break;
      case "ufo":
        grav(V.ufoG);
        if (b.gdir * b.vy < -V.ufoMaxFall) b.vy = -b.gdir * V.ufoMaxFall;
        break;
      case "ball":
      case "spider":
        grav(V.ballG);
        break;
      case "ship": {
        const a = (holding ? 1 : -1) * b.gdir * V.shipA;
        b.vy = Math.max(-V.shipV, Math.min(V.shipV, b.vy + a * dt));
        b.y += b.vy * dt;
        break;
      }
      case "wave":
        b.vy = (holding ? 1 : -1) * b.gdir * P.waveV;
        b.y += b.vy * dt;
        break;
    }
    // Surfaces: floors stop downward motion, undersides stop upward motion.
    if (b.y < prevY) {
      let top: number | null = null;
      for (const k of near.blocks) {
        if (k.kind === "ceiling" || !overlapX(x, k)) continue;
        if (prevY >= k.top - 1e-6 && b.y <= k.top && (top === null || k.top > top)) top = k.top;
      }
      for (const tn of near.tunnels) {
        if (tn.hazard || x < tn.x0 || x > tn.x1) continue;
        const f = tunnelAt(tn, x, "floor");
        if (prevY >= f - 0.05 && b.y <= f && (top === null || f > top)) top = f;
      }
      if (top !== null) {
        b.y = top;
        b.vy = 0;
        if (b.gdir === 1) {
          b.grounded = !flying;
          ev.landed = true;
          b.canHover = false;
          b.hoverUsed = 0;
        }
      }
    } else if (b.y > prevY) {
      let bottom: number | null = null;
      for (const k of near.blocks) {
        if (!overlapX(x, k)) continue;
        if (prevY + PH <= k.bottom + 1e-6 && b.y + PH > k.bottom && (bottom === null || k.bottom < bottom)) bottom = k.bottom;
      }
      for (const tn of near.tunnels) {
        if (tn.hazard || x < tn.x0 || x > tn.x1) continue;
        const c = tunnelAt(tn, x, "ceil");
        if (prevY + PH <= c + 0.05 && b.y + PH >= c && (bottom === null || c < bottom)) bottom = c;
      }
      if (bottom !== null) {
        b.y = bottom - PH;
        b.vy = 0;
        if (b.gdir === -1) {
          b.grounded = !flying;
          ev.landed = true;
          b.canHover = false;
          b.hoverUsed = 0;
        }
      }
    }
  }
  // Running into a block's side, or touching a hazard tunnel's walls.
  for (const k of near.blocks) {
    if (overlapX(x, k) && b.y < k.top - 0.03 && b.y + PH > k.bottom + 0.03) {
      ev.crash = k;
      break;
    }
  }
  if (!ev.crash) {
    for (const tn of near.tunnels) {
      if (!tn.hazard || x < tn.x0 || x > tn.x1) continue;
      if (b.y < tunnelAt(tn, x, "floor") - 0.01 || b.y + PH > tunnelAt(tn, x, "ceil") + 0.01) {
        ev.crash = tn;
        break;
      }
    }
  }
  if (!invulnerable) {
    const px0 = x - PW / 2 + 0.008;
    const px1 = x + PW / 2 - 0.008;
    for (const s of near.spikes) {
      const sx0 = s.x + Math.min(0.012, s.w * 0.15);
      const sx1 = s.x + s.w - Math.min(0.012, s.w * 0.15);
      if (px1 <= sx0 || px0 >= sx1) continue;
      const y0 = s.dir === 1 ? s.y : s.y - SPIKE_H * 0.8;
      const y1 = s.dir === 1 ? s.y + SPIKE_H * 0.75 : s.y;
      if (b.y < y1 && b.y + PH > y0) {
        ev.spike = s;
        break;
      }
    }
  }
  if (b.y < -6 || b.y > 14) ev.pit = true;
  return ev;
}

/** Where to put a cube/robot runner after a crash in plain terrain: on the surface under it, or the next one ahead. */
export function rescueSpot(L: { blocks: Block[] }, x: number, crashed: Block | null): { y: number; until: number } {
  if (crashed && crashed.kind !== "ceiling") return { y: crashed.top, until: x };
  const below = crashed?.kind === "ceiling" ? crashed.bottom : Infinity;
  let best: Block | null = null;
  for (const k of L.blocks) {
    if (k.kind === "ceiling" || !overlapX(x, k) || k.top >= below) continue;
    if (!best || k.top > best.top) best = k;
  }
  if (best) return { y: best.top, until: x };
  let next: Block | null = null;
  for (const k of L.blocks) if (k.kind !== "ceiling" && k.x0 > x && (!next || k.x0 < next.x0)) next = k;
  return { y: next?.top ?? 0, until: next ? next.x0 + PW : x };
}
