"use client";

import { useState } from "react";
import type { AnalysisResult, DimensionKey } from "@/lib/types";
import { DIMENSIONS, DIM_COLOR, DIM_LABEL } from "@/lib/palette";
import { fixed, hz, mmss } from "@/lib/format";
import { usePlayer } from "@/lib/player";
import { EmotionChart, LoudnessCurve } from "@/components/viz/EmotionChart";
import { Chip, EmptyState, Panel, cx } from "@/components/ui";

export function TimelineView({ result, onDeep }: { result: AnalysisResult; onDeep: () => void }) {
  const [dims, setDims] = useState<DimensionKey[]>(["energy", "valence", "danceability", "emotional_intensity"]);
  const [selected, setSelected] = useState<number | null>(null);
  const seek = usePlayer((s) => s.seek);
  const tl = result.timeline;
  const deep = result.analysis.mode === "deep";
  const win = selected != null ? tl.windows[selected] : null;

  return (
    <div className="space-y-5">
      {!deep && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[rgba(139,108,255,0.35)] bg-violet-wash px-4 py-3">
          <p className="text-[13px] text-ink-2">
            Quick analysis gives a coarse 10 s timeline without sections or transitions. Deep analysis adds 3 s resolution, per-window CLAP
            moods, section detection and a narrative.
          </p>
          <button onClick={onDeep} className="text-[13px] font-medium text-violet-2 hover:text-ink">
            Run Deep analysis →
          </button>
        </div>
      )}

      <Panel
        title="Emotional development"
        actions={
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Curves shown">
            {DIMENSIONS.map((d) => {
              const on = dims.includes(d);
              return (
                <button
                  key={d}
                  aria-pressed={on}
                  onClick={() => setDims((cur) => (on ? cur.filter((x) => x !== d) : [...cur, d]))}
                  className={cx(
                    "flex h-6 items-center gap-1.5 rounded border px-2 text-[11px] transition-colors",
                    on ? "border-line-3 text-ink" : "border-line text-ink-3 hover:text-ink-2",
                  )}
                >
                  <span className="h-0.5 w-3 rounded" style={{ background: on ? DIM_COLOR[d] : "var(--line-3)" }} aria-hidden />
                  {DIM_LABEL[d]}
                </button>
              );
            })}
          </div>
        }
      >
        <div className="px-3 pb-3 pt-2">
          <EmotionChart
            trackId={result.id}
            timeline={tl}
            duration={result.track.duration}
            sections={result.sections}
            events={result.events}
            dims={dims}
            selected={selected}
            onSelect={(i, t) => {
              setSelected(i);
              seek(t);
            }}
          />
          <p className="px-2 text-[11px] text-ink-3">
            {tl.window_s} s windows every {tl.hop_s} s, scored with the same evidence fusion as the whole track. Click a moment to jump there
            and inspect it. Magenta markers are detected transitions.
          </p>
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(300px,1fr)]">
        <Panel title={win ? `Moment ${mmss(win.start)}–${mmss(win.end)}` : "Moment inspector"}>
          {win ? (
            <div className="grid grid-cols-1 gap-5 px-5 py-4 md:grid-cols-2">
              <div>
                <p className="mb-2 text-[11px] font-medium text-ink-3">Dimensions in this window</p>
                <ul className="space-y-2">
                  {DIMENSIONS.map((d) => (
                    <li key={d} className="flex items-center gap-3 text-[12px]">
                      <span className="w-32 text-ink-2">{DIM_LABEL[d]}</span>
                      <span className="relative h-1.5 flex-1 rounded-full bg-panel-3">
                        <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${win.dims[d]}%`, background: DIM_COLOR[d] }} />
                        <span className="absolute -top-0.5 h-2.5 w-px bg-ink-2" style={{ left: `${result.scores[d].value}%` }} title="Whole-track value" />
                      </span>
                      <span className="num w-8 text-right text-ink">{Math.round(win.dims[d])}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[11px] text-ink-3">The tick marks the whole-track score.</p>
              </div>
              <div>
                <p className="mb-2 text-[11px] font-medium text-ink-3">Moods here</p>
                <div className="flex flex-wrap gap-1.5">
                  {win.moods.map((m) => (
                    <Chip key={m.id} tone="violet">
                      {m.name} <span className="num opacity-70">{Math.round(m.score)}</span>
                    </Chip>
                  ))}
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-[12px]">
                  {[
                    ["Loudness", win.features.loudness_lufs != null ? `${fixed(win.features.loudness_lufs)} LUFS` : "–"],
                    ["Onsets", `${fixed(win.features.onset_rate)}/s`],
                    ["Brightness", hz(win.features.centroid_hz)],
                    ["Percussive", `${Math.round(win.features.percussive_ratio * 100)}%`],
                    ["Tension", fixed(win.features.tension, 2)],
                    ["Local key", win.features.local_key ?? "–"],
                    ["Vocals", win.features.vocal_presence != null ? `${Math.round(win.features.vocal_presence * 100)}%` : "–"],
                    ["Arousal", win.features.arousal != null ? `${fixed(win.features.arousal, 2)} / 9` : "–"],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-ink-3">{k}</dt>
                      <dd className="num text-ink">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          ) : (
            <p className="px-5 py-6 text-[13px] text-ink-3">Click anywhere on the timeline to inspect that moment and jump the playhead to it.</p>
          )}
        </Panel>

        <Panel title="Loudness over time">
          <div className="px-3 py-3">
            <LoudnessCurve trackId={result.id} curve={result.loudness_curve} duration={result.track.duration} />
          </div>
        </Panel>
      </div>

      {deep && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <Panel title="Sections">
            {result.sections.length ? (
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="border-b border-line text-left text-[11px] text-ink-3">
                    <th className="px-4 py-2 font-normal">Time</th>
                    <th className="px-2 py-2 font-normal">Section</th>
                    <th className="px-2 py-2 text-right font-normal">Energy</th>
                    <th className="px-2 py-2 text-right font-normal">Valence</th>
                    <th className="px-4 py-2 text-right font-normal">Intensity</th>
                  </tr>
                </thead>
                <tbody>
                  {result.sections.map((s) => (
                    <tr key={s.start} className="border-b border-line last:border-0 hover:bg-panel-2">
                      <td className="px-4 py-2">
                        <button onClick={() => seek(s.start, true)} className="num text-ink-2 hover:text-cyan" title="Play from here">
                          {mmss(s.start)}–{mmss(s.end)}
                        </button>
                      </td>
                      <td className="px-2 py-2">
                        <span className="text-ink">{s.name}</span>
                        {s.label && (
                          <span className="block text-[11px] text-ink-3" title={s.evidence.join("; ")}>
                            {s.evidence[0]} · confidence {Math.round((s.label_confidence ?? 0) * 100)}%
                          </span>
                        )}
                        {!s.label && <span className="block text-[11px] text-ink-3">{s.repeats > 1 ? `recurs ${s.repeats}×` : "unique material"}</span>}
                      </td>
                      <td className="num px-2 py-2 text-right text-ink">{s.energy != null ? Math.round(s.energy) : "–"}</td>
                      <td className="num px-2 py-2 text-right text-ink">{s.valence != null ? Math.round(s.valence) : "–"}</td>
                      <td className="num px-4 py-2 text-right text-ink">{s.intensity != null ? Math.round(s.intensity) : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="p-4">
                <EmptyState title="No sections detected">The recording is too short or too uniform for reliable segmentation.</EmptyState>
              </div>
            )}
            <p className="border-t border-line px-4 py-2 text-[11px] text-ink-3">
              Functional names (intro, chorus, drop…) are only given when rule-based evidence supports them; otherwise sections keep neutral
              letters by similarity.
            </p>
          </Panel>

          <Panel title="How it develops">
            <div className="px-5 py-4">
              <p className="text-[13px] leading-relaxed text-ink-2">{result.narrative.text}</p>
              <ol className="mt-4 space-y-1.5 border-l border-line-2 pl-4">
                {result.narrative.beats.map((b, i) => (
                  <li key={i} className="text-[12px] text-ink-3">
                    <button onClick={() => seek(b.time, true)} className="text-left hover:text-ink">
                      {b.text}
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
