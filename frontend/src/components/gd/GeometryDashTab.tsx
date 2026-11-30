"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { gd, type GdCapabilities, type GdDecoration, type GdJob, type GdLevel, type GdOptions } from "@/lib/api";
import { Button, Chip, EmptyState, Meter, Panel, Segmented, Spinner, cx } from "@/components/ui";

/**
 * Geometry Dash level for this track.
 *
 * The level is made by gd-maker, a separate project on the machine that runs the SONORA server: it pastes
 * sections of real, rated levels onto the song and checks every stretch in a physics simulator. This tab only
 * collects the choices, shows progress and offers the files. Where gd-maker is not installed (the hosted site),
 * the tab says so.
 *
 * "Copied" decoration is the main path: every section keeps its source level's own blocks, decoration and
 * colours. Its result shows the level as the game draws it, where each stretch of the song comes from, and the
 * list of source levels. Levels made earlier for this track are listed again after a reload.
 */

const DIFFICULTY_LABEL: Record<string, string> = {
  easy: "Easy",
  normal: "Normal",
  hard: "Hard",
  harder: "Harder",
  insane: "Insane",
  demon: "Demon",
};
const DIFFICULTY_NOTE: Record<string, string> = {
  easy: "Sections from levels up to 3 stars; every press forgives 120 ms.",
  normal: "Sections from levels up to 5 stars; every press forgives 100 ms.",
  hard: "Sections from levels up to 7 stars; every press forgives 80 ms.",
  harder: "Sections from levels up to 8 stars.",
  insane: "Sections from levels up to 9 stars.",
  demon: "Sections from every rated level, demons included.",
};
const MODE_LABEL: Record<string, string> = { ship: "Ship (rocket)", ufo: "UFO", wave: "Wave", ball: "Ball", robot: "Robot" };
const DECORATION: Record<string, { title: string; text: string }> = {
  bare: { title: "Bare", text: "Plain blocks and spikes only: just what the player can touch." },
  copied: {
    title: "Copied from the source levels",
    text: "Each section keeps its source level's own blocks, decoration and colours, so the level looks like the real levels it is built from.",
  },
  ai: {
    title: "New, designed from the song",
    text: "The same gameplay, dressed in a look chosen from the song's moods, key and energy: coloured blocks, a glowing horizon, background shapes on the bars, colours that change with the music, flashes on the beat.",
  },
};
const LENGTH_LABEL: Record<string, string> = { "0": "Whole song", "30": "30 s", "60": "60 s", "90": "90 s" };
const PRESSES_LABEL: Record<string, string> = { relaxed: "Relaxed", normal: "Normal", busy: "Busy" };
const OTHER_MODES_LABEL: Record<string, string> = { normal: "Every 2nd section", fewer: "Every 3rd section" };
const AMOUNT_LABEL: Record<string, string> = { light: "Light", balanced: "Balanced", rich: "Rich" };
const SCENE_LABEL: Record<string, string> = { low: "Quiet parts", mid: "Medium parts", high: "Loud parts" };
const SWATCHES = ["background", "ground", "fill", "outline", "glow", "accent", "danger"] as const;
const DECORATION_SHORT: Record<string, string> = { copied: "Copied", bare: "Bare", ai: "Designed" };
// one colour per game mode in the song strip (the site's categorical colours)
const MODE_COLOUR: Record<string, string> = {
  cube: "var(--violet)",
  ship: "var(--cyan)",
  wave: "var(--magenta)",
  ufo: "var(--warn)",
  ball: "var(--track-c)",
  robot: "var(--track-b)",
  spider: "var(--track-a)",
};
const MODE_SHORT: Record<string, string> = { cube: "Cube", ship: "Ship", wave: "Wave", ufo: "UFO", ball: "Ball", robot: "Robot", spider: "Spider" };

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const when = (created?: number) =>
  created ? new Date(created * 1000).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";

