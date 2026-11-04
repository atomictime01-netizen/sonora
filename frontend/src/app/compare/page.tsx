"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Check, Pause, Play } from "lucide-react";
import { api, audioSrc, type CompareResult, type CompareTrack } from "@/lib/api";
import type { AnalysisRecord, DimensionKey } from "@/lib/types";
import { DIMENSIONS, DIM_LABEL, TRACK_COLORS } from "@/lib/palette";
import { fixed, hz, mmss } from "@/lib/format";
import { usePlayer } from "@/lib/player";
import { Button, Chip, EmptyState, Panel, Segmented, Spinner, cx } from "@/components/ui";
import { Markdown } from "@/components/analysis/Markdown";

const MAX = 3;

function Radar({ tracks }: { tracks: CompareTrack[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const cx0 = 170;
  const cy0 = 150;
  const R = 110;
  const pt = (i: number, v: number) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / DIMENSIONS.length;
    return [cx0 + R * (v / 100) * Math.cos(a), cy0 + R * (v / 100) * Math.sin(a)];
  };
  return (
    <svg viewBox="0 0 340 300" className="w-full max-w-[420px]" role="img" aria-label="Six-dimension profiles overlaid">
      {[25, 50, 75, 100].map((r) => (
        <polygon key={r} points={DIMENSIONS.map((_, i) => pt(i, r).join(",")).join(" ")} fill="none" stroke="rgba(236,235,243,0.08)" />
      ))}
      {DIMENSIONS.map((d, i) => {
        const [x, y] = pt(i, 100);
        const [lx, ly] = pt(i, 122);
        return (
          <g key={d} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <line x1={cx0} y1={cy0} x2={x} y2={y} stroke="rgba(236,235,243,0.08)" />
            <text
              x={lx}
              y={ly + 3}
              fontSize={10}
              textAnchor="middle"
              fill={hover === i ? "#ecebf3" : "#8d8ba0"}
              fontFamily="var(--font-geist-sans)"
            >
              {DIM_LABEL[d].replace("Emotional ", "")}
            </text>
          </g>
        );
      })}
      {tracks.map((t, ti) => (
        <g key={t.id}>
          <polygon
            points={DIMENSIONS.map((d, i) => pt(i, t.scores[d]).join(",")).join(" ")}
            fill={`${TRACK_COLORS[ti]}1a`}
            stroke={TRACK_COLORS[ti]}
            strokeWidth={2}
            strokeLinejoin="round"
          />
          {DIMENSIONS.map((d, i) => {
            const [x, y] = pt(i, t.scores[d]);
            return <circle key={d} cx={x} cy={y} r={4} fill={TRACK_COLORS[ti]} stroke="#111118" strokeWidth={2} />;
          })}
        </g>
      ))}
      {hover != null && (
        <g>
          <rect x={8} y={8} width={150} height={18 + tracks.length * 16} rx={6} fill="#1c1c27" stroke="rgba(236,235,243,0.12)" />
          <text x={18} y={22} fontSize={10} fill="#8d8ba0" fontFamily="var(--font-geist-sans)">
            {DIM_LABEL[DIMENSIONS[hover]]}
          </text>
          {tracks.map((t, ti) => (
            <g key={t.id}>
              <line x1={18} x2={28} y1={34 + ti * 16} y2={34 + ti * 16} stroke={TRACK_COLORS[ti]} strokeWidth={2} />
              <text x={34} y={38 + ti * 16} fontSize={11} fill="#ecebf3" fontFamily="var(--font-geist-mono)">
                {Math.round(t.scores[DIMENSIONS[hover]])} · {t.letter}
              </text>
            </g>
          ))}
        </g>
      )}
    </svg>
  );
}

function TimelineOverlay({ tracks }: { tracks: CompareTrack[] }) {
  const [dim, setDim] = useState<string>("energy");
  const W = 640;
  const H = 200;
  const x = (i: number, n: number) => 34 + (i / (n - 1)) * (W - 46);
  const y = (v: number) => 10 + (1 - v / 100) * (H - 34);
  return (
    <div>
      <Segmented
        size="sm"
        label="Dimension"
        value={dim}
        onChange={setDim}
        options={(["energy", "valence", "emotional_intensity", "danceability"] as const).map((d) => ({
          id: d,
          label: DIM_LABEL[d].replace("Emotional ", ""),
        }))}
      />
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-3 w-full"
        role="img"
        aria-label={`${DIM_LABEL[dim as DimensionKey]} over normalised track time`}
      >
        {[0, 50, 100].map((v) => (
          <g key={v}>
            <line x1={34} x2={W - 12} y1={y(v)} y2={y(v)} stroke="rgba(236,235,243,0.07)" />
            <text x={28} y={y(v) + 3} fontSize={10} textAnchor="end" fill="#8d8ba0" fontFamily="var(--font-geist-mono)">
              {v}
            </text>
          </g>
        ))}
        {["0%", "25%", "50%", "75%", "100%"].map((l, i) => (
          <text
            key={l}
            x={34 + (i / 4) * (W - 46)}
            y={H - 6}
            fontSize={10}
            textAnchor="middle"
            fill="#8d8ba0"
            fontFamily="var(--font-geist-mono)"
          >
            {l}
          </text>
        ))}
        {tracks.map((t, ti) => {
          const c = t.timeline[dim] ?? [];
          if (c.length < 2) return null;
          return (
            <path
              key={t.id}
              d={c.map((v, i) => `${i ? "L" : "M"}${x(i, c.length)},${y(v)}`).join("")}
              fill="none"
              stroke={TRACK_COLORS[ti]}
              strokeWidth={2}
              strokeLinejoin="round"
            />
          );
        })}
      </svg>
      <p className="text-[11px] text-ink-3">Time is normalised to each track&apos;s length so arcs can be compared directly.</p>
    </div>
  );
}

function Legend({ tracks }: { tracks: CompareTrack[] }) {
  const player = usePlayer();
  return (
    <ul className="flex flex-wrap gap-x-6 gap-y-2">
      {tracks.map((t, i) => {
        const active = player.track?.id === t.id;
        return (
          <li key={t.id} className="flex items-center gap-2">
            <span className="h-[2px] w-5 rounded" style={{ background: TRACK_COLORS[i] }} aria-hidden />
            <span className="num text-[12px] text-ink-3">{t.letter}</span>
            <Link href={`/analysis/${t.id}`} className="max-w-[220px] truncate text-[13px] text-ink hover:text-cyan">
              {t.title}
            </Link>
            <button
              aria-label={active && player.playing ? `Pause ${t.title}` : `Play ${t.title}`}
              onClick={() => {
                if (active) player.toggle();
                else
                  void audioSrc(t.id).then(
                    (src) =>
                      src &&
                      usePlayer.getState().load(
                        {
                          id: t.id,
                          title: t.title,
                          artist: t.artist,
                          src,
                          duration: t.duration,
                        },
                        true,
                      ),
                  );
              }}
              className="flex h-7 w-7 items-center justify-center rounded-full border border-line-2 text-ink-2 hover:border-cyan hover:text-cyan"
            >
              {active && player.playing ? <Pause size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export default function ComparePage() {
  const [all, setAll] = useState<AnalysisRecord[] | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  const [fetched, setFetched] = useState<{
    key: string;
    res: CompareResult | null;
    error: string | null;
  } | null>(null);
  const [llm, setLlm] = useState(false);
  const [writing, setWriting] = useState(false);
  const key = ids.join(",");

  useEffect(() => {
    api
      .list(true)
      .then((r) => {
        const complete = r.analyses.filter((a) => a.status === "complete");
        setAll(complete);
        const pre = new URLSearchParams(window.location.search).get("ids");
        if (pre)
          setIds(
            pre
              .split(",")
              .filter((id) => complete.some((a) => a.id === id))
              .slice(0, MAX),
          );
      })
      .catch(() => setAll([]));
    api
      .health()
      .then((h) => setLlm(h.models.llm))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (ids.length < 2) return;
    let alive = true;
    window.history.replaceState(null, "", `/compare?ids=${key}`);
    api
      .compare(ids)
      .then((r) => alive && setFetched({ key, res: r, error: null }))
      .catch((e: Error) => alive && setFetched({ key, res: null, error: e.message }));
    return () => {
      alive = false;
    };
  }, [ids, key]);

  // Derived: only show a result that belongs to the current selection.
  const current = ids.length >= 2 && fetched?.key === key ? fetched : null;
  const res = current?.res ?? null;
  const error = current?.error ?? null;
  const loading = ids.length >= 2 && !current;
  const setRes = (r: CompareResult) => setFetched({ key, res: r, error: null });

  const toggle = (id: string) => setIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= MAX ? cur : [...cur, id]));

  const moodRows = useMemo(() => {
    if (!res) return [];
    const names = new Map<string, string>();
    res.tracks.forEach((t) => t.moods.slice(0, 4).forEach((m) => names.set(m.id, m.name)));
    return Array.from(names.entries()).map(([id, name]) => ({
      id,
      name,
      values: res.tracks.map((t) => t.moods.find((m) => m.id === id)?.score ?? 0),
    }));
  }, [res]);

  return (
    <div className="mx-auto max-w-[1280px] px-5 pb-10 pt-8 md:px-8">
      <h1 className="text-[24px] font-semibold tracking-[-0.01em] text-ink">Compare recordings</h1>
      <p className="mt-1 text-[13px] text-ink-3">Choose two or three completed analyses. Colours stay fixed to A, B and C.</p>

      <div className="mt-5">
        {all === null ? (
          <Spinner />
        ) : all.length < 2 ? (
          <EmptyState
            title="Analyse at least two recordings first"
            action={
              <Link href="/" className="text-[13px] text-violet-2 hover:text-ink">
                Analyse a recording →
              </Link>
            }
          />
        ) : (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Recordings to compare">
            {all.map((a) => {
              const idx = ids.indexOf(a.id);
              const on = idx >= 0;
              return (
                <button
                  key={a.id}
                  onClick={() => toggle(a.id)}
                  aria-pressed={on}
                  disabled={!on && ids.length >= MAX}
                  className={cx(
                    "flex h-9 max-w-[260px] items-center gap-2 rounded-md border px-3 text-[12px] transition-colors disabled:opacity-40",
                    on ? "border-line-3 bg-panel-3 text-ink" : "border-line-2 text-ink-2 hover:border-line-3",
                  )}
                >
                  {on ? (
                    <span
                      className="num flex h-4 w-4 items-center justify-center rounded-sm text-[10px] font-semibold text-white"
                      style={{ background: TRACK_COLORS[idx] }}
                    >
                      {String.fromCharCode(65 + idx)}
                    </span>
                  ) : (
                    <Check size={13} className="text-ink-3 opacity-0" aria-hidden />
                  )}
                  <span className="truncate">{a.title || a.filename}</span>
                  <span className="num text-ink-3">{a.mode[0]}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {error && <p className="mt-4 text-[13px] text-[#ff8a8a]">{error}</p>}
      {loading && (
        <div className="mt-6">
          <Spinner />
        </div>
      )}

      {res && !loading && (
        <div className="mt-7 space-y-5">
          <Legend tracks={res.tracks} />
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <Panel
              title="How are these tracks different?"
              actions={
                llm && !res.llm_summary ? (
                  <Button
                    size="sm"
                    onClick={async () => {
                      setWriting(true);
                      try {
                        setRes(await api.compare(ids, true));
                      } finally {
                        setWriting(false);
                      }
                    }}
                    disabled={writing}
                  >
                    {writing ? "Writing…" : "Explain with AI"}
                  </Button>
                ) : undefined
              }
            >
              <div className="px-5 py-4">
                {res.differences.length ? (
                  <ul className="space-y-2.5">
                    {res.differences.map((d) => (
                      <li key={d.text} className="flex gap-3 text-[13px] leading-relaxed text-ink-2">
                        <Chip className="mt-0.5 shrink-0">{d.kind}</Chip>
                        {d.text}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[13px] text-ink-3">These recordings are very similar on every measured dimension.</p>
                )}
                {res.llm_summary && (
                  <div className="mt-5 border-t border-line pt-4 text-[13px] leading-relaxed text-ink-2">
                    <Markdown text={res.llm_summary} />
                    <p className="mt-2 text-[11px] text-ink-3">Written by {res.llm_model} from the analyses&apos; derived data.</p>
                  </div>
                )}
              </div>
            </Panel>
            <Panel title="Profiles">
              <div className="flex flex-col items-center px-4 py-3">
                <Radar tracks={res.tracks} />
              </div>
            </Panel>
          </div>

          <Panel title="Six dimensions">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-[12px]">
                <thead>
                  <tr className="border-b border-line text-left text-[11px] text-ink-3">
                    <th className="px-4 py-2 font-normal">Dimension</th>
                    {res.tracks.map((t, i) => (
                      <th key={t.id} className="px-3 py-2 text-right font-normal">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-[2px] w-3" style={{ background: TRACK_COLORS[i] }} />
                          {t.letter}
                        </span>
                      </th>
                    ))}
                    <th className="px-4 py-2 text-right font-normal">Spread</th>
                  </tr>
                </thead>
                <tbody>
                  {DIMENSIONS.map((d) => {
                    const vals = res.tracks.map((t) => t.scores[d]);
                    return (
                      <tr key={d} className="border-b border-line last:border-0">
                        <td className="px-4 py-2 text-ink">{DIM_LABEL[d]}</td>
                        {res.tracks.map((t) => (
                          <td key={t.id} className="num px-3 py-2 text-right text-ink">
                            {Math.round(t.scores[d])}
                            <span className="ml-1 text-[10px] text-ink-3">{t.confidence[d][0]}</span>
                          </td>
                        ))}
                        <td className="num px-4 py-2 text-right text-ink-2">{Math.round(Math.max(...vals) - Math.min(...vals))}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="px-4 pb-3 pt-1 text-[11px] text-ink-3">
                Small letters give each score&apos;s confidence (high / medium / low).
              </p>
            </div>
          </Panel>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <Panel title="Mood comparison">
              <div className="space-y-3 px-5 py-4">
                {moodRows.map((m) => (
                  <div key={m.id}>
                    <p className="mb-1 text-[12px] text-ink-2">{m.name}</p>
                    {m.values.map((v, i) => (
                      <div key={i} className="mb-0.5 flex items-center gap-2" title={`${res.tracks[i].letter}: ${Math.round(v)}`}>
                        <span className="num w-3 text-[10px] text-ink-3">{res.tracks[i].letter}</span>
                        <span className="relative h-2 flex-1">
                          <span
                            className="absolute inset-y-0 left-0 rounded-r-[4px]"
                            style={{
                              width: `${v}%`,
                              background: TRACK_COLORS[i],
                            }}
                          />
                        </span>
                        <span className="num w-7 text-right text-[11px] text-ink">{Math.round(v)}</span>
                      </div>
                    ))}
                  </div>
                ))}
                <p className="text-[11px] text-ink-3">Union of each track&apos;s four strongest moods; evidence strength 0–100.</p>
              </div>
            </Panel>
            <Panel title="Emotional progression">
              <div className="px-5 py-4">
                <TimelineOverlay tracks={res.tracks} />
              </div>
            </Panel>
          </div>

          <Panel title="Acoustic fingerprint differences">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-[12px]">
                <thead>
                  <tr className="border-b border-line text-left text-[11px] text-ink-3">
                    <th className="px-4 py-2 font-normal">Measurement</th>
                    {res.tracks.map((t) => (
                      <th key={t.id} className="px-3 py-2 text-right font-normal">
                        {t.letter}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ["Duration", (t: CompareTrack) => mmss(t.duration)],
                      ["Tempo", (t: CompareTrack) => (t.bpm ? `${Math.round(t.bpm)} BPM` : "–")],
                      ["Key · Camelot", (t: CompareTrack) => `${t.key ?? "–"}${t.camelot ? ` · ${t.camelot}` : ""}`],
                      ["Integrated loudness", (t: CompareTrack) => `${fixed(t.integrated_lufs)} LUFS`],
                      ["Loudness range", (t: CompareTrack) => `${fixed(t.loudness_range_lu)} LU`],
                      ["Spectral centroid", (t: CompareTrack) => hz(t.spectral_centroid_hz)],
                      ["Harmonic share", (t: CompareTrack) => (t.harmonicity != null ? `${Math.round(t.harmonicity * 100)}%` : "–")],
                      ["Onset rate", (t: CompareTrack) => `${fixed(t.onset_rate_per_s)}/s`],
                      ["Pulse clarity", (t: CompareTrack) => fixed(t.pulse_clarity, 2)],
                      ["Groove consistency", (t: CompareTrack) => fixed(t.groove_consistency, 2)],
                      ["Syncopation", (t: CompareTrack) => fixed(t.syncopation, 2)],
                      ["Tonal tension", (t: CompareTrack) => fixed(t.tonal_tension, 2)],
                      ["Instrumentation (est.)", (t: CompareTrack) => t.instrumentation.join(", ")],
                    ] as [string, (t: CompareTrack) => string][]
                  ).map(([label, fn]) => (
                    <tr key={label} className="border-b border-line last:border-0">
                      <td className="px-4 py-2 text-ink-2">{label}</td>
                      {res.tracks.map((t) => (
                        <td key={t.id} className="num px-3 py-2 text-right text-ink">
                          {fn(t)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-x-8 gap-y-2 border-t border-line px-4 py-3 text-[12px]">
              {res.pairwise.map((p) => (
                <span key={p.a + p.b} className="text-ink-2">
                  {p.a}↔{p.b}: profile similarity <span className="num text-ink">{Math.round(p.similarity)}</span>
                  {p.dj_mix && (
                    <span className="text-ink-3">
                      {" "}
                      · {p.dj_mix.harmonic_match ? "harmonically compatible" : "keys clash"} ·{" "}
                      {p.dj_mix.tempo_compatible ? "tempo-compatible" : "tempo apart"}
                    </span>
                  )}
                </span>
              ))}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
