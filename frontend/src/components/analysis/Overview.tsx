"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { ApiError, api } from "@/lib/api";
import type { AnalysisResult } from "@/lib/types";
import { DIMENSIONS } from "@/lib/palette";
import { fixed, hz } from "@/lib/format";
import { TunerScale } from "@/components/scores/TunerScale";
import { MoodPanel } from "@/components/moods/MoodPanel";
import { Button, Chip, Panel, Spinner } from "@/components/ui";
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
  const ex = result.explanation;
  return (
    <Panel title="Why does it sound this way?" actions={<Chip>measured</Chip>}>
      <div className="px-5 py-4 text-[13px] leading-relaxed text-ink-2">
        {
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
        }
      </div>
    </Panel>
  );
}

type Summary = NonNullable<AnalysisResult["llm_explanation"]>;
// One request per analysis, shared across tab switches and re-renders.
const pending = new Map<string, Promise<Summary>>();

function requestSummary(id: string): Promise<Summary> {
  let p = pending.get(id);
  if (!p) {
    p = api.summary(id).finally(() => pending.delete(id));
    pending.set(id, p);
  }
  return p;
}

/**
 * The AI-written summary. It is not part of the analysis job any more: the measured results
 * appear first, then the page asks for the summary and shows it here, at the end.
 */
export function AiSummary({ result }: { result: AnalysisResult }) {
  const [state, setState] = useState<{ id: string; summary: Summary | null; status: "idle" | "loading" | "error" | "off"; error?: string }>(
    () => ({ id: result.id, summary: result.llm_explanation, status: "idle" }),
  );
  const current = state.id === result.id ? state : { id: result.id, summary: result.llm_explanation, status: "idle" as const };
  const auto = result.analysis.ai_summary !== false;

  const generate = () => {
    const id = result.id;
    setState({ id, summary: null, status: "loading" });
    requestSummary(id)
      .then((summary) => setState({ id, summary, status: "idle" }))
      .catch((e) =>
        setState({
          id,
          summary: null,
          status: e instanceof ApiError && e.status === 400 ? "off" : "error",
          error: e instanceof Error ? e.message : "The summary could not be written.",
        }),
      );
  };

  useEffect(() => {
    if (current.summary || !auto || current.status !== "idle") return;
    // Let the measured results paint first, then ask for the summary.
    const t = window.setTimeout(generate, 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result.id]);

  if (current.status === "off") return null;
  return (
    <Panel
      title="AI summary"
      actions={
        current.summary ? (
          <Chip tone="violet">{current.summary.model}</Chip>
        ) : current.status === "loading" ? (
          <span className="flex items-center gap-2 text-[11px] text-ink-3">
            <Spinner className="h-3.5 w-3.5" /> Summary loading…
          </span>
        ) : undefined
      }
    >
      <div className="px-5 py-4 text-[13px] leading-relaxed text-ink-2" aria-live="polite">
        {current.summary ? (
          <>
            <Markdown text={current.summary.markdown} />
            <p className="mt-3 text-[11px] text-ink-3">
              Written by {current.summary.model} from SONORA&apos;s measurements above. {current.summary.data_sent}
            </p>
          </>
        ) : current.status === "loading" ? (
          <div className="flex items-center gap-3 text-ink-3">
            <Spinner />
            <span>Summary loading… An AI model is writing it from the measurements above; this usually takes 20–40 seconds.</span>
          </div>
        ) : current.status === "error" ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-ink-3">{current.error}</span>
            <Button size="sm" onClick={generate}>
              <RefreshCw size={13} /> Try again
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-ink-3">
              Have an AI model summarise these results in plain language. Only derived numbers are sent, never audio.
            </span>
            <Button size="sm" onClick={generate}>
              <Sparkles size={13} /> Write AI summary
            </Button>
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
              {Math.round(result.audio_llm_caption.excerpt.start_s)} s. It does not feed SONORA&apos;s scores.{" "}
              {result.audio_llm_caption.disclosure}
            </p>
          </div>
        </Panel>
      )}
      <AiSummary result={result} />
    </div>
  );
}