export function GeometryDashTab({ id }: { id: string }) {
  const [caps, setCaps] = useState<GdCapabilities | null>(null);
  const [capsError, setCapsError] = useState<string | null>(null);
  const [options, setOptions] = useState<GdOptions>({
    difficulty: "hard",
    modes: ["ship", "ufo", "wave", "ball", "robot"],
    decoration: "copied",
    count: 1,
    seed: 0,
    song_id: 1600001,
    name: "",
    length_s: 0,
    presses: "normal",
    other_modes: "normal",
    style: "auto",
    amount: "balanced",
    pulses: true,
  });
  const [job, setJob] = useState<GdJob | null>(null);
  const [earlier, setEarlier] = useState<GdJob[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Follow one job until it ends. The panel on the right only follows it while it is the one being shown, so
  // looking at an earlier level does not get pulled back to the running one; the list below always updates.
  const poll = useCallback((jobId: string) => {
    if (timer.current) clearTimeout(timer.current);
    const tick = async () => {
      try {
        const j = await gd.job(jobId);
        setJob((current) => (current && current.id !== j.id ? current : j));
        setEarlier((list) => (list.some((x) => x.id === j.id) ? list.map((x) => (x.id === j.id ? j : x)) : [j, ...list]));
        if (j.status === "queued" || j.status === "running") timer.current = setTimeout(tick, 1000);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Lost contact with the generator.");
      }
    };
    void tick();
  }, []);

  useEffect(() => {
    let alive = true;
    gd.capabilities()
      .then((c) => {
        if (!alive) return;
        // an older server may not send the newer lists: the form then simply has fewer choices
        setCaps({
          ...c,
          styles: c.styles ?? [],
          lengths: c.lengths ?? [0],
          presses: c.presses ?? ["normal"],
          other_modes: c.other_modes ?? ["normal"],
          amounts: c.amounts ?? ["balanced"],
          designer: c.designer ?? "rules",
        });
        // copied decoration is the default; where the server does not offer it, the first kind it does
        const first = c.decorations.find((d) => d.available);
        if (first && !c.decorations.find((d) => d.id === "copied")?.available) setOptions((o) => ({ ...o, decoration: first.id }));
        if (!c.available) return;
        // levels made for this track before (this page was reloaded, or the server restarted)
        void gd.list(id).then((jobs) => {
          if (!alive || jobs.length === 0) return;
          setEarlier(jobs);
          setJob((current) => current ?? jobs[0]);
          // the form starts from the choices of the newest level, so "another one like that" is one click
          setOptions((o) => ({ ...o, ...jobs[0].options }));
          if (jobs[0].status === "queued" || jobs[0].status === "running") poll(jobs[0].id);
        });
      })
      .catch((e) => alive && setCapsError(e instanceof Error ? e.message : "Could not reach the server."));
    return () => {
      alive = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [id, poll]);

  const start = async () => {
    setError(null);
    setStarting(true);
    try {
      const j = await gd.start(id, options);
      setJob(j);
      poll(j.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the generator.");
    } finally {
      setStarting(false);
    }
  };

  const cancel = async () => {
    if (job) await gd.cancel(job.id).catch(() => undefined);
  };

  if (capsError) return <EmptyState title="Geometry Dash levels unavailable">{capsError}</EmptyState>;
  if (!caps)
    return (
      <div className="flex items-center gap-3 py-10 text-[13px] text-ink-3">
        <Spinner /> Checking for the level generator…
      </div>
    );
  if (!caps.available)
    return (
      <EmptyState title="The level generator runs on your own machine">
        {caps.reason} Levels are made by the gd-maker project next to a local SONORA: it needs its physics simulator and
        its library of level sections, and a level takes several minutes of processor time.
      </EmptyState>
    );

  const busy = job !== null && (job.status === "queued" || job.status === "running");
  const running = earlier.find((j) => j.status === "queued" || j.status === "running");
  const show = (j: GdJob) => {
    setJob(j);
    if (j.status === "queued" || j.status === "running") poll(j.id);
  };
  const toggleMode = (m: string) =>
    setOptions((o) => ({ ...o, modes: o.modes.includes(m) ? o.modes.filter((x) => x !== m) : [...o.modes, m] }));

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,460px)_minmax(0,1fr)]">
      <Panel title="Level options">
        <div className="space-y-6 px-4 py-4">
          <Field label="Difficulty" hint={DIFFICULTY_NOTE[options.difficulty]}>
            <Segmented
              label="Difficulty"
              value={options.difficulty}
              onChange={(v) => setOptions((o) => ({ ...o, difficulty: v }))}
              options={caps.difficulties.map((d) => ({ id: d, label: DIFFICULTY_LABEL[d] ?? d }))}
            />
          </Field>

          <Field
            label="Game modes"
            hint={
              options.modes.length
                ? "The cube is always there. Each chosen mode gets a stretch of its own where the song changes."
                : "Cube only: the whole level stays in cube mode."
            }
          >
            <div className="flex flex-wrap gap-2">
              <span className="inline-flex h-8 items-center rounded-md border border-line bg-panel-2 px-3 text-[12px] text-ink-3">
                Cube · always
              </span>
              {caps.modes.map((m) => {
                const on = options.modes.includes(m);
                return (
                  <button
                    key={m}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() => toggleMode(m)}
                    className={cx(
                      "inline-flex h-8 items-center gap-2 rounded-md border px-3 text-[12px] font-medium transition-colors",
                      on ? "border-violet bg-[rgba(124,92,255,0.14)] text-ink" : "border-line-2 text-ink-3 hover:text-ink-2",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cx("h-3 w-3 rounded-[3px] border", on ? "border-violet bg-violet" : "border-line-3")}
                    />
                    {MODE_LABEL[m] ?? m}
                  </button>
                );
              })}
            </div>
          </Field>

          <Field label="Decoration">
            <div className="space-y-2">
              {caps.decorations.map((d) => {
                const on = options.decoration === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={!d.available}
                    onClick={() => setOptions((o) => ({ ...o, decoration: d.id }))}
                    className={cx(
                      "block w-full rounded-md border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                      on ? "border-violet bg-[rgba(124,92,255,0.10)]" : "border-line-2 hover:border-line-3",
                    )}
                  >
                    <span className="flex items-center justify-between gap-3">
                      <span className="text-[13px] font-medium text-ink">{DECORATION[d.id].title}</span>
                      {!d.available && <Chip tone="neutral">Not available</Chip>}
                    </span>
                    <span className="mt-0.5 block text-[12px] leading-snug text-ink-3">
                      {DECORATION[d.id].text}
                      {d.note ? ` ${d.note}` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </Field>

          {options.decoration === "ai" && (
            <div className="space-y-5 rounded-md border border-line bg-panel-2 px-3 py-3">
              <label className="block">
                <span className="mb-2 block text-[12px] font-medium text-ink-2">Look</span>
                <select
                  value={options.style}
                  onChange={(e) => setOptions((o) => ({ ...o, style: e.target.value }))}
                  className="h-9 w-full rounded-md border border-line-2 bg-sunken px-2 text-[13px] text-ink outline-none focus:border-violet"
                >
                  <option value="auto">
                    Auto: chosen from the song{caps.designer === "language model" ? " by the language model" : " by rules"}
                  </option>
                  {caps.styles.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id.charAt(0).toUpperCase() + s.id.slice(1)}
                    </option>
                  ))}
                </select>
                <span className="mt-2 block text-[12px] leading-snug text-ink-3">
                  {options.style === "auto"
                    ? "The designer picks the look and the colours from the moods, the key and the energy of the track."
                    : caps.styles.find((s) => s.id === options.style)?.about}
                </span>
              </label>
              <Field label="How much decoration">
                <Segmented
                  label="How much decoration"
                  value={options.amount}
                  onChange={(v) => setOptions((o) => ({ ...o, amount: v }))}
                  options={caps.amounts.map((a) => ({ id: a, label: AMOUNT_LABEL[a] ?? a }))}
                />
              </Field>
              <Toggle
                label="Flash on the beat"
                hint="Glow and outlines pulse on beats; the background joins in on the strongest beats of loud parts."
                on={options.pulses}
                onChange={(v) => setOptions((o) => ({ ...o, pulses: v }))}
              />
            </div>
          )}

          <Field
            label="Length"
            hint={options.length_s ? `A level for the first ${options.length_s} seconds: quick to make and to try.` : undefined}
          >
            <Segmented
              label="Length"
              value={String(options.length_s)}
              onChange={(v) => setOptions((o) => ({ ...o, length_s: Number(v) }))}
              options={caps.lengths.map((l) => ({ id: String(l), label: LENGTH_LABEL[String(l)] ?? `${l} s` }))}
            />
          </Field>

          <Field label="Presses" hint="How many presses per second the sections are chosen for, compared with what the music suggests.">
            <Segmented
              label="Presses"
              value={options.presses}
              onChange={(v) => setOptions((o) => ({ ...o, presses: v }))}
              options={caps.presses.map((p) => ({ id: p, label: PRESSES_LABEL[p] ?? p }))}
            />
          </Field>

          {options.modes.length > 0 && (
            <Field label="How often another mode" hint="Which of the song's middle sections leave the cube for one of the chosen modes.">
              <Segmented
                label="How often another mode"
                value={options.other_modes}
                onChange={(v) => setOptions((o) => ({ ...o, other_modes: v }))}
                options={caps.other_modes.map((m) => ({ id: m, label: OTHER_MODES_LABEL[m] ?? m }))}
              />
            </Field>
          )}

          <Field label="How many levels" hint="Each one is a different mix of sections for the same song.">
            <Segmented
              label="How many levels"
              value={String(options.count)}
              onChange={(v) => setOptions((o) => ({ ...o, count: Number(v) }))}
              options={Array.from({ length: caps.max_count }, (_, i) => ({ id: String(i + 1), label: String(i + 1) }))}
            />
          </Field>

          <label className="block">
            <span className="mb-2 block text-[12px] font-medium text-ink-2">Level name</span>
            <input
              type="text"
              maxLength={24}
              value={options.name}
              placeholder="The track's title"
              onChange={(e) => setOptions((o) => ({ ...o, name: e.target.value.replace(/[^A-Za-z0-9 ]/g, "") }))}
              className="h-9 w-full rounded-md border border-line-2 bg-sunken px-3 text-[13px] text-ink outline-none focus:border-violet"
            />
            <span className="mt-2 block text-[12px] leading-snug text-ink-3">Letters, digits and spaces; up to 24.</span>
          </label>

          <div className="grid grid-cols-2 gap-4">
            <NumberField
              label="Custom song ID"
              hint="The ID the game will look the song up under."
              value={options.song_id}
              min={1}
              max={99999999}
              onChange={(v) => setOptions((o) => ({ ...o, song_id: v }))}
            />
            <NumberField
              label="Variation"
              hint="Change it to get another mix."
              value={options.seed}
              min={0}
              max={10000}
              onChange={(v) => setOptions((o) => ({ ...o, seed: v }))}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <Button variant="primary" onClick={start} disabled={busy || starting || !!running}>
              {busy || starting || running ? "Generating…" : options.count > 1 ? `Generate ${options.count} levels` : "Generate level"}
            </Button>
            <span className="text-[12px] text-ink-3">
              {options.length_s ? "A short level takes about 1 to 4 minutes." : "A level takes about 3 to 15 minutes."}
            </span>
          </div>
          {error && <p className="text-[12px] text-[#ffb0b0]">{error}</p>}
          <p className="text-[11px] text-ink-3">
            How this was built, and what failed on the way:{" "}
            <Link href="/notes/geometry-dash-levels" className="underline decoration-line-3 hover:text-ink-2">
              build notes
            </Link>
            .
          </p>
        </div>
      </Panel>

      <div className="min-w-0 space-y-5">
        {!job && (
          <EmptyState title="No level yet">
            Choose the options and generate. The level is built from sections of real, rated Geometry Dash levels, placed so
            that presses land on this song&apos;s strong beats, and every stretch is checked in a physics simulator.
          </EmptyState>
        )}

        {job && busy && (
          <Panel title="Generating">
            <div className="space-y-3 px-4 py-4">
              <div className="flex items-center justify-between gap-3 text-[13px] text-ink-2">
                <span className="min-w-0 truncate">{job.message}</span>
                <span className="num shrink-0 text-ink-3">{Math.round(job.progress * 100)}%</span>
              </div>
              <Meter value={job.progress * 100} />
              <div className="flex justify-end">
                <Button size="sm" variant="danger" onClick={cancel}>
                  Cancel
                </Button>
              </div>
            </div>
          </Panel>
        )}

        {job && (job.status === "failed" || job.status === "cancelled") && (
          <Panel title={job.status === "failed" ? "Generation failed" : "Cancelled"}>
            <div className="space-y-3 px-4 py-4 text-[13px] text-ink-2">
              <p>{job.error ?? "The generation was stopped."}</p>
              {job.log.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-[12px] text-ink-3">Generator log</summary>
                  <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-sunken p-3 text-[11px] leading-relaxed text-ink-3">
                    {job.log.join("\n")}
                  </pre>
                </details>
              )}
            </div>
          </Panel>
        )}

        {job && job.levels.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-panel px-4 py-3">
            <span className="text-[13px] text-ink-2">{job.levels.length} levels for this track, each a different mix.</span>
            <a
              href={gd.zipUrl(job.id)}
              download
              className="inline-flex h-7 items-center rounded-md border border-line-2 px-2.5 text-[12px] font-medium text-ink hover:border-line-3"
            >
              Download all (.zip)
            </a>
          </div>
        )}

        {job?.levels.map((lv) => <LevelPanel key={`${job.id}-${lv.index}`} job={job} lv={lv} />)}

        {earlier.length > 1 && (
          <Panel title="Levels made for this track">
            <ul className="divide-y divide-line">
              {earlier.map((j) => {
                const on = job?.id === j.id;
                const live = j.status === "queued" || j.status === "running";
                return (
                  <li key={j.id}>
                    <button
                      type="button"
                      aria-current={on}
                      onClick={() => show(j)}
                      className={cx(
                        "flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left text-[12px] transition-colors",
                        on ? "bg-[rgba(124,92,255,0.10)] text-ink" : "text-ink-2 hover:bg-panel-2",
                      )}
                    >
                      <span className="num w-36 shrink-0 whitespace-nowrap text-ink-3">{when(j.created)}</span>
                      <span className="font-medium">{DECORATION_SHORT[j.options.decoration] ?? j.options.decoration}</span>
                      <span className="text-ink-3">
                        {DIFFICULTY_LABEL[j.options.difficulty] ?? j.options.difficulty}
                        {j.options.length_s ? ` · first ${j.options.length_s} s` : " · whole song"}
                        {j.options.count > 1 ? ` · ${j.options.count} levels` : ""}
                      </span>
                      <span className="ml-auto">
                        {live ? (
                          <Chip tone="violet">In progress</Chip>
                        ) : j.status === "done" ? (
                          <Chip tone={j.levels.every((l) => l.report.playable) ? "good" : "warn"}>
                            {j.levels.every((l) => l.report.playable) ? "Passes the simulator" : "Did not pass"}
                          </Chip>
                        ) : (
                          <Chip tone="neutral">{j.status === "cancelled" ? "Cancelled" : "Failed"}</Chip>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Panel>
        )}
      </div>
    </div>
  );
}

/** One finished level: the file, what was checked, how it looks, where it comes from, how to get it into the game. */
function LevelPanel({ job, lv }: { job: GdJob; lv: GdLevel }) {
  const r = lv.report;
  const copied = job.options.decoration === "copied";
  const hasMap = lv.files.includes("preview.png");
  const map = hasMap ? (
    // The map is a plain PNG written by the generator; next/image adds nothing for a local file.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={gd.fileUrl(job.id, lv.index, "preview.png")}
      alt="Map of the level's gameplay with the simulated path"
      className="w-full rounded-md border border-line bg-white"
    />
  ) : null;
  return (
    <Panel
      title={job.options.count > 1 ? `Level ${lv.index}` : "Your level"}
      actions={
        lv.file ? (
          <a
            href={gd.fileUrl(job.id, lv.index, lv.file)}
            download={lv.file}
            className="inline-flex h-7 items-center rounded-md bg-violet px-2.5 text-[12px] font-medium text-white hover:bg-violet-2"
          >
            Download .gdlvl
          </a>
        ) : null
      }
    >
      <div className="space-y-4 px-4 py-4">
        <div className="flex flex-wrap gap-2">
          <Chip tone={r.playable ? "good" : "warn"}>{r.playable ? "Passes the simulator" : "Did not pass the simulator"}</Chip>
          {r.sync && (
            <Chip tone="violet">
              {r.sync.hit} of {r.sync.targets} aimed presses on the beat
            </Chip>
          )}
          {r.credits && r.credits.levels.length > 0 && <Chip>{r.credits.levels.length} source levels</Chip>}
          {typeof r.seconds === "number" && <Chip>{Math.max(1, Math.round(r.seconds / 60))} min to build</Chip>}
        </div>

        {r.decoration && <DesignCard jobId={job.id} index={lv.index} deco={r.decoration} note={job.design_note} />}

        {!r.decoration && r.look && (
          <figure className="space-y-2">
            {/* Drawn by the generator with the installed game's sprites; a plain local PNG. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={gd.fileUrl(job.id, lv.index, r.look)}
              alt="The level drawn with the game's own sprites and colours, cut into rows"
              className="w-full rounded-md border border-line"
            />
            <figcaption className="text-[11px] leading-relaxed text-ink-3">
              The level as the game draws it, read row by row. Glow, moving objects and effects are not drawn, so the game
              shows more than this picture.
            </figcaption>
          </figure>
        )}

        {copied && r.copied && (
          <p className="text-[12px] leading-relaxed text-ink-2">
            {(r.copied.objects ?? 0).toLocaleString()} objects were copied from the source levels
            {r.copied.decoration ? `, ${r.copied.decoration.toLocaleString()} of them decoration` : ""}
            {r.copied.colours ? `, in ${r.copied.colours} of their colours` : ""}.{" "}
            {r.copied.check === "replay"
              ? "The run checked on the plain version plays out the same on this one."
              : r.copied.check === "search"
                ? "The presses checked on the plain version do not carry over to this one exactly; the simulator found another way through it."
                : "The simulator found no way through the copied version: treat this file as not playable."}
            {r.copied.plain_pieces
              ? ` ${r.copied.plain_pieces} ${r.copied.plain_pieces === 1 ? "piece is" : "pieces are"} drawn as plain blocks because the copy did not play the same there.`
              : ""}
          </p>
        )}
        {copied && !r.copied && lv.file && (
          <p className="text-[12px] leading-relaxed text-warn">
            The copied version could not be written for this level; the file holds plain blocks.
          </p>
        )}

        {r.credits && r.credits.pieces.length > 0 && <Sources credits={r.credits} duration={r.duration_s ?? null} />}

        {map &&
          (r.look ? (
            <details>
              <summary className="cursor-pointer text-[12px] text-ink-3">Gameplay map with the simulated path</summary>
              <div className="mt-2">{map}</div>
            </details>
          ) : (
            map
          ))}

        <div className="space-y-2 border-t border-line pt-4">
          <div className="text-[12px] font-medium text-ink-2">Into the game</div>
          <ol className="list-decimal space-y-2 pl-5 text-[12px] leading-relaxed text-ink-3">
            <li>
              The file carries only the song&apos;s ID ({job.options.song_id}), not the audio. With the game closed, copy this
              track into the game&apos;s song folder under that ID
              {r.install ? ": run this in the gd-maker folder." : " (gd-maker's install_song.py does it)."}
              {r.install && <Command text={`.venv\\Scripts\\python.exe ${r.install}`} />}
            </li>
            <li>In Geometry Dash: Create, then My Levels, then Import, and pick the downloaded file.</li>
            <li>
              &quot;Passes the simulator&quot; is a physics check on this machine, not a promise the level is fair to play.
              {r.unchecked_object_classes
                ? ` It uses ${r.unchecked_object_classes} kinds of objects whose hitboxes have not been checked in the game.`
                : ""}
            </li>
            {copied && (
              <li>
                This level is put together from other creators&apos; levels. It is for playing on your own machine; do not
                upload it to the game&apos;s servers.
              </li>
            )}
          </ol>
        </div>
      </div>
    </Panel>
  );
}

/** Where the level comes from: the song as a strip of copied pieces, and the source levels by share. */
function Sources({ credits, duration }: { credits: NonNullable<GdLevel["report"]["credits"]>; duration: number | null }) {
  const [all, setAll] = useState(false);
  const last = credits.pieces[credits.pieces.length - 1];
  const total = Math.max(duration ?? 0, last.t + last.seconds, 1);
  const modes = Array.from(new Set(credits.pieces.map((p) => p.mode)));
  const levels = all ? credits.levels : credits.levels.slice(0, 8);
  return (
    <div className="space-y-3 rounded-md border border-line bg-panel-2 px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-ink-2">
          Built from {credits.pieces.length} pieces of {credits.levels.length} rated levels
        </span>
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          {modes.map((m) => (
            <span key={m} className="inline-flex items-center gap-1.5 text-[11px] text-ink-3">
              <span aria-hidden className="h-2 w-2 rounded-[2px]" style={{ background: MODE_COLOUR[m] ?? "var(--text-3)" }} />
              {MODE_SHORT[m] ?? m}
            </span>
          ))}
        </span>
      </div>
      <div>
        <div
          className="relative h-6 overflow-hidden rounded-[4px] bg-sunken"
          role="img"
          aria-label={`The song from start to end; each block is one copied piece. ${credits.pieces.length} pieces.`}
        >
          {credits.pieces.map((p, i) => (
            <span
              key={i}
              title={`${clock(p.t)} · ${MODE_SHORT[p.mode] ?? p.mode} · ${p.name ?? `level ${p.level_id}`}${p.stars ? ` · ${p.stars} stars` : ""}`}
              className="absolute inset-y-0 border-r border-[var(--panel-2)]"
              style={{
                left: `${(p.t / total) * 100}%`,
                width: `${Math.max(0.4, (p.seconds / total) * 100)}%`,
                background: MODE_COLOUR[p.mode] ?? "var(--text-3)",
                opacity: i % 2 ? 0.72 : 1,
              }}
            />
          ))}
        </div>
        <div className="num mt-1 flex justify-between text-[10px] text-ink-3">
          <span>0:00</span>
          <span>{clock(total / 2)}</span>
          <span>{clock(total)}</span>
        </div>
      </div>
      <table className="w-full text-left text-[12px]">
        <thead>
          <tr className="text-[11px] text-ink-3">
            <th className="py-1 pr-3 font-medium">Source level</th>
            <th className="py-1 pr-3 font-medium">ID</th>
            <th className="py-1 pr-3 text-right font-medium">Stars</th>
            <th className="py-1 pr-3 font-medium">Used for</th>
            <th className="py-1 text-right font-medium">Seconds</th>
          </tr>
        </thead>
        <tbody>
          {levels.map((lvl) => (
            <tr key={lvl.level_id} className="border-t border-line text-ink-2">
              <td className="max-w-0 truncate py-1 pr-3 text-ink" style={{ width: "42%" }} title={lvl.name ?? undefined}>
                {lvl.name ?? "Name not in the dataset"}
              </td>
              <td className="num py-1 pr-3 text-ink-3">{lvl.level_id}</td>
              <td className="num py-1 pr-3 text-right">{lvl.stars ?? ""}</td>
              <td className="py-1 pr-3 text-ink-3">{lvl.modes.map((m) => MODE_SHORT[m] ?? m).join(", ")}</td>
              <td className="num py-1 text-right">{lvl.seconds.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {credits.levels.length > 8 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="text-[12px] font-medium text-violet-2 hover:text-ink">
          {all ? "Show fewer" : `Show all ${credits.levels.length} levels`}
        </button>
      )}
      <p className="text-[11px] leading-relaxed text-ink-3">
        Search an ID in the game to play the original. The dataset these sections come from has no creator names.
      </p>
    </div>
  );
}

/** A command line to copy. */
function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  return (
    <span className="mt-1.5 flex items-start gap-2">
      <code className="num min-w-0 flex-1 break-all rounded-md bg-sunken px-2 py-1.5 text-[11px] leading-relaxed text-ink-2">{text}</code>
      <Button size="sm" onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </Button>
    </span>
  );
}

function DesignCard({ jobId, index, deco, note }: { jobId: string; index: number; deco: GdDecoration; note: string | null }) {
  const d = deco.design;
  if (!d) return null;
  return (
    <div className="space-y-3 rounded-md border border-line bg-panel-2 px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-medium text-ink">{d.title}</span>
        <Chip>{d.kit}</Chip>
        <Chip tone={d.source === "model" ? "violet" : "neutral"}>
          {d.source === "model" ? "Designed by the language model" : "Designed by rules"}
        </Chip>
        {!deco.kept && <Chip tone="warn">Not applied: the bare level was written</Chip>}
      </div>
      {d.concept && <p className="text-[12px] leading-relaxed text-ink-2">{d.concept}</p>}
      <div className="space-y-1.5">
        {d.scenes.map((s) => (
          <div key={s.energy} className="flex items-center gap-3">
            <span className="w-24 shrink-0 text-[11px] text-ink-3">{SCENE_LABEL[s.energy]}</span>
            <span className="flex overflow-hidden rounded-[4px] border border-line-2">
              {SWATCHES.map((k) => (
                <span key={k} title={`${k} ${s[k]}`} className="h-5 w-7" style={{ background: s[k] }} />
              ))}
            </span>
            <span className="min-w-0 truncate text-[11px] text-ink-3">{s.motifs.join(", ").replace(/_/g, " ")}</span>
          </div>
        ))}
      </div>
      {deco.look && (
        // Drawn by the generator with the installed game's sprites; a plain local PNG.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={gd.fileUrl(jobId, index, deco.look)}
          alt="The decorated level, drawn with the game's sprites"
          className="w-full rounded-md border border-line"
        />
      )}
      <p className="text-[11px] leading-relaxed text-ink-3">
        {deco.added ? `${deco.added.toLocaleString()} decoration objects and triggers were added; ` : ""}
        nothing the player can touch was changed, and the checked run plays out the same on the decorated level.
        {deco.look ? " The picture shows no glow blending, flashes or animation." : ""} In the game this second version
        of the designer came out all black (30 Nov 2026); it is being reworked, so do not trust the picture yet.
        {deco.brief_refused ? ` The language model's answer could not be used (${deco.brief_refused}).` : ""}
        {note ? ` ${note}` : ""}
      </p>
    </div>
  );
}

function Toggle({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-full items-start gap-3 text-left">
      <span
        aria-hidden
        className={cx(
          "mt-0.5 inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors",
          on ? "border-violet bg-violet" : "border-line-3 bg-sunken",
        )}
      >
        <span className={cx("h-3 w-3 rounded-full bg-white transition-transform", on ? "translate-x-3" : "translate-x-0.5")} />
      </span>
      <span>
        <span className="block text-[12px] font-medium text-ink-2">{label}</span>
        <span className="mt-0.5 block text-[12px] leading-snug text-ink-3">{hint}</span>
      </span>
    </button>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-2 text-[12px] font-medium text-ink-2">{label}</div>
      {children}
      {hint && <p className="mt-2 text-[12px] leading-snug text-ink-3">{hint}</p>}
    </div>
  );
}

function NumberField({
  label,
  hint,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-[12px] font-medium text-ink-2">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        onChange={(e) => {
          const v = Math.round(Number(e.target.value));
          if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v)));
        }}
        className="num h-9 w-full rounded-md border border-line-2 bg-sunken px-3 text-[13px] text-ink outline-none focus:border-violet"
      />
      <span className="mt-2 block text-[12px] leading-snug text-ink-3">{hint}</span>
    </label>
  );
}
