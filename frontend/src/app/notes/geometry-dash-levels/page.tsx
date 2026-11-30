import type { Metadata } from "next";
import { NoteArticle } from "@/components/notes/NoteArticle";
import { GD_LEVELS } from "@/lib/notes/gd-levels";

export const metadata: Metadata = { title: "How the Geometry Dash level tab was built", description: GD_LEVELS.summary };

export default function GdLevelsNote() {
  return <NoteArticle note={GD_LEVELS} />;
}
