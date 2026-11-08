import type { AnalysisResult } from "../types";
import { api } from "../api";
import type { Chroma } from "./level";

/** Settings and data loading shared by both games. */

export const OFFSET_KEY = "sonora.game.offsetMs";

export const clampNum = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

export function readOffset(): number {
  try {
    const v = Number(localStorage.getItem(OFFSET_KEY));
    return Number.isFinite(v) ? clampNum(v, -250, 250) : 0;
  } catch {
    return 0;
  }
}

export function writeOffset(v: number) {
  try {
    localStorage.setItem(OFFSET_KEY, String(v));
  } catch {
    /* the offset lasts for this visit only */
  }
}

export async function loadChroma(r: AnalysisResult): Promise<Chroma | null> {
  if (!r.visuals?.chroma) return null;
  try {
    return { data: await api.visual(r.id, "chroma"), meta: r.visuals.chroma };
  } catch {
    return null;
  }
}

/** Any spectrogram product the analysis stored (mel, cqt, chroma …), or null. */
export async function loadVisual(r: AnalysisResult, kind: "mel" | "cqt" | "chroma") {
  const meta = r.visuals?.[kind];
  if (!meta) return null;
  try {
    return { data: await api.visual(r.id, kind), meta };
  } catch {
    return null;
  }
}
