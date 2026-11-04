"use client";

import { useMemo, useState } from "react";
import type { AnalysisResult } from "@/lib/types";
import { Chip, Panel, Segmented, cx } from "@/components/ui";

const BAND_LABEL: Record<string, string> = {
  sub_bass: "Sub 20–60",
  bass: "Bass 60–250",
  low_mid: "Low-mid 250–500",
  mid: "Mid 0.5–2k",
  high_mid: "High-mid 2–4k",
  presence: "Presence 4–6k",
  brilliance: "Air 6–11k",
};
const PCS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function BandBars({ share }: { share: Record<string, number> }) {
  const entries = Object.entries(share);
  const max = Math.max(...entries.map(([, v]) => v), 1e-6);
  const [hover, setHover] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      {entries.map(([k, v]) => (
        <div key={k} className="flex items-center gap-3 text-[12px]" onMouseEnter={() => setHover(k)} onMouseLeave={() => setHover(null)}>
          <span className="w-32 shrink-0 text-ink-2">{BAND_LABEL[k] ?? k}</span>
          <span className="relative h-3 flex-1">
            <span
              className={cx("absolute inset-y-0 left-0 rounded-r-[4px] transition-opacity", hover && hover !== k ? "opacity-50" : "opacity-100")}
              style={{ width: `${(v / max) * 100}%`, background: "#3987e5", maxWidth: "100%" }}
            />
          </span>
          <span className="num w-12 text-right text-ink">{(v * 100).toFixed(1)}%</span>
        </div>
      ))}
      <p className="text-[11px] text-ink-3">Share of total spectral energy per band (long-term average).</p>
    </div>
  );
}

