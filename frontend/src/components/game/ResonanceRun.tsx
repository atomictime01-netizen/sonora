"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Maximize2, Minimize2, Play, RotateCcw, X } from "lucide-react";
import type { AnalysisRecord, AnalysisResult } from "@/lib/types";
import { api, audioSrc } from "@/lib/api";
import { usePlayer, useIsActive } from "@/lib/player";
import { buildLevel, keyMatch, parseKey, type Chroma, type Difficulty } from "@/lib/game/level";
import { deriveTheme } from "@/lib/game/theme";
import { clampNum as clamp, loadChroma, readOffset, writeOffset } from "@/lib/game/shared";
import { Button, IconButton, Segmented, Spinner, Toggle, cx } from "@/components/ui";
import { Engine, VEHICLE_INFO, type Plant, type SongStats } from "./engine";

/*
  Resonance Run: the React shell around the game engine. It owns the menus (setup, setlist,
  pause, results) and the song → bridge → song flow; the engine owns the canvas and the rules.
*/

type Phase = "menu" | "loading" | "playing" | "bridge" | "results";

interface Song {
  result: AnalysisResult;
  chroma: Chroma | null;
}

interface SetResult {
  songs: SongStats[];
  bridges: { to: string; bonus: number; accuracy: number; label: string; mult: number }[];
}

function accuracy(s: SongStats) {
  const n = s.perfect + s.great + s.good + s.miss;
  return n ? (s.perfect + 0.8 * s.great + 0.5 * s.good) / n : 0;
}

function gradeLetter(s: SongStats) {
  if (s.failed) return "—";
  const a = accuracy(s);
  return a >= 0.95 ? "S" : a >= 0.85 ? "A" : a >= 0.7 ? "B" : a >= 0.5 ? "C" : "D";
}

