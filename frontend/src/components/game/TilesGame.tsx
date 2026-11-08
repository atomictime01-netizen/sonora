"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Maximize2, Minimize2, Play, RotateCcw, X } from "lucide-react";
import type { AnalysisResult } from "@/lib/types";
import { audioSrc } from "@/lib/api";
import { usePlayer } from "@/lib/player";
import type { Chroma, Difficulty } from "@/lib/game/level";
import { buildChart } from "@/lib/game/tiles";
import { deriveTheme } from "@/lib/game/theme";
import { clampNum as clamp, loadChroma, loadVisual, readOffset, writeOffset } from "@/lib/game/shared";
import { extractEvents, type NoteEvents } from "@/lib/game/notes";
import { Button, IconButton, Segmented, Spinner, Toggle } from "@/components/ui";
import { TilesEngine, type TilesStats } from "./tilesEngine";

/*
  Piano Tiles: a standalone rhythm game with its own settings, state and results. The chart,
  lanes, speed and effects all come from this song's analysis; the world behind the highway is
  the same song theme Resonance Run uses, so a song looks like itself in both games.
*/

type Phase = "menu" | "loading" | "playing" | "results";

function accuracy(s: TilesStats) {
  const n = s.perfect + s.great + s.good + s.miss;
  return n ? (s.perfect + 0.8 * s.great + 0.5 * s.good) / n : 0;
}

