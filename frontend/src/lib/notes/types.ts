// Build notes: long-form write-ups of how parts of SONORA were made. A note is plain data
// (chapters of blocks) so a new one needs no layout work; NoteArticle renders it.

export type Outcome = "failed" | "passed" | "partly" | "open";

export type Figure = { src: string; alt: string; caption: string; width: number; height: number; wide?: boolean };

export type Block =
  /** A paragraph. `**bold**` is the only inline markup. */
  | { kind: "p"; text: string }
  | { kind: "list"; items: string[] }
  /** Somebody's words, unedited. */
  | { kind: "quote"; text: string; by?: string }
  | { kind: "figure"; figure: Figure }
  | { kind: "pair"; figures: [Figure, Figure] }
  /** What an attempt came to, with the pass mark it was held to. */
  | { kind: "result"; outcome: Outcome; text: string }
  | { kind: "table"; head: string[]; rows: string[][]; outcomeColumn?: number };

export type Chapter = { id: string; title: string; when?: string; blocks: Block[] };

export type Note = {
  slug: string;
  title: string;
  summary: string;
  /** ISO date the note was written. */
  date: string;
  minutes: number;
  intro: string[];
  chapters: Chapter[];
};