export function ResonanceRun({ result }: { result: AnalysisResult }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<Engine | null>(null);
  const active = useIsActive(result.id);
  const playing = usePlayer((s) => s.playing);

  const [phase, setPhase] = useState<Phase>("menu");
  const [difficulty, setDifficulty] = useState<Difficulty>("normal");
  const [noFail, setNoFail] = useState(false);
  const [offsetMs, setOffsetMs] = useState(() => (typeof window === "undefined" ? 0 : readOffset()));
  const [library, setLibrary] = useState<AnalysisRecord[]>([]);
  const [extra, setExtra] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [setResult, setSetResult] = useState<SetResult | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);

  const songs = useRef<Song[]>([]);
  const bridgeMatch = useRef<{ label: string; mult: number; to: string }>({ label: "", mult: 1, to: "" });
  const results = useRef<SetResult>({ songs: [], bridges: [] });

  // The current track's chroma, fetched once for the menu preview of the level.
  const [chroma, setChroma] = useState<Chroma | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    loadChroma(result).then((c) => alive && setChroma(c));
    return () => {
      alive = false;
    };
  }, [result]);
  const preview = useMemo(() => (chroma === undefined ? null : buildLevel(result, chroma, difficulty)), [result, chroma, difficulty]);
  const theme = useMemo(() => deriveTheme(result), [result]);
  // The song's world plays behind the menu.
  useEffect(() => {
    if (preview && engine.current) engine.current.preview(preview, theme);
  }, [preview, theme]);

  useEffect(() => {
    api
      .list()
      .then((r) => setLibrary(r.analyses.filter((a) => a.status === "complete" && a.id !== result.id)))
      .catch(() => setLibrary([]));
  }, [result.id]);

  const changeOffset = (v: number) => {
    const c = Math.round(clamp(v, -250, 250));
    setOffsetMs(c);
    if (engine.current) engine.current.offsetMs = c;
    writeOffset(c);
  };

  // --- song flow --------------------------------------------------------------------------------

  const playSong = useCallback(
    async (i: number, mult: number) => {
      const s = songs.current[i];
      const e = engine.current;
      if (!s || !e) return;
      const src = await audioSrc(s.result.id);
      if (!src) {
        setError(`The audio for ${s.result.track.title} is not available.`);
        setPhase("menu");
        return;
      }
      const level = buildLevel(s.result, s.chroma, difficulty);
      const p = usePlayer.getState();
      p.load({ id: s.result.id, title: s.result.track.title, artist: s.result.track.artist, src, duration: s.result.track.duration });
      p.seek(0, true);
      e.startSong(level, deriveTheme(s.result), mult);
      setCurrentId(s.result.id);
      setPhase("playing");
    },
    [difficulty],
  );

  const finishSet = useCallback(() => {
    setSetResult({ songs: [...results.current.songs], bridges: [...results.current.bridges] });
    setPhase("results");
  }, []);

  const onSongEnd = useCallback(
    (stats: SongStats) => {
      results.current.songs.push(stats);
      const i = results.current.songs.length;
      const next = songs.current[i];
      if (stats.failed || !next) {
        usePlayer.getState().pause();
        finishSet();
        return;
      }
      const cur = songs.current[i - 1].result;
      const ka = parseKey(cur.fingerprint?.key as string) ?? { tonic: 0, minor: false };
      const kb = parseKey(next.result.fingerprint?.key as string) ?? { tonic: 0, minor: false };
      const match = keyMatch(ka, kb);
      usePlayer.getState().pause();
      setPhase("bridge");
      engine.current?.startBridge({
        title: next.result.track.title,
        bpm: Number(next.result.fingerprint?.bpm) || 120,
        keyName: (next.result.fingerprint?.key as string) || "unknown key",
        matchLabel: match.label,
        matchTier: match.tier,
      });
      bridgeMatch.current = { label: match.label, mult: match.mult, to: next.result.track.title };
    },
    [finishSet],
  );

  const onBridgeEnd = useCallback(
    (bonus: number, acc: number) => {
      const m = bridgeMatch.current;
      const mult = Math.round((m.mult + 0.1 * acc) * 100) / 100;
      results.current.bridges.push({ to: m.to, bonus, accuracy: acc, label: m.label, mult });
      void playSong(results.current.songs.length, mult);
    },
    [playSong],
  );

  // The engine lives as long as this component; callbacks go through refs so they stay current.
  const cbs = useRef({ onSongEnd, onBridgeEnd });
  useEffect(() => {
    cbs.current = { onSongEnd, onBridgeEnd };
  }, [onSongEnd, onBridgeEnd]);
  useEffect(() => {
    if (!canvas.current || !wrap.current) return;
    const e = new Engine(canvas.current, wrap.current, {
      onSongEnd: (s) => cbs.current.onSongEnd(s),
      onBridgeEnd: (b, a) => cbs.current.onBridgeEnd(b, a),
    });
    e.offsetMs = readOffset();
    engine.current = e;
    return () => {
      e.destroy();
      engine.current = null;
    };
  }, []);

  useEffect(() => {
    if (engine.current) engine.current.noFail = noFail;
  }, [noFail]);

  const start = async () => {
    setError(null);
    (document.activeElement as HTMLElement | null)?.blur?.();
    engine.current?.synth.ensure(); // unlock game audio inside the click
    setPhase("loading");
    try {
      const extraSongs = await Promise.all(
        extra.map(async (id) => {
          const r = await api.result(id);
          return { result: r, chroma: await loadChroma(r) };
        }),
      );
      songs.current = [{ result, chroma: chroma ?? null }, ...extraSongs];
      results.current = { songs: [], bridges: [] };
      setSetResult(null);
      const e = engine.current;
      if (e) {
        e.offsetMs = offsetMs;
        e.noFail = noFail;
      }
      await playSong(0, 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the setlist.");
      setPhase("menu");
    }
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

  const loadedId = usePlayer((s) => s.track?.id);
  const paused = phase === "playing" && !playing && loadedId === currentId;
  const toggleExtra = (id: string) => setExtra((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : xs.length >= 2 ? xs : [...xs, id]));


  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <p className="text-[13px] text-ink-2">
          <span className="font-semibold text-ink">Resonance Run</span> · seven vehicles, gravity flips and terrain built from this
          track&rsquo;s rhythm, energy, notes and mood.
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
            : "relative aspect-[16/9] max-h-[78vh] min-h-[380px] w-full touch-none select-none overflow-hidden rounded-lg border border-line bg-[#07060c]"
        }
      >
        <canvas ref={canvas} className="absolute inset-0 block" role="img" aria-label={`Resonance Run game for ${result.track.title}`} />

        {(phase === "menu" || phase === "loading") && (
          <div className="absolute inset-0 overflow-y-auto bg-[#07060c]/80 p-4 backdrop-blur-[2px]">
            <div className="mx-auto grid max-w-[880px] gap-4 md:grid-cols-[1.1fr_1fr]">
              <section className="rounded-lg border border-line-2 bg-panel p-4">
                <h2 className="text-[17px] font-semibold text-ink">Resonance Run</h2>
                <p className="mt-1 text-[12px] text-ink-3">
                  World: <span className="text-ink-2">{theme.label}</span>, because the song is {theme.why}.
                </p>
                <p className="mt-3 text-[12px] leading-snug text-ink-2">
                  One button (<Kbd>Space</Kbd>, or tap) drives every vehicle. Portals switch vehicle where the music changes character;
                  gravity portals flip the world at key changes and tense moments. Drops hit with a flash and usually a new vehicle.
                </p>
                <ul className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-[11px] leading-snug sm:grid-cols-2">
                  {(Object.keys(VEHICLE_INFO) as (keyof typeof VEHICLE_INFO)[]).map((v) => (
                    <li key={v} className="flex gap-2">
                      <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: `hsl(${VEHICLE_INFO[v].hue},90%,62%)` }} />
                      <span>
                        <span className="font-semibold text-ink">{VEHICLE_INFO[v].label}</span> <span className="text-ink-3">{VEHICLE_INFO[v].hint}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[11px] leading-snug text-ink-3">
                  Echo breaks: pads tuned to the key play a phrase, then you play it back on <Kbd>D</Kbd> <Kbd>F</Kbd> <Kbd>J</Kbd> <Kbd>K</Kbd>.
                  Star notes light the key&rsquo;s constellation; every hit grows your garden.
                </p>
                {preview && (
                  <div className="mt-3">
                    <p className="text-[11px] text-ink-3">This level, start to finish:</p>
                    <div className="mt-1 flex h-2.5 w-full overflow-hidden rounded-sm">
                      {preview.spans.map((sp, i) => (
                        <span
                          key={i}
                          title={`${sp.echo ? "ECHO" : VEHICLE_INFO[sp.mode].label}: ${sp.why}`}
                          style={{ width: `${((sp.x1 - sp.x0) / preview.duration) * 100}%`, background: `hsl(${sp.echo ? 258 : VEHICLE_INFO[sp.mode].hue},85%,58%)` }}
                        />
                      ))}
                    </div>
                    <p className="num mt-1.5 text-[11px] leading-relaxed text-ink-3">
                      {preview.spans.map((sp) => (sp.echo ? "echo" : VEHICLE_INFO[sp.mode].label.toLowerCase())).join(" → ")}
                    </p>
                    <p className="num mt-1 text-[11px] leading-relaxed text-ink-3">
                      {new Set(preview.spans.filter((sp) => !sp.echo).map((sp) => sp.mode)).size} vehicles · {preview.portals.filter((p) => p.kind === "gravity").length}{" "}
                      gravity portals · {preview.actions.length} moves · {preview.drops.length} drops · {Math.round(preview.bpm)} BPM
                    </p>
                  </div>
                )}
              </section>

              <section className="space-y-4 rounded-lg border border-line-2 bg-panel p-4">
                <div>
                  <p className="mb-1.5 text-[12px] text-ink-3">Difficulty</p>
                  <Segmented
                    label="Difficulty"
                    value={difficulty}
                    onChange={setDifficulty}
                    options={[
                      { id: "easy", label: "Easy", title: "Fewer moves, wider corridors, no wave or spider" },
                      { id: "normal", label: "Normal" },
                      { id: "hard", label: "Hard", title: "Denser terrain, tighter corridors, 16th-note wave turns" },
                    ]}
                  />
                </div>
                <Toggle checked={noFail} onChange={setNoFail} label="No-fail" description="Keep playing when resonance runs out." />
                <label className="block text-[12px] text-ink-3">
                  <span className="flex justify-between">
                    <span>Timing offset</span>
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
                <div>
                  <p className="text-[12px] text-ink-3">Setlist: add up to two more songs</p>
                  <p className="text-[11px] leading-snug text-ink-3">
                    Between songs, a bridge has you tap the next tempo. Keys that suit each other raise the next song&rsquo;s multiplier.
                  </p>
                  <ol className="mt-2 max-h-[150px] space-y-1 overflow-y-auto pr-1">
                    <li className="flex items-center gap-2 rounded-md bg-panel-3 px-2 py-1.5 text-[12px] text-ink">
                      <span className="num w-4 text-ink-3">1</span>
                      <span className="truncate">{result.track.title}</span>
                    </li>
                    {library.map((a) => {
                      const pos = extra.indexOf(a.id);
                      return (
                        <li key={a.id}>
                          <button
                            onClick={() => toggleExtra(a.id)}
                            className={cx(
                              "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors",
                              pos >= 0 ? "bg-violet-wash text-ink" : "text-ink-2 hover:bg-panel-2",
                            )}
                          >
                            <span className="num w-4 text-ink-3">{pos >= 0 ? pos + 2 : "+"}</span>
                            <span className="min-w-0 flex-1 truncate">{a.title ?? a.filename}</span>
                            <span className="num shrink-0 text-ink-3">
                              {a.summary?.bpm ? `${Math.round(a.summary.bpm)} BPM` : ""} {a.summary?.key ?? ""}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
                <Button variant="primary" className="w-full" onClick={() => void start()} disabled={phase === "loading" || chroma === undefined}>
                  {phase === "loading" || chroma === undefined ? <Spinner /> : <Play size={14} fill="currentColor" />}
                  {phase === "loading" ? "Loading…" : extra.length ? `Start setlist (${extra.length + 1} songs)` : "Start"}
                </Button>
                {error && <p className="text-[12px] text-warn">{error}</p>}
                {!active && phase === "menu" && <p className="text-[11px] text-ink-3">Starting loads this track into the player.</p>}
              </section>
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

        {phase === "results" && setResult && (
          <Results
            set={setResult}
            offsetMs={offsetMs}
            onOffset={changeOffset}
            onAgain={() => void start()}
            onMenu={() => {
              engine.current?.stop();
              setPhase("menu");
            }}
          />
        )}
      </div>

      <p className="text-[12px] leading-snug text-ink-3">
        Keys: <Kbd>Space</Kbd> (or <Kbd>↑</Kbd> / <Kbd>W</Kbd>) drives every vehicle · <Kbd>D</Kbd> <Kbd>F</Kbd> <Kbd>J</Kbd> <Kbd>K</Kbd> echo pads ·{" "}
        <Kbd>Esc</Kbd> pause. On a touch screen, tap the pads directly and press anywhere else for everything else.
      </p>
    </div>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="num rounded border border-line-2 px-1 py-px text-[10px] text-ink-2">{children}</kbd>;
}

function Results({
  set,
  offsetMs,
  onOffset,
  onAgain,
  onMenu,
}: {
  set: SetResult;
  offsetMs: number;
  onOffset: (v: number) => void;
  onAgain: () => void;
  onMenu: () => void;
}) {
  const total = set.songs.reduce((s, x) => s + x.score, 0) + set.bridges.reduce((s, b) => s + b.bonus, 0);
  const errs = set.songs.map((s) => s.meanErrMs).filter((x): x is number => x != null);
  const meanErr = errs.length ? Math.round(errs.reduce((a, b) => a + b, 0) / errs.length) : null;
  const suggested = meanErr != null && Math.abs(meanErr) >= 15 ? clamp(offsetMs + meanErr, -250, 250) : null;
  const ranked = [...set.songs].sort((a, b) => accuracy(b) - accuracy(a));
  return (
    <div className="absolute inset-0 overflow-y-auto bg-[#07060c]/85 p-4 backdrop-blur-[2px]">
      <div className="mx-auto max-w-[880px] space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border border-line-2 bg-panel p-4">
          <div>
            <p className="text-[12px] text-ink-3">{set.songs.length > 1 ? `Setlist · ${set.songs.length} songs` : "Run complete"}</p>
            <p className="num text-[36px] font-semibold leading-none text-ink">{total.toLocaleString()}</p>
            {meanErr != null && (
              <p className="mt-2 text-[12px] text-ink-3">
                On average you were <span className="num text-ink-2">{Math.abs(meanErr)} ms {meanErr >= 0 ? "late" : "early"}</span>.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {suggested != null && <Button onClick={() => onOffset(suggested)}>Set offset to {suggested > 0 ? "+" : ""}{suggested} ms</Button>}
            <Button onClick={onMenu}>Change setup</Button>
            <Button variant="primary" onClick={onAgain}>
              <RotateCcw size={14} /> Play again
            </Button>
          </div>
        </div>

        {set.songs.map((s, i) => (
          <div key={`${s.id}-${i}`} className="rounded-lg border border-line-2 bg-panel p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="min-w-0 truncate text-[14px] font-semibold text-ink">
                {s.title} <span className="text-[12px] font-normal text-ink-3">· {s.world}</span>
                {s.failed && <span className="ml-2 text-[12px] font-normal text-warn">run ended at {Math.round(s.progress * 100)}%</span>}
              </p>
              <p className="num text-[13px] text-ink-2">
                <span className="mr-3 text-[22px] font-semibold text-ink">{gradeLetter(s)}</span>
                {s.score.toLocaleString()} · {Math.round(accuracy(s) * 100)}% · best combo {s.maxCombo}
              </p>
            </div>
            <dl className="num mt-3 grid grid-cols-3 gap-2 text-[11px] sm:grid-cols-6">
              {(
                [
                  ["Moves on time", s.moves],
                  ["Crashes", [s.crashes, null]],
                  ["Echo", s.echo],
                  ["Vehicles", [s.vehicles.length, 7]],
                  ["Stars", s.stars],
                ] as const
              ).map(([k, [a, b]]) => (
                <div key={k} className="rounded-md border border-line bg-sunken px-2 py-1.5">
                  <dd className="text-[14px] text-ink">
                    {a}
                    {b != null && <span className="text-ink-3">/{b}</span>}
                  </dd>
                  <dt className="text-ink-3">{k}</dt>
                </div>
              ))}
              <div className="rounded-md border border-line bg-sunken px-2 py-1.5">
                <dd className={cx("text-[14px]", s.constellation ? "text-[#fab219]" : "text-ink-3")}>{s.constellation ? "Complete" : "—"}</dd>
                <dt className="text-ink-3">Constellation</dt>
              </div>
            </dl>
            <GardenStrip plants={s.plants} duration={s.duration} ridge={s.ridge} />
            {set.bridges[i] && (
              <p className="mt-2 text-[12px] text-ink-3">
                Bridge to {set.bridges[i].to}: {Math.round(set.bridges[i].accuracy * 100)}% on tempo · {set.bridges[i].label} · next song ×
                {set.bridges[i].mult.toFixed(2)} · +{set.bridges[i].bonus}
              </p>
            )}
          </div>
        ))}

        {set.songs.length > 1 && (
          <div className="rounded-lg border border-line-2 bg-panel p-4">
            <p className="text-[14px] font-semibold text-ink">Song duel</p>
            <p className="mt-1 text-[12px] text-ink-2">
              You played <span className="text-ink">{ranked[0].title}</span> best ({Math.round(accuracy(ranked[0]) * 100)}% accuracy).
            </p>
            <table className="num mt-3 w-full text-left text-[12px]">
              <thead className="text-ink-3">
                <tr>
                  <th className="py-1 font-normal">Song</th>
                  <th className="py-1 font-normal">Energy</th>
                  <th className="py-1 font-normal">Danceability</th>
                  <th className="py-1 font-normal">Valence</th>
                  <th className="py-1 font-normal">BPM</th>
                  <th className="py-1 font-normal">Your accuracy</th>
                </tr>
              </thead>
              <tbody className="text-ink-2">
                {set.songs.map((s, i) => (
                  <tr key={`${s.id}-${i}`} className="border-t border-line">
                    <td className="max-w-[220px] truncate py-1.5 text-ink">{s.title}</td>
                    <td>{Math.round(s.scores.energy)}</td>
                    <td>{Math.round(s.scores.danceability)}</td>
                    <td>{Math.round(s.scores.valence)}</td>
                    <td>{Math.round(s.bpm)}</td>
                    <td>{Math.round(accuracy(s) * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

const GROUP_SHAPE: Record<Plant["group"], number> = { Positive: 0, Negative: 1, Energy: 2, Atmospheric: 3 };

/** The whole song as a garden: every hit planted at its moment, over the song's loudness ridge. */
function GardenStrip({ plants, duration, ridge }: { plants: Plant[]; duration: number; ridge: (t: number) => number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = c.clientWidth || 600;
    const H = 64;
    c.width = W * dpr;
    c.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 3) ctx.lineTo(x, H - 4 - ridge((x / W) * duration) * 22);
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = "rgba(139,108,255,0.12)";
    ctx.fill();
    for (const p of plants) {
      const x = (p.t / duration) * W;
      const h = 10 + 26 * p.size * 0.8;
      ctx.strokeStyle = `hsla(${p.hue - 40},45%,45%,0.7)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, H - 2);
      ctx.lineTo(x, H - 2 - h);
      ctx.stroke();
      ctx.fillStyle = `hsla(${p.hue},85%,65%,0.9)`;
      const r = 1.5 + 1.6 * p.size;
      const shape = GROUP_SHAPE[p.group];
      ctx.beginPath();
      if (shape === 2) {
        ctx.moveTo(x, H - 2 - h - r * 2);
        ctx.lineTo(x + r, H - 2 - h);
        ctx.lineTo(x - r, H - 2 - h);
        ctx.closePath();
      } else ctx.arc(x, H - 2 - h, r * (shape === 3 ? 1.4 : 1), 0, Math.PI * 2);
      ctx.fill();
    }
  }, [plants, duration, ridge]);
  return (
    <div className="mt-3">
      <canvas ref={ref} className="block h-[64px] w-full rounded-md bg-sunken" aria-label={`Garden grown from ${plants.length} hits`} />
      <p className="mt-1 text-[11px] text-ink-3">Your garden: {plants.length} plants, one per hit, coloured by the mood of the moment.</p>
    </div>
  );
}