function ChromaProfile({ profile, keyName, dominant }: { profile: Record<string, number>; keyName: string; dominant: string[] }) {
  const tonic = keyName?.split(" ")[0];
  const max = Math.max(...PCS.map((p) => profile[p] ?? 0), 1e-6);
  return (
    <div>
      <div className="flex h-36 items-end gap-1.5">
        {PCS.map((p) => {
          const v = (profile[p] ?? 0) / max;
          return (
            <div key={p} className="flex flex-1 flex-col items-center gap-1" title={`${p}: ${(profile[p] ?? 0).toFixed(3)}`}>
              <div className="relative w-full flex-1">
                <div
                  className="absolute inset-x-0 bottom-0 rounded-t-[4px]"
                  style={{ height: `${v * 100}%`, background: p === tonic ? "#8b6cff" : dominant.includes(p) ? "#9085e9" : "rgba(182,180,198,0.35)" }}
                />
              </div>
              <span className={cx("num text-[10px]", p === tonic ? "text-violet-2" : "text-ink-3")}>{p}</span>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] text-ink-3">Energy-weighted pitch-class profile. Violet = estimated tonic ({keyName}).</p>
    </div>
  );
}

function GrooveGrid({ pattern }: { pattern: number[] | null }) {
  if (!pattern) return <p className="text-[12px] text-ink-3">Not enough beats for a groove pattern.</p>;
  return (
    <div>
      <div className="grid grid-cols-16 gap-1" style={{ gridTemplateColumns: "repeat(16, minmax(0,1fr))" }}>
        {pattern.map((v, i) => (
          <div key={i} className="flex flex-col items-center gap-1" title={`Step ${i + 1}: ${(v * 100).toFixed(0)}%`}>
            <div className="relative h-16 w-full rounded-sm bg-panel-3">
              <div className="absolute inset-x-0 bottom-0 rounded-sm bg-cyan" style={{ height: `${v * 100}%`, opacity: 0.35 + v * 0.65 }} />
            </div>
            <span className={cx("num text-[9px]", i % 4 === 0 ? "text-ink-2" : "text-ink-3")}>{i % 4 === 0 ? i / 4 + 1 : "·"}</span>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-ink-3">Median percussive onset strength on a 16th-note grid across all bars (beats numbered).</p>
    </div>
  );
}

const RADAR_AXES: [string, string][] = [
  ["brightness", "Brightness"],
  ["percussiveness", "Percussive"],
  ["density", "Density"],
  ["tension", "Tension"],
  ["dynamic_contrast", "Dynamics"],
  ["groove", "Groove"],
  ["repetition", "Repetition"],
  ["harmonic_complexity", "Harmonic complexity"],
];

function SonicRadar({ indicators }: { indicators: Record<string, number | null> }) {
  const axes = RADAR_AXES.filter(([k]) => indicators[k] != null);
  const [hover, setHover] = useState<number | null>(null);
  const cx0 = 150;
  const cy0 = 135;
  const R = 95;
  const pt = (i: number, v: number) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / axes.length;
    return [cx0 + R * v * Math.cos(a), cy0 + R * v * Math.sin(a)];
  };
  const poly = axes.map(([k], i) => pt(i, indicators[k] ?? 0).join(",")).join(" ");
  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 300 270" className="w-full max-w-[340px]" role="img" aria-label="Sonic character radar of signal indicators">
        {[0.25, 0.5, 0.75, 1].map((r) => (
          <polygon key={r} points={axes.map((_, i) => pt(i, r).join(",")).join(" ")} fill="none" stroke="rgba(236,235,243,0.08)" />
        ))}
        {axes.map((_, i) => {
          const [x, y] = pt(i, 1);
          return <line key={i} x1={cx0} y1={cy0} x2={x} y2={y} stroke="rgba(236,235,243,0.08)" />;
        })}
        <polygon points={poly} fill="rgba(63,216,240,0.10)" stroke="#3fd8f0" strokeWidth={2} strokeLinejoin="round" />
        {axes.map(([k, label], i) => {
          const [x, y] = pt(i, indicators[k] ?? 0);
          const [lx, ly] = pt(i, 1.2);
          return (
            <g key={k} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <circle cx={x} cy={y} r={12} fill="transparent" />
              <circle cx={x} cy={y} r={4} fill="#3fd8f0" stroke="#111118" strokeWidth={2} />
              <text x={lx} y={ly + 3} fontSize={10} textAnchor="middle" fill={hover === i ? "#ecebf3" : "#8d8ba0"} fontFamily="var(--font-geist-sans)">
                {label}
                {hover === i ? ` ${Math.round((indicators[k] ?? 0) * 100)}` : ""}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="text-[11px] text-ink-3">Signal indicators mapped to 0–1 with fixed, documented ranges.</p>
    </div>
  );
}

export function FingerprintView({ result }: { result: AnalysisResult }) {
  const fp = result.fingerprint;
  const [group, setGroup] = useState<string>("All");
  const groups = useMemo(() => ["All", ...Array.from(new Set(result.fingerprint_table.map((r) => r.group)))], [result]);
  const rows = result.fingerprint_table.filter((r) => group === "All" || r.group === group);
  const mo = result.model_outputs;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 2xl:grid-cols-3">
        <Panel title="Spectral balance">
          <div className="px-5 py-4">
            <BandBars share={fp.band_energy_share ?? {}} />
          </div>
        </Panel>
        <Panel title="Pitch-class profile">
          <div className="px-5 py-4">
            <ChromaProfile profile={fp.chroma_profile ?? {}} keyName={fp.key} dominant={fp.dominant_pitch_classes ?? []} />
          </div>
        </Panel>
        <Panel title="Sonic character">
          <div className="px-5 py-3">
            <SonicRadar indicators={result.signal_indicators} />
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel title="Groove pattern">
          <div className="px-5 py-4">
            <GrooveGrid pattern={fp.groove_pattern_16} />
            <dl className="mt-4 grid grid-cols-3 gap-3 text-[12px]">
              {[
                ["Groove consistency", fp.groove_consistency],
                ["Syncopation", fp.syncopation],
                ["Rhythmic complexity", fp.rhythmic_complexity],
              ].map(([k, v]) => (
                <div key={k as string}>
                  <dt className="text-ink-3">{k}</dt>
                  <dd className="num text-[15px] text-ink">{v != null ? Number(v).toFixed(2) : "–"}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Panel>
        <Panel title="Instrumentation & style" actions={<Chip>model estimates</Chip>}>
          <div className="grid grid-cols-1 gap-5 px-5 py-4 md:grid-cols-2">
            <div>
              <p className="mb-2 text-[11px] font-medium text-ink-3">Instrument tagger (MTG-Jamendo)</p>
              <ul className="space-y-1.5">
                {result.instrumentation.map((x) => (
                  <li key={x.instrument} className="flex items-center gap-2 text-[12px]">
                    <span className="w-28 truncate text-ink-2">{x.instrument}</span>
                    <span className="relative h-1.5 flex-1 rounded-full bg-panel-3">
                      <span className="absolute inset-y-0 left-0 rounded-full bg-[#9085e9]" style={{ width: `${x.activation * 100}%` }} />
                    </span>
                    <span className="num w-9 text-right text-ink">{Math.round(x.activation * 100)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <p className="mb-2 text-[11px] font-medium text-ink-3">Closest Discogs styles (EffNet)</p>
              <ul className="space-y-1.5 text-[12px]">
                {result.styles.map((s) => (
                  <li key={s.genre + s.style} className="flex justify-between gap-2">
                    <span className="truncate text-ink-2">
                      {s.style} <span className="text-ink-3">· {s.genre}</span>
                    </span>
                    <span className="num text-ink">{Math.round(s.activation * 100)}</span>
                  </li>
                ))}
              </ul>
              <p className="mb-1.5 mt-4 text-[11px] font-medium text-ink-3">Vocals</p>
              <p className="text-[12px] text-ink-2">
                {result.vocals.vocal_time_share != null
                  ? `Voice detected in ${Math.round(result.vocals.vocal_time_share * 100)}% of the track (mean P(voice) ${Math.round((result.vocals.voice_probability ?? 0) * 100)}%).`
                  : "Voice classifier unavailable."}
              </p>
            </div>
          </div>
        </Panel>
      </div>

      <Panel
        title="Acoustic fingerprint"
        actions={<Segmented size="sm" label="Feature group" value={group} onChange={setGroup} options={groups.map((g) => ({ id: g, label: g }))} />}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[12px]">
            <thead>
              <tr className="border-b border-line text-left text-[11px] text-ink-3">
                <th className="px-4 py-2 font-normal">Feature</th>
                <th className="px-3 py-2 text-right font-normal">Value</th>
                <th className="px-3 py-2 font-normal">Type</th>
                <th className="px-4 py-2 font-normal">What it is</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-b border-line last:border-0 hover:bg-panel-2">
                  <td className="px-4 py-2 text-ink">{r.label}</td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                    {typeof r.value === "number" ? (Math.abs(r.value) >= 100 ? r.value.toFixed(0) : Math.abs(r.value) >= 1 ? r.value.toFixed(2) : r.value.toFixed(3)) : r.value}
                    {r.unit && <span className="ml-1 text-ink-3">{r.unit}</span>}
                  </td>
                  <td className="px-3 py-2">
                    <Chip tone={r.kind === "measured" ? "cyan" : r.kind === "estimated" ? "violet" : "neutral"}>{r.kind}</Chip>
                  </td>
                  <td className="px-4 py-2 text-ink-3">
                    {r.description}
                    {r.interpretation && <span className="text-ink-2"> — {r.interpretation}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Raw model outputs">
        <div className="grid grid-cols-1 gap-6 px-5 py-4 lg:grid-cols-3">
          <div>
            <p className="mb-2 text-[11px] font-medium text-ink-3">Classifier probabilities (positive class)</p>
            <ul className="space-y-1 text-[12px]">
              {Object.entries(mo.classifier_probabilities).map(([k, v]) => (
                <li key={k} className="flex justify-between">
                  <span className="text-ink-2">{k.replace("mood_", "").replace("_", " ")}</span>
                  <span className="num text-ink">{(v * 100).toFixed(1)}%</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="mb-2 text-[11px] font-medium text-ink-3">Arousal / valence regressors (1–9)</p>
            {mo.arousal_valence ? (
              <ul className="space-y-1 text-[12px]">
                {Object.entries(mo.arousal_valence.per_model).map(([m, v]) => (
                  <li key={m} className="flex justify-between">
                    <span className="text-ink-2">{m === "deam" ? "DEAM" : "emoMusic"}</span>
                    <span className="num text-ink">
                      V {v.valence.toFixed(2)} · A {v.arousal.toFixed(2)}
                    </span>
                  </li>
                ))}
                <li className="flex justify-between">
                  <span className="text-ink-2">Engagement</span>
                  <span className="num text-ink">{mo.engagement?.toFixed(2) ?? "–"}</span>
                </li>
                <li className="flex justify-between">
                  <span className="text-ink-2">Approachability</span>
                  <span className="num text-ink">{mo.approachability?.toFixed(2) ?? "–"}</span>
                </li>
              </ul>
            ) : (
              <p className="text-[12px] text-ink-3">Unavailable.</p>
            )}
          </div>
          <div>
            <p className="mb-2 text-[11px] font-medium text-ink-3">MTG-Jamendo mood/theme tags (activation · relative)</p>
            <ul className="space-y-1 text-[12px]">
              {mo.mtg_moodtheme_top.slice(0, 8).map((t) => (
                <li key={t.tag} className="flex justify-between">
                  <span className="text-ink-2">{t.tag}</span>
                  <span className="num text-ink">
                    {(t.activation * 100).toFixed(1)} · {Math.round(t.relative_strength)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <p className="border-t border-line px-5 py-2 text-[11px] text-ink-3">
          Direct outputs of the Essentia models, before SONORA&apos;s fusion. Relative strength compares a tag with its distribution over the
          reference corpus ({result.engine.reference_corpus ? `${result.engine.reference_corpus.tracks} tracks` : "built-in baseline"}).
        </p>
      </Panel>
    </div>
  );
}
