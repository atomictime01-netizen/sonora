"use client";

import { Check, CircleDashed, CircleSlash, Loader2, TriangleAlert } from "lucide-react";
import type { JobSnapshot } from "@/lib/types";
import { Button, cx } from "@/components/ui";

const STAGE_HINT: Record<string, string> = {
  decode: "FFmpeg decodes to 22.05 kHz (signal), 16 kHz (Essentia) and 48 kHz (CLAP).",
  loudness: "ITU-R BS.1770 gated loudness, loudness range, true peak and stereo image.",
  spectral: "STFT, spectral centroid/bandwidth/rolloff/flatness, MFCCs and harmonic–percussive separation.",
  rhythm: "Beat tracking, tempo periodicity, groove grid and syncopation.",
  tonal: "Pitch-class profile, key estimation, harmonic change and tonal tension.",
  embeddings: "EfficientNet (Discogs) embeddings and 15 trained classifier heads.",
  emotion_models: "MusiCNN embeddings and DEAM / emoMusic arousal–valence regressors.",
  clap: "LAION CLAP embeds 10 s windows and 86 mood descriptors for zero-shot similarity.",
  timeline: "The same scoring applied to overlapping windows across the track.",
  structure: "Self-similarity segmentation, section labels and transition events.",
  scoring: "Evidence fusion for the six dimensions and 32 moods.",
  report: "Grounded explanation and narrative composed from the measurements.",
  llm: "An AI model writes prose from SONORA's derived numbers (no audio is sent).",
  visuals: "Spectrogram, mel, CQT and chroma matrices for the visualisation lab.",
};

export function JobProgress({ job, onCancel, cancelling }: { job: JobSnapshot; onCancel: () => void; cancelling: boolean }) {
  const pct = Math.round(job.overall * 100);
  const current = job.stages.find((s) => s.status === "running");
  return (
    <div className="rounded-lg border border-line bg-panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[15px] font-semibold text-ink">
            {job.status === "queued"
              ? `Queued${job.queue_position ? ` — ${job.queue_position} ahead` : ""}`
              : job.status === "running"
                ? `${job.mode === "deep" ? "Deep" : "Quick"} analysis in progress`
                : job.status === "failed"
                  ? "Analysis failed"
                  : job.status === "cancelled"
                    ? "Analysis cancelled"
                    : "Analysis complete"}
          </p>
          <p className="num mt-0.5 text-[12px] text-ink-3">
            {pct}% · {job.elapsed_s != null ? `${Math.round(job.elapsed_s)} s elapsed` : "waiting for the worker"}
            {current?.detail ? ` · ${current.detail}` : ""}
          </p>
        </div>
        {(job.status === "running" || job.status === "queued") && (
          <Button variant="danger" onClick={onCancel} disabled={cancelling}>
            {cancelling ? "Cancelling…" : "Cancel analysis"}
          </Button>
        )}
      </div>
      <div className="mt-4 h-1 overflow-hidden rounded-full bg-panel-3" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-cyan transition-[width] duration-500" style={{ width: `${pct}%` }} />
      </div>
      {job.error && (
        <p role="alert" className="mt-4 rounded-md border border-[rgba(208,59,59,0.45)] px-3 py-2 text-[13px] text-[#ffb0b0]">
          {job.error}
        </p>
      )}
      <ol className="mt-5 grid gap-x-8 gap-y-1 md:grid-cols-2">
        {job.stages.map((s) => (
          <li key={s.key} className="flex items-start gap-3 py-1.5" title={STAGE_HINT[s.key]}>
            <span className="mt-0.5 shrink-0">
              {s.status === "done" ? (
                <Check size={15} className="text-good" aria-label="done" />
              ) : s.status === "running" ? (
                <Loader2 size={15} className="animate-spin text-cyan" aria-label="running" />
              ) : s.status === "skipped" ? (
                <CircleSlash size={15} className="text-ink-3" aria-label="skipped" />
              ) : s.status === "failed" ? (
                <TriangleAlert size={15} className="text-serious" aria-label="failed" />
              ) : (
                <CircleDashed size={15} className="text-ink-3/60" aria-label="pending" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className={cx("block text-[13px]", s.status === "pending" ? "text-ink-3" : "text-ink")}>{s.label}</span>
              <span className="block text-[11px] leading-snug text-ink-3">
                {s.status === "running" && s.progress > 0 ? `${Math.round(s.progress * 100)}% · ` : ""}
                {s.status === "done" && s.duration_s != null ? `${s.duration_s.toFixed(1)} s${s.detail ? ` · ${s.detail}` : ""}` : null}
                {s.status === "skipped" || s.status === "failed" ? s.detail : null}
                {s.status === "pending" || s.status === "running" ? STAGE_HINT[s.key] : null}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {job.warnings.length > 0 && (
        <ul className="mt-4 space-y-1 border-t border-line pt-3 text-[12px] text-warn">
          {job.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-[12px] text-ink-3">You can listen while SONORA works — the transport bar below is live.</p>
    </div>
  );
}
