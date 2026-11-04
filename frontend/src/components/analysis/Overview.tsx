"use client";

import { useState } from "react";
import type { AnalysisResult } from "@/lib/types";
import { DIMENSIONS } from "@/lib/palette";
import { fixed, hz } from "@/lib/format";
import { TunerScale } from "@/components/scores/TunerScale";
import { MoodPanel } from "@/components/moods/MoodPanel";
import { Chip, Panel, Segmented } from "@/components/ui";
import { Markdown } from "./Markdown";
import { useLiveWindow } from "./hooks";

export function KeyReadouts({ result }: { result: AnalysisResult }) {
  const fp = result.fingerprint;
  const items: [string, string, string?][] = [
    ["Tempo", fp.bpm ? `${Math.round(fp.bpm)}` : "–", "BPM"],
    ["Key", fp.key ?? "–", fp.mode_tendency_label],
    ["Loudness", fixed(fp.integrated_lufs, 1), "LUFS"],
    ["Range", fixed(fp.loudness_range_lu, 1), "LU"],
    ["True peak", fixed(fp.true_peak_dbtp, 1), "dBTP"],
    ["Centroid", hz(fp.spectral_centroid_hz), "brightness"],
    ["Harmonic", fp.harmonicity != null ? `${Math.round(fp.harmonicity * 100)}%` : "–", "of energy"],
    ["Onsets", fixed(fp.onset_rate_per_s, 1), "per second"],
  ];
  return (
    <dl className="grid grid-cols-2 divide-line sm:grid-cols-4 xl:grid-cols-8 xl:divide-x">
      {items.map(([k, v, u]) => (
        <div key={k} className="px-4 py-3">
          <dt className="text-[11px] text-ink-3">{k}</dt>
          <dd className="num mt-0.5 truncate text-[17px] font-medium text-ink" title={`${v} ${u ?? ""}`}>
            {v}
          </dd>
          <dd className="truncate text-[11px] text-ink-3">{u}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Explanation({ result }: { result: AnalysisResult }) {
  const hasLlm = !!result.llm_explanation;
  const [source, setSource] = useState<"ai" | "sonora">(hasLlm ? "ai" : "sonora");
  const ex = result.explanation;
  return (
    <Panel
      title="Why does it sound this way?"
      actions={
        hasLlm ? (
          <Segmented
            size="sm"
            label="Explanation source"
            value={source}
            onChange={setSource}
            options={[
              { id: "ai", label: "AI-written", title: `Written by ${result.llm_explanation?.model} from derived data` },
              { id: "sonora", label: "Measured", title: "SONORA's deterministic explanation" },
            ]}
          />
        ) : undefined
      }
    >
      <div className="px-5 py-4 text-[13px] leading-relaxed text-ink-2">
        {source === "ai" && result.llm_explanation ? (
          <>
            <Markdown text={result.llm_explanation.markdown} />
            <p className="mt-3 text-[11px] text-ink-3">
              Written by {result.llm_explanation.model} from SONORA&apos;s measurements. {result.llm_explanation.data_sent}
            </p>
          </>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.4fr_1fr]">
            <div className="space-y-3">
              {ex.paragraphs.map((p) => (
                <div key={p.title}>
                  <h3 className="mb-1 text-[12px] font-semibold text-ink">{p.title}</h3>
                  <p>{p.text}</p>
                </div>
              ))}
            </div>
            <div>
              <h3 className="mb-1.5 flex items-center gap-2 text-[12px] font-semibold text-ink">
                Observations <Chip>measured</Chip>
              </h3>
              <ul className="space-y-1.5 text-[12px]">
                {ex.observations.map((o) => (
                  <li key={o} className="border-l border-line-2 pl-3">
                    {o}
                  </li>
                ))}
              </ul>
              <ul className="mt-3 space-y-1 text-[11px] text-ink-3">
                {ex.caveats.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}

export function Overview({ result }: { result: AnalysisResult }) {
  const live = useLiveWindow(result);
  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-line bg-panel">
        <KeyReadouts result={result} />
      </div>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(320px,1fr)]">
        <Panel
          title="Musical profile"
          actions={
            <span className="text-[11px] text-ink-3">
              {live ? <span className="text-cyan">cyan marks = now</span> : "needle halo = ± uncertainty · dashed = low confidence"}
            </span>
          }
        >
          <div className="grid grid-cols-1 gap-x-8 gap-y-7 px-5 py-5 md:grid-cols-2">
            {DIMENSIONS.map((d) => (
              <TunerScale key={d} dim={d} score={result.scores[d]} live={live ? live.dims[d] : null} />
            ))}
          </div>
        </Panel>
        <Panel
          title="Mood profile"
          actions={result.mood_summary.clap_used ? <Chip tone="cyan">CLAP</Chip> : <Chip title="CLAP runs in Deep analysis">no CLAP</Chip>}
        >
          <MoodPanel result={result} />
        </Panel>
      </div>
      <Explanation result={result} />
      {result.audio_llm_caption && (
        <Panel title="Audio-language model caption" actions={<Chip tone="magenta">remote · {result.audio_llm_caption.model}</Chip>}>
          <div className="px-5 py-4">
            <p className="text-[13px] leading-relaxed text-ink-2">{result.audio_llm_caption.text}</p>
            <p className="mt-2 text-[11px] text-ink-3">
              Heard by a remote model from a {Math.round(result.audio_llm_caption.excerpt.duration_s)} s excerpt starting at{" "}
              {Math.round(result.audio_llm_caption.excerpt.start_s)} s. It does not feed SONORA&apos;s scores. {result.audio_llm_caption.disclosure}
            </p>
          </div>
        </Panel>
      )}
    </div>
  );
}
