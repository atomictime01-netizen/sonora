import type { DimensionKey } from "./types";

export const DIMENSIONS: DimensionKey[] = [
  "energy",
  "danceability",
  "valence",
  "acousticness",
  "instrumentalness",
  "emotional_intensity",
];

// Validated with the dataviz validator against the #111118 panel surface (dark mode).
export const DIM_COLOR: Record<DimensionKey, string> = {
  energy: "#d55181",
  danceability: "#c98500",
  valence: "#3987e5",
  acousticness: "#199e70",
  instrumentalness: "#9085e9",
  emotional_intensity: "#008300",
};

export const DIM_LABEL: Record<DimensionKey, string> = {
  energy: "Energy",
  danceability: "Danceability",
  valence: "Valence",
  acousticness: "Acousticness",
  instrumentalness: "Instrumentalness",
  emotional_intensity: "Emotional Intensity",
};

export const DIM_SHORT: Record<DimensionKey, string> = {
  energy: "NRG",
  danceability: "DNC",
  valence: "VAL",
  acousticness: "ACO",
  instrumentalness: "INS",
  emotional_intensity: "EMO",
};

// End labels on the 0-100 tuner scales.
export const DIM_POLES: Record<DimensionKey, [string, string]> = {
  energy: ["subdued", "explosive"],
  danceability: ["static", "groove"],
  valence: ["dark", "euphoric"],
  acousticness: ["electronic", "acoustic"],
  instrumentalness: ["vocal", "instrumental"],
  emotional_intensity: ["restrained", "charged"],
};

// Comparison tracks: first three categorical slots, validated all-pairs.
export const TRACK_COLORS = ["#3987e5", "#d95926", "#199e70"];

export const MOOD_GROUP_ORDER = ["Positive", "Negative", "Energy", "Atmospheric"] as const;

export const EVENT_GLYPH: Record<string, string> = {
  energy_surge: "surge",
  dynamic_drop: "drop",
  rhythmic_entrance: "beat in",
  harmonic_shift: "harmony",
  key_change: "key",
  instrumentation_change: "timbre",
  vocal_entrance: "vox in",
  emotional_peak: "peak",
};
