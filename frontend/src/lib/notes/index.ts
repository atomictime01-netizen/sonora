import { GD_LEVELS } from "./gd-levels";
import type { Note } from "./types";

export type { Block, Chapter, Figure, Note, Outcome } from "./types";

/** Newest first. */
export const NOTES: Note[] = [GD_LEVELS];

export function noteDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
