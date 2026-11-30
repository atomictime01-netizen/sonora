import type { Metadata } from "next";
import Link from "next/link";
import { NOTES, noteDate } from "@/lib/notes";

export const metadata: Metadata = {
  title: "Build notes",
  description: "How parts of SONORA were made: what was tried, what failed, and why each decision was taken.",
};

export default function NotesPage() {
  return (
    <div className="mx-auto max-w-[1180px] px-5 pb-12 pt-8 md:px-8">
      <header className="max-w-[68ch]">
        <h1 className="text-[26px] font-semibold tracking-[-0.01em] text-ink">Build notes</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
          How parts of SONORA were made: what was tried, what failed, and why each decision was taken. Written for anyone building
          something similar.
        </p>
      </header>
      <ul className="mt-8 max-w-[760px] divide-y divide-line border-y border-line">
        {NOTES.map((n) => (
          <li key={n.slug}>
            <Link href={`/notes/${n.slug}`} className="group block py-5">
              <p className="num text-[12px] text-ink-3">
                {noteDate(n.date)} · {n.minutes} min
              </p>
              <h2 className="mt-1 text-[17px] font-semibold leading-snug text-ink decoration-line-3 underline-offset-4 group-hover:underline">{n.title}</h2>
              <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">{n.summary}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
