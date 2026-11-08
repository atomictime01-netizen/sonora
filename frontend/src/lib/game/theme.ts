import type { AnalysisResult } from "../types";
import { valenceHue } from "../drops";

/*
  A visual identity for each song, derived from its analysis. One of eight worlds is chosen by
  scoring the song's genre/style tags, moods, open-vocabulary descriptors and core scores; the
  palette then comes from the valence and the key, and a seed from the analysis id varies the
  layout, so two songs that land in the same world still look different.
*/

export type World = "neon" | "aurora" | "storm" | "bloom" | "cosmos" | "grove" | "cavern" | "dawn";

export interface Theme {
  world: World;
  seed: number;
  /** Variant flag inside a world (e.g. dusk vs. night), chosen from the song. */
  variant: 0 | 1;
  hue: number; // main hue
  hue2: number; // accent hue
  sat: number;
  light: number; // 0–1 overall brightness of the sky
  energy: number; // 0–1
  /** Gameplay colours, chosen for contrast against this world. */
  edge: string;
  fill: string;
  hazard: string;
  hazardEdge: string;
  label: string;
  why: string;
}

const WORLD_LABEL: Record<World, string> = {
  neon: "Neon grid",
  aurora: "Aurora drift",
  storm: "Storm front",
  bloom: "Bloom fields",
  cosmos: "Night cosmos",
  grove: "Lantern grove",
  cavern: "Crystal cavern",
  dawn: "First light",
};

function hashString(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const has = (text: string, words: string[]) => words.reduce((n, w) => n + (text.includes(w) ? 1 : 0), 0);

export function deriveTheme(r: AnalysisResult): Theme {
  const sc = (k: keyof AnalysisResult["scores"]) => r.scores?.[k]?.value ?? 50;
  const E = sc("energy");
  const V = sc("valence");
  const A = sc("acousticness");
  const D = sc("danceability");
  const I = sc("instrumentalness");
  const X = sc("emotional_intensity");
  const genres = (r.styles ?? [])
    .slice(0, 4)
    .map((s) => `${s.genre} ${s.style}`)
    .join(" ")
    .toLowerCase();
  const moods = [
    ...r.moods.slice(0, 6).map((m) => m.name),
    ...(r.mood_summary?.open_vocabulary ?? []).slice(0, 6).map((o) => o.term),
  ]
    .join(" ")
    .toLowerCase();
  const centroid = Number(r.fingerprint?.spectral_centroid_hz) || 1800;

  const electronic = has(genres, ["electronic", "house", "techno", "trance", "edm", "synth", "electro", "dubstep", "drum n bass", "disco"]);
  const heavy = has(genres, ["metal", "hardcore", "industrial", "punk", "rock"]);
  const folk = has(genres, ["folk", "country", "acoustic", "neofolk", "jazz", "blues", "singer"]);
  const classical = has(genres, ["classical", "neo-classical", "contemporary", "ambient", "score"]);

  const scores: Record<World, number> = {
    neon:
      0.45 * D + 0.35 * E - 0.3 * A + 22 * electronic + 14 * has(moods, ["futuristic", "retro", "groovy", "hypnotic", "funky", "party", "electronic"]),
    aurora:
      0.35 * (100 - E) + 0.2 * I + 16 * has(moods, ["ethereal", "dream", "atmospheric", "spiritual", "floating", "hypnotic", "cold"]) +
      12 * has(genres, ["dream pop", "ethereal", "shoegaze", "ambient"]),
    storm:
      0.3 * X + 0.3 * E + 0.35 * (100 - V) + 16 * has(moods, ["aggressive", "dark", "tense", "powerful", "cinematic", "heroic", "industrial", "claustrophobic", "anthemic"]) +
      10 * heavy,
    bloom: 0.5 * V + 0.3 * D + 0.2 * E + 16 * has(moods, ["happy", "joyful", "playful", "uplifting", "euphoric", "whimsical", "carefree", "explosive"]),
    cosmos:
      0.4 * (100 - V) + 0.35 * (100 - E) + 14 * has(moods, ["sad", "melancholic", "lonely", "somber", "bittersweet", "nostalgic", "tender"]) + 8 * classical,
    grove: 0.45 * A + 0.15 * V + 14 * has(moods, ["warm", "intimate", "cozy", "romantic", "vintage", "sentimental", "sultry", "folk"]) + 12 * folk,
    cavern: 0.2 * (100 - V) + 0.2 * E + 18 * has(moods, ["enigmatic", "mysterious", "tense", "anxious", "noir", "claustrophobic", "eerie"]),
    dawn: 0.3 * V + 0.25 * A + 16 * has(moods, ["hopeful", "pastoral", "spiritual", "lush", "polished", "meditative", "relaxed"]) + 6 * classical,
  };
  const world = (Object.keys(scores) as World[]).sort((a, b) => scores[b] - scores[a])[0];
  const seed = hashString(r.id || r.track.title);

  // Palette: valence sets the base hue, the key nudges it, so songs in one world still differ.
  const key = String(r.fingerprint?.key ?? "");
  const tonic = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"].indexOf(key.split(" ")[0]);
  const keyShift = tonic >= 0 ? (tonic - 6) * 5 : 0;
  const base: Record<World, number> = { neon: 300, aurora: 175, storm: 220, bloom: 35, cosmos: 245, grove: 30, cavern: 200, dawn: 25 };
  const hue = (base[world] + 0.35 * (valenceHue(V) - 290) + keyShift + 360) % 360;
  const accentOffset: Record<World, number> = { neon: 150, aurora: 80, storm: 170, bloom: 140, cosmos: 60, grove: 110, cavern: 150, dawn: 190 };
  const hue2 = (hue + accentOffset[world]) % 360;
  const variant: 0 | 1 = (world === "neon" ? centroid > 2200 : world === "storm" ? X > 55 : world === "grove" ? V < 45 : V > 50) ? 1 : 0;
  const light = world === "bloom" || world === "dawn" ? 0.55 + 0.2 * (V / 100) : world === "neon" || world === "storm" ? 0.18 : 0.28;

  const bright = light > 0.45;
  const edge = `hsl(${hue2},${bright ? 70 : 95}%,${bright ? 38 : 68}%)`;
  const fill = bright ? `hsla(${hue},35%,22%,0.92)` : `hsla(${hue},40%,9%,0.92)`;
  const hazardHue = world === "storm" || world === "cavern" ? 48 : world === "bloom" || world === "dawn" ? 350 : 8;
  const hazard = `hsl(${hazardHue},95%,${bright ? 50 : 62}%)`;
  const hazardEdge = bright ? "rgba(20,10,20,0.9)" : "rgba(255,240,230,0.95)";

  const reasons: Record<World, string> = {
    neon: "danceable, electronic and driving",
    aurora: "airy, atmospheric and dreamlike",
    storm: "dark, tense and powerful",
    bloom: "bright, playful and upbeat",
    cosmos: "quiet, melancholic and night-like",
    grove: "acoustic, warm and intimate",
    cavern: "mysterious and uneasy",
    dawn: "hopeful, open and calm",
  };
  return {
    world,
    seed,
    variant,
    hue,
    hue2,
    sat: world === "neon" ? 90 : world === "storm" ? 45 : 65,
    light,
    energy: E / 100,
    edge,
    fill,
    hazard,
    hazardEdge,
    label: WORLD_LABEL[world],
    why: reasons[world],
  };
}
