import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { Chip } from "@/components/ui";
import { noteDate, type Block, type Figure, type Note, type Outcome } from "@/lib/notes";

// Renders a build note: a reading column with an "on this page" list beside it, like Methods & models.
// Text sits at 68 characters; figures may run wider, and strips of a whole level scroll sideways on a phone.

const OUTCOME: Record<Outcome, { label: string; tone: "critical" | "good" | "warn" | "neutral" }> = {
  failed: { label: "Failed", tone: "critical" },
  passed: { label: "Passed", tone: "good" },
  partly: { label: "Partly", tone: "warn" },
  open: { label: "Open", tone: "neutral" },
};

/** `**bold**` only. */
function rich(text: string): ReactNode[] {
  return text.split("**").map((part, i) =>
    i % 2 ? (
      <b key={i} className="font-semibold text-ink">
        {part}
      </b>
    ) : (
      part
    ),
  );
}

function Picture({ figure }: { figure: Figure }) {
  const image = (
    <a href={figure.src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-line-2 bg-sunken">
      <Image
        src={figure.src}
        alt={figure.alt}
        width={figure.width}
        height={figure.height}
        sizes="(min-width: 1024px) 860px, 100vw"
        className="h-auto w-full"
      />
    </a>
  );
  return (
    <figure className="my-6">
      {figure.wide ? (
        <div className="overflow-x-auto">
          <div className="min-w-[680px]">{image}</div>
        </div>
      ) : (
        <div className="max-w-[640px]">{image}</div>
      )}
      <figcaption className="mt-2 max-w-[68ch] text-[12px] leading-relaxed text-ink-3">{figure.caption}</figcaption>
    </figure>
  );
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case "p":
      return <p className="max-w-[68ch] text-[14px] leading-[1.7] text-ink-2">{rich(block.text)}</p>;
    case "list":
      return (
        <ul className="max-w-[68ch] list-disc space-y-2 pl-5 text-[14px] leading-[1.7] text-ink-2 marker:text-ink-3">
          {block.items.map((item) => (
            <li key={item}>{rich(item)}</li>
          ))}
        </ul>
      );
    case "quote":
      return (
        <blockquote className="max-w-[62ch] pl-5">
          <p className="-indent-[0.45em] text-[16px] leading-relaxed text-ink">“{block.text}”</p>
          {block.by && <footer className="mt-1 text-[12px] text-ink-3">{block.by}</footer>}
        </blockquote>
      );
    case "figure":
      return <Picture figure={block.figure} />;
    case "pair":
      return (
        <div className="grid max-w-[860px] grid-cols-1 gap-x-4 sm:grid-cols-2">
          {block.figures.map((f) => (
            <Picture key={f.src} figure={f} />
          ))}
        </div>
      );
    case "result": {
      const o = OUTCOME[block.outcome];
      return (
        <div className="flex max-w-[72ch] items-start gap-3 rounded-lg border border-line bg-panel px-4 py-3">
          <Chip tone={o.tone} className="mt-0.5 shrink-0">
            {o.label}
          </Chip>
          <p className="text-[13px] leading-relaxed text-ink-2">{rich(block.text)}</p>
        </div>
      );
    }
    case "table":
      return (
        <div className="max-w-[860px] overflow-x-auto rounded-lg border border-line bg-panel">
          <table className="w-full min-w-[560px] text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-[11px] text-ink-3">
                {block.head.map((h, i) => (
                  <th key={i} className="px-4 py-2 font-normal">
                    {h || <span className="sr-only">Outcome</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row) => (
                <tr key={row[0]} className="border-b border-line align-top last:border-0">
                  {row.map((cell, i) => {
                    if (i === block.outcomeColumn) {
                      const o = OUTCOME[cell as Outcome];
                      return (
                        <td key={i} className="whitespace-nowrap px-4 py-2 text-right">
                          <Chip tone={o.tone}>{o.label}</Chip>
                        </td>
                      );
                    }
                    return (
                      <td key={i} className={i === 0 ? "px-4 py-2 text-ink" : "px-4 py-2 text-ink-2"}>
                        {cell}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function NoteArticle({ note }: { note: Note }) {
  return (
    <div className="mx-auto grid max-w-[1180px] grid-cols-1 gap-10 px-5 pb-12 pt-8 md:px-8 lg:grid-cols-[180px_minmax(0,1fr)]">
      <nav aria-label="On this page" className="hidden lg:block">
        <ul className="sticky top-8 space-y-1.5 text-[13px]">
          {note.chapters.map((c) => (
            <li key={c.id}>
              <a href={`#${c.id}`} className="text-ink-3 hover:text-ink">
                {c.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <article className="min-w-0">
        <header className="max-w-[68ch]">
          <p className="text-[12px] text-ink-3">
            <Link href="/notes" className="hover:text-ink-2">
              Build notes
            </Link>
            <span aria-hidden> · </span>
            <span className="num">{noteDate(note.date)}</span>
            <span aria-hidden> · </span>
            <span className="num">{note.minutes} min</span>
          </p>
          <h1 className="mt-2 text-[26px] font-semibold leading-[1.2] tracking-[-0.01em] text-ink md:text-[30px]">{note.title}</h1>
          <div className="mt-4 space-y-3">
            {note.intro.map((p) => (
              <p key={p} className="text-[15px] leading-[1.7] text-ink-2">
                {p}
              </p>
            ))}
          </div>
        </header>

        {note.chapters.map((c) => (
          <section key={c.id} id={c.id} className="mt-12 scroll-mt-16 space-y-4">
            <div className="max-w-[68ch]">
              <h2 className="text-[19px] font-semibold leading-snug text-ink">{c.title}</h2>
              {c.when && <p className="num mt-1 text-[12px] text-ink-3">{c.when}</p>}
            </div>
            {c.blocks.map((b, i) => (
              <BlockView key={i} block={b} />
            ))}
          </section>
        ))}
      </article>
    </div>
  );
}
