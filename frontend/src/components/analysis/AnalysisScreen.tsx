"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, audioUrl } from "@/lib/api";
import type { AnalysisRecord, AnalysisResult, JobSnapshot } from "@/lib/types";
import { usePlayer } from "@/lib/player";
import { Waveform } from "@/components/viz/Waveform";
import { Button, EmptyState, Spinner, Tabs } from "@/components/ui";
import { AskPanel } from "./AskPanel";
import { FingerprintView } from "./FingerprintView";
import { JobProgress } from "./JobProgress";
import { LabView } from "./LabView";
import { Overview } from "./Overview";
import { TimelineView } from "./TimelineView";
import { TrackHeader } from "./TrackHeader";

type Tab = "overview" | "timeline" | "lab" | "fingerprint";

export function AnalysisScreen({ id }: { id: string }) {
  const [record, setRecord] = useState<AnalysisRecord | null>(null);
  const [job, setJob] = useState<JobSnapshot | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [askOpen, setAskOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [llm, setLlm] = useState(false);
  const resultFor = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const rec = await api.record(id);
      setRecord(rec);
      setJob(rec.job ?? null);
      if (rec.status === "complete" && resultFor.current !== rec.updated_at) {
        resultFor.current = rec.updated_at;
        setResult(await api.result(id));
      }
      return rec;
    } catch (e) {
      setError(e instanceof ApiError && e.status === 404 ? "This analysis does not exist or has been deleted." : e instanceof Error ? e.message : "Failed to load.");
      return null;
    }
  }, [id]);

  useEffect(() => {
    api.health().then((h) => setLlm(h.models.llm)).catch(() => undefined);
  }, []);

  // Poll while the job is queued or running.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      const rec = await refresh();
      if (stop) return;
      if (rec && (rec.status === "queued" || rec.status === "running")) timer = setTimeout(loop, 700);
    };
    void loop();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [refresh]);

  // The recording is the centre: load it into the global player straight away.
  useEffect(() => {
    if (!record) return;
    usePlayer.getState().load({
      id,
      title: result?.track.title ?? record.title ?? record.filename ?? "Untitled",
      artist: result?.track.artist ?? record.artist,
      src: audioUrl(id),
      duration: result?.track.duration ?? record.duration ?? 0,
    });
  }, [id, record, result]);

  const reanalyse = async (mode: "quick" | "deep") => {
    try {
      await api.reanalyse(id, mode, true);
      const loop = async () => {
        const rec = await refresh();
        if (rec && (rec.status === "queued" || rec.status === "running")) setTimeout(loop, 700);
      };
      void loop();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the analysis.");
    }
  };

  const cancel = async () => {
    if (!job) return;
    setCancelling(true);
    try {
      await api.cancel(job.job_id);
    } finally {
      setCancelling(false);
      void refresh();
    }
  };

  if (error && !record)
    return (
      <div className="mx-auto max-w-3xl px-6 py-16">
        <EmptyState title="Analysis unavailable" action={<Link href="/" className="text-[13px] text-violet-2 hover:text-ink">Analyse a recording →</Link>}>
          {error}
        </EmptyState>
      </div>
    );
  if (!record)
    return (
      <div className="flex items-center gap-3 px-8 py-16 text-[13px] text-ink-3">
        <Spinner /> Loading analysis…
      </div>
    );

  const running = record.status === "queued" || record.status === "running";
  const src = audioUrl(id);

  return (
    <div className="flex min-h-[calc(100vh-var(--transport-h))]">
      <div className="min-w-0 flex-1 px-5 pb-10 pt-6 md:px-8">
        {result ? (
          <TrackHeader result={result} record={record} onReanalyse={reanalyse} onAsk={() => setAskOpen((o) => !o)} askOpen={askOpen} />
        ) : (
          <header>
            <h1 className="truncate text-[22px] font-semibold text-ink">{record.title ?? record.filename}</h1>
            <p className="num mt-1 text-[12px] text-ink-3">
              {record.probe ? `${record.probe.codec.toUpperCase()} · ${(record.probe.sample_rate / 1000).toFixed(1)} kHz · ${record.probe.channels} ch` : ""}
            </p>
          </header>
        )}

        <div className="mt-5 rounded-lg border border-line bg-panel px-4 pb-2 pt-3">
          <Waveform src={src} sections={result?.sections ?? []} events={result?.events ?? []} />
        </div>

        {running && job && (
          <div className="mt-5">
            <JobProgress job={job} onCancel={cancel} cancelling={cancelling} />
          </div>
        )}
        {record.status === "failed" && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[rgba(208,59,59,0.45)] bg-[rgba(208,59,59,0.06)] px-4 py-3">
            <p className="text-[13px] text-[#ffb0b0]">{record.error ?? "The analysis failed."}</p>
            <div className="flex gap-2">
              <Button onClick={() => reanalyse("quick")}>Retry quick</Button>
              <Button variant="primary" onClick={() => reanalyse("deep")}>Retry deep</Button>
            </div>
          </div>
        )}
        {record.status === "cancelled" && !result && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line px-4 py-3">
            <p className="text-[13px] text-ink-2">The analysis was cancelled. The recording is still stored and can be analysed again.</p>
            <div className="flex gap-2">
              <Button onClick={() => reanalyse("quick")}>Quick analysis</Button>
              <Button variant="primary" onClick={() => reanalyse("deep")}>Deep analysis</Button>
            </div>
          </div>
        )}
        {record.stale_engine && result && (
          <p className="mt-3 text-[12px] text-warn">This result was produced by an older engine version. Re-analyse to update it.</p>
        )}
        {result?.analysis.warnings.length ? (
          <ul className="mt-3 space-y-0.5 text-[12px] text-warn">
            {result.analysis.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : null}

        {result && (
          <>
            <Tabs
              className="mt-6"
              value={tab}
              onChange={setTab}
              tabs={[
                { id: "overview", label: "Overview" },
                { id: "timeline", label: "Timeline" },
                { id: "lab", label: "Visualisation lab" },
                { id: "fingerprint", label: "Fingerprint" },
              ]}
            />
            <div className="mt-5">
              {tab === "overview" && <Overview result={result} />}
              {tab === "timeline" && <TimelineView result={result} onDeep={() => reanalyse("deep")} />}
              {tab === "lab" && <LabView result={result} />}
              {tab === "fingerprint" && <FingerprintView result={result} />}
            </div>
            <footer className="mt-8 border-t border-line pt-4 text-[11px] leading-relaxed text-ink-3">
              {result.disclosures.map((d) => (
                <p key={d}>{d}</p>
              ))}
              <p>
                Engine {result.engine.version} · {result.analysis.mode_description}
              </p>
            </footer>
          </>
        )}
      </div>

      {result && askOpen && (
        <>
          <aside
            className="sticky top-0 hidden w-[380px] shrink-0 border-l border-line bg-sunken xl:block"
            style={{ height: "calc(100vh - var(--transport-h))" }}
            aria-label="Ask SONORA"
          >
            <AskPanel result={result} llm={llm} onClose={() => setAskOpen(false)} />
          </aside>
          <div className="fixed inset-0 z-50 xl:hidden" role="dialog" aria-modal="true" aria-label="Ask SONORA">
            <div className="absolute inset-0 bg-black/60" onClick={() => setAskOpen(false)} />
            <div className="absolute inset-y-0 right-0 w-full max-w-[420px] border-l border-line bg-sunken" style={{ bottom: "var(--transport-h)" }}>
              <AskPanel result={result} llm={llm} onClose={() => setAskOpen(false)} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
