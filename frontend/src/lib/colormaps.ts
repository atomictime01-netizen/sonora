// Perceptually uniform scientific colormaps (lightness increases monotonically), sampled at
// 9 stops from matplotlib's magma / inferno / viridis and interpolated to 256 entries.

type Stop = [number, number, number];

const STOPS: Record<string, Stop[]> = {
  magma: [
    [0, 0, 4], [28, 16, 68], [79, 18, 123], [129, 37, 129], [181, 54, 122],
    [229, 80, 100], [251, 135, 97], [254, 194, 135], [252, 253, 191],
  ],
  inferno: [
    [0, 0, 4], [31, 12, 72], [85, 15, 109], [136, 34, 106], [186, 54, 85],
    [227, 89, 51], [249, 140, 10], [249, 201, 50], [252, 255, 164],
  ],
  viridis: [
    [68, 1, 84], [71, 44, 122], [59, 81, 139], [44, 113, 142], [33, 144, 141],
    [39, 173, 129], [92, 200, 99], [170, 220, 50], [253, 231, 37],
  ],
  // SONORA: near-black through the brand violet to cyan and white (monotonic lightness).
  sonora: [
    [7, 7, 11], [22, 16, 44], [48, 28, 98], [86, 52, 170], [118, 96, 230],
    [96, 150, 240], [63, 205, 240], [150, 235, 245], [240, 252, 255],
  ],
  mono: [
    [7, 7, 11], [30, 30, 38], [55, 55, 66], [82, 82, 96], [110, 110, 126],
    [140, 140, 156], [172, 172, 186], [206, 206, 216], [240, 240, 246],
  ],
};

export const COLORMAP_NAMES = ["sonora", "magma", "inferno", "viridis", "mono"] as const;
export type ColormapName = (typeof COLORMAP_NAMES)[number];

const cache = new Map<string, Uint8ClampedArray>();

export function lut(name: ColormapName): Uint8ClampedArray {
  const hit = cache.get(name);
  if (hit) return hit;
  const stops = STOPS[name];
  const out = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(t));
    const f = t - k;
    for (let c = 0; c < 3; c++) out[i * 4 + c] = stops[k][c] + (stops[k + 1][c] - stops[k][c]) * f;
    out[i * 4 + 3] = 255;
  }
  cache.set(name, out);
  return out;
}

export function lutCss(name: ColormapName, steps = 8): string {
  const l = lut(name);
  const parts = [];
  for (let i = 0; i < steps; i++) {
    const idx = Math.round((i / (steps - 1)) * 255) * 4;
    parts.push(`rgb(${l[idx]},${l[idx + 1]},${l[idx + 2]})`);
  }
  return `linear-gradient(90deg, ${parts.join(",")})`;
}