export function TilesGame({ result }: { result: AnalysisResult }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<TilesEngine | null>(null);
  const playing = usePlayer((s) => s.playing);
  const loadedId = usePlayer((s) => s.track?.id);

  const [phase, setPhase] = useState<Phase>("menu");
  const [difficulty, setDifficulty] = useState<Difficulty>("normal");
  const [speed, setSpeed] = useState<"0.8" | "1" | "1.25" | "1.5">("1");
  const [noFail, setNoFail] = useState(false);
  const [offsetMs, setOffsetMs] = useState(() => (typeof window === "undefined" ? 0 : readOffset()));
  const [stats, setStats] = useState<TilesStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [chroma, setChroma] = useState<Chroma | null | undefined>(undefined);
  const [events, setEvents] = useState<NoteEvents | null>(null);

  // Chroma for lanes, mel + CQT for note events (onsets, sustained pitches).
  useEffect(() => {
    let alive = true;
    Promise.all([loadChroma(result), loadVisual(result, "mel"), loadVisual(result, "cqt")]).then(([c, mel, cqt]) => {
      if (!alive) return;
      setEvents(mel || cqt || c ? extractEvents(mel, cqt, c, result.track.duration) : null);
      setChroma(c);
    });
    return () => {
      alive = false;
    };
  }, [result]);
  const theme = useMemo(() => deriveTheme(result), [result]);
  const chart = useMemo(
    () => (chroma === undefined ? null : buildChart(result, chroma, events, difficulty, Number(speed))),
    [result, chroma, events, difficulty, speed],
  );

  useEffect(() => {
    if (!canvas.current || !wrap.current) return;
    const e = new TilesEngine(canvas.current, wrap.current, (s) => {
      setStats(s);
      setPhase("results");
    });
    e.offsetMs = readOffset();
    engine.current = e;
    return () => {
      e.destroy();
      engine.current = null;
    };
  }, []);
  useEffect(() => {
    if (chart && engine.current) engine.current.preview(chart, theme);
  }, [chart, theme]);
  useEffect(() => {
    if (engine.current) engine.current.noFail = noFail;
  }, [noFail]);

  const changeOffset = (v: number) => {
    const c = Math.round(clamp(v, -250, 250));
    setOffsetMs(c);
    if (engine.current) engine.current.offsetMs = c;
    writeOffset(c);
  };

  const start = async () => {
    const e = engine.current;
    if (!e) return;
    setError(null);
    (document.activeElement as HTMLElement | null)?.blur?.();
    setPhase("loading");
    const src = await audioSrc(result.id);
    if (!src) {
      setError("The audio for this analysis is not available.");
      setPhase("menu");
      return;
    }
    // A fresh chart each run, so note states start clean.
    const fresh = buildChart(result, chroma ?? null, events, difficulty, Number(speed));
    const p = usePlayer.getState();
    p.load({ id: result.id, title: result.track.title, artist: result.track.artist, src, duration: result.track.duration });
    p.seek(0, true);
    e.offsetMs = offsetMs;
    e.noFail = noFail;
    e.start(fresh, theme);
    setStats(null);
    setPhase("playing");
  };

  const quit = () => {
    usePlayer.getState().pause();
    engine.current?.stop();
    setPhase("menu");
  };

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === wrap.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrap.current?.requestFullscreen?.();
  };

  const paused = phase === "playing" && !playing && loadedId === result.id;
  const counts = chart
    ? {
        notes: chart.notes.length,
        tag: chart.notes.reduce<Record<string, number>>((m, n) => ((m[n.tag] = (m[n.tag] ?? 0) + 1), m), {}),
        nps: chart.notes.length / Math.max(1, chart.duration),
        holdBeats: chart.notes.filter((n) => n.dur > 0).map((n) => n.dur / chart.ibi),
      }
    : null;
  const suggested = stats?.meanErrMs != null && Math.abs(stats.meanErrMs) >= 15 ? clamp(offsetMs + stats.meanErrMs, -250, 250) : null;
  const grade = stats ? (stats.failed ? "—" : accuracy(stats) >= 0.95 ? "S" : accuracy(stats) >= 0.85 ? "A" : accuracy(stats) >= 0.7 ? "B" : accuracy(stats) >= 0.5 ? "C" : "D") : "";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <p className="text-[13px] text-ink-2">
          <span className="font-semibold text-ink">Piano Tiles</span> · notes fall in lanes tuned to the song&rsquo;s main pitches, placed on
          its beats and accents.
        </p>
        <div className="ml-auto">
          <IconButton label={fullscreen ? "Exit full screen" : "Full screen"} onClick={toggleFullscreen}>
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </IconButton>
        </div>
      </div>

      <div
        ref={wrap}
        className={
          fullscreen
            ? "relative h-screen w-screen touch-none select-none overflow-hidden bg-[#07060c]"
            : "relative aspect-[16/9] max-h-[78vh] min-h-[420px] w-full touch-none select-none overflow-hidden rounded-lg border border-line bg-[#07060c]"
        }
      >
        <canvas ref={canvas} className="absolute inset-0 block" role="img" aria-label={`Piano Tiles game for ${result.track.title}`} />

        {(phase === "menu" || phase === "loading") && (
          <div className="absolute inset-0 overflow-y-auto bg-[#07060c]/70 p-4 backdrop-blur-[2px]">
            <div className="mx-auto mt-[4%] w-full max-w-[440px] space-y-4 rounded-lg border border-line-2 bg-panel p-5">
              <div>
                <h2 className="text-[17px] font-semibold text-ink">Piano Tiles</h2>
                <p className="mt-1 text-[12px] leading-snug text-ink-2">
                  Hit <Kbd>D</Kbd> <Kbd>F</Kbd> <Kbd>J</Kbd> <Kbd>K</Kbd> as notes cross the line. Notes ringing in the song become holds as long as
                  the note; sharp hits become taps (low sounds left, bright sounds right); busy passages become runs; notes that start together
                  become doubles. Holding earns combo every half beat. Gold star chords mark the drops.
                </p>
                <p className="mt-1 text-[12px] text-ink-3">
                  World: <span className="text-ink-2">{theme.label}</span>, because the song is {theme.why}.
                </p>
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-3">
                <div>
                  <p className="mb-1.5 text-[12px] text-ink-3">Difficulty</p>
                  <Segmented
                    label="Difficulty"
                    value={difficulty}
                    onChange={setDifficulty}
                    options={[
                      { id: "easy", label: "Easy", title: "Notes on the main beats, no chords or holds" },
                      { id: "normal", label: "Normal" },
                      { id: "hard", label: "Hard", title: "Off-beats, more chords, faster fall" },
                    ]}
                  />
                </div>
                <div>
                  <p className="mb-1.5 text-[12px] text-ink-3">Scroll speed</p>
                  <Segmented
                    label="Scroll speed"
                    value={speed}
                    onChange={setSpeed}
                    options={[
                      { id: "0.8", label: "0.8×" },
                      { id: "1", label: "1×" },
                      { id: "1.25", label: "1.25×" },
                      { id: "1.5", label: "1.5×" },
                    ]}
                  />
                </div>
              </div>
              <Toggle checked={noFail} onChange={setNoFail} label="No-fail" description="Keep playing when health runs out." />
              <label className="block text-[12px] text-ink-3">
                <span className="flex justify-between">
                  <span>Timing offset (shared with Resonance Run)</span>
                  <span className="num text-ink-2">
                    {offsetMs > 0 ? "+" : ""}
                    {offsetMs} ms
                  </span>
                </span>
                <input
                  type="range"
                  min={-250}
                  max={250}
                  step={5}
                  value={offsetMs}
                  onChange={(e) => changeOffset(Number(e.target.value))}
                  className="mt-1 w-full accent-[var(--violet)]"
                  aria-label="Timing offset in milliseconds"
                />
              </label>
              {counts && (
                <div className="num space-y-1 text-[11px] leading-snug text-ink-3">
                  <p>
                    {counts.notes} notes · {counts.nps.toFixed(1)}/s · {Math.round(chart?.bpm ?? 0)} BPM
                    {chart && !chart.usedEvents ? " · no spectrogram data, so notes follow the beats" : ""}
                  </p>
                  <p>
                    {counts.tag.tap ?? 0} taps · {counts.tag.run ?? 0} in runs · {counts.tag.short ?? 0} short holds · {counts.tag.long ?? 0} long holds ·{" "}
                    {counts.tag.legato ?? 0} legato holds · {counts.tag.chord ?? 0} doubles · {chart?.drops.length ?? 0} drop chords
                  </p>
                  {counts.holdBeats.length > 0 && (
                    <p>
                      Holds last {Math.min(...counts.holdBeats).toFixed(1)}–{Math.max(...counts.holdBeats).toFixed(1)} beats, from how long each note rings.
                    </p>
                  )}
                </div>
              )}
              <Button variant="primary" className="w-full" onClick={() => void start()} disabled={phase === "loading" || !chart}>
                {phase === "loading" || !chart ? <Spinner /> : <Play size={14} fill="currentColor" />}
                {phase === "loading" ? "Loading…" : "Start"}
              </Button>
              {error && <p className="text-[12px] text-warn">{error}</p>}
            </div>
          </div>
        )}

        {paused && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#07060c]/60">
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={() => usePlayer.getState().play()}>
                <Play size={14} fill="currentColor" /> Resume
              </Button>
              <Button onClick={quit}>
                <X size={14} /> Quit
              </Button>
            </div>
          </div>
        )}

        {phase === "results" && stats && (
          <div className="absolute inset-0 overflow-y-auto bg-[#07060c]/85 p-4 backdrop-blur-[2px]">
            <div className="mx-auto mt-[3%] w-full max-w-[480px] space-y-3 rounded-lg border border-line-2 bg-panel p-5">
              <p className="text-[12px] text-ink-3">
                {stats.title} · {stats.world}
                {stats.failed && <span className="ml-2 text-warn">ended at {Math.round(stats.progress * 100)}%</span>}
              </p>
              <div className="flex items-end gap-4">
                <span className="text-[44px] font-semibold leading-none text-ink">{grade}</span>
                <div>
                  <p className="num text-[30px] font-semibold leading-none text-ink">{stats.score.toLocaleString()}</p>
                  <p className="num mt-1 text-[12px] text-ink-2">
                    {(accuracy(stats) * 100).toFixed(1)}% accuracy · best combo {stats.maxCombo}
                  </p>
                </div>
              </div>
              <dl className="num grid grid-cols-4 gap-2 text-center text-[11px]">
                {(
                  [
                    ["Perfect", stats.perfect, "#3fd8f0"],
                    ["Great", stats.great, "#b9a6ff"],
                    ["Good", stats.good, "#ecebf3"],
                    ["Miss", stats.miss, "#ec835a"],
                  ] as const
                ).map(([k, v, col]) => (
                  <div key={k} className="rounded-md border border-line bg-sunken py-2">
                    <dd className="text-[17px] text-ink">{v}</dd>
                    <dt className="mt-0.5 flex items-center justify-center gap-1.5 text-ink-3">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: col }} />
                      {k}
                    </dt>
                  </div>
                ))}
              </dl>
              <dl className="num grid grid-cols-3 gap-2 text-[11px] sm:grid-cols-6">
                {(
                  [
                    ["Taps", "tap"],
                    ["Runs", "run"],
                    ["Short holds", "short"],
                    ["Long holds", "long"],
                    ["Legato", "legato"],
                    ["Doubles", "chord"],
                  ] as const
                ).map(([label, key]) => (
                  <div key={key} className="rounded-md border border-line bg-sunken px-2 py-1.5">
                    <dd className="text-[14px] text-ink">
                      {stats.byTag[key]?.[0] ?? 0}
                      <span className="text-ink-3">/{stats.byTag[key]?.[1] ?? 0}</span>
                    </dd>
                    <dt className="text-ink-3">{label}</dt>
                  </div>
                ))}
              </dl>
              <p className="num text-[12px] text-ink-3">
                Holds completed {stats.holds[0]}/{stats.holds[1]} · drop chords {stats.stars[0]}/{stats.stars[1]}
                {stats.bestSection ? ` · strongest section: ${stats.bestSection}` : ""}
                {stats.meanErrMs != null ? ` · on average ${Math.abs(stats.meanErrMs)} ms ${stats.meanErrMs >= 0 ? "late" : "early"}` : ""}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={() => void start()}>
                  <RotateCcw size={14} /> Play again
                </Button>
                <Button
                  onClick={() => {
                    engine.current?.stop();
                    setPhase("menu");
                  }}
                >
                  Change setup
                </Button>
                {suggested != null && (
                  <Button onClick={() => changeOffset(suggested)}>
                    Set offset to {suggested > 0 ? "+" : ""}
                    {suggested} ms
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <p className="text-[12px] leading-snug text-ink-3">
        Keys: <Kbd>D</Kbd> <Kbd>F</Kbd> <Kbd>J</Kbd> <Kbd>K</Kbd> lanes · <Kbd>Space</Kbd> or <Kbd>Esc</Kbd> pause. On a touch screen, tap the lanes.
      </p>
    </div>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="num rounded border border-line-2 px-1 py-px text-[10px] text-ink-2">{children}</kbd>;
}
