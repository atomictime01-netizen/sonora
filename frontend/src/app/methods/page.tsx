"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { DimensionKey, SystemInfo } from "@/lib/types";
import { DIM_COLOR } from "@/lib/palette";
import { Chip, Panel, Spinner } from "@/components/ui";

type Methodology = {
  dimensions: Record<DimensionKey, { label: string; description: string; nature: string; bands: string[]; components: { label: string; source: string; weight: number; reliability: number }[] }>;
  moods: { id: string; name: string; group: string; description: string; evidence: Record<string, number>; prompts: string[] }[];
  open_vocabulary: string[];
  norms: Record<string, [number, number]>;
};

const SECTIONS = [
  ["layers", "Architecture"],
  ["dimensions", "The six dimensions"],
  ["confidence", "Confidence & calibration"],
  ["moods", "Mood taxonomy"],
  ["models", "Models"],
  ["privacy", "Privacy"],
];

export default function MethodsPage() {
  const [sys, setSys] = useState<(SystemInfo & { methodology: Methodology }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .system()
      .then((s) => setSys(s as SystemInfo & { methodology: Methodology }))
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <p className="px-8 py-12 text-[13px] text-[#ff8a8a]">Could not reach the analysis server: {error}</p>;
  if (!sys)
    return (
      <div className="px-8 py-12">
        <Spinner />
      </div>
    );
  const m = sys.methodology;

  return (
    <div className="mx-auto grid max-w-[1180px] grid-cols-1 gap-10 px-5 pb-12 pt-8 md:px-8 lg:grid-cols-[180px_minmax(0,1fr)]">
      <nav aria-label="On this page" className="hidden lg:block">
        <ul className="sticky top-8 space-y-1.5 text-[13px]">
          {SECTIONS.map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="text-ink-3 hover:text-ink">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-10">
        <header>
          <h1 className="text-[26px] font-semibold tracking-[-0.01em] text-ink">Methods & models</h1>
          <p className="mt-2 max-w-[68ch] text-[14px] leading-relaxed text-ink-2">
            How SONORA turns a recording into numbers, and how much to trust each one. Everything on this page is read live from the analysis
            engine ({sys.engine}).
          </p>
        </header>

        <section id="layers" className="space-y-3">
          <h2 className="text-[17px] font-semibold text-ink">Architecture</h2>
          <ol className="max-w-[72ch] space-y-2 text-[13px] leading-relaxed text-ink-2">
            <li><b className="text-ink">1 · Signal processing.</b> FFmpeg decoding, BS.1770 loudness, STFT/mel/CQT, harmonic–percussive separation, beat tracking, key and harmony (librosa, NumPy, SciPy).</li>
            <li><b className="text-ink">2 · Learned representations.</b> Essentia EfficientNet-Discogs (1280-d) and MusiCNN (200-d) embeddings run through ONNX Runtime on the CPU; LAION CLAP for audio–text similarity.</li>
            <li><b className="text-ink">3 · Classification.</b> Trained heads for mood, danceability, voice/instrumental, acoustic/electronic, timbre, engagement, instruments and arousal/valence.</li>
            <li><b className="text-ink">4 · Temporal understanding.</b> The same scoring over overlapping windows, self-similarity segmentation and transition detection.</li>
            <li><b className="text-ink">5 · Fusion.</b> Documented weighted evidence fusion into the six dimensions and 32 moods, with agreement-based confidence.</li>
            <li><b className="text-ink">6 · Interpretation.</b> A deterministic explanation composer and, optionally, an AI model ({sys.llm.label}) writing from SONORA&apos;s derived numbers only.</li>
          </ol>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {(["quick", "deep"] as const).map((k) => (
              <div key={k} className="rounded-lg border border-line bg-panel p-4">
                <p className="text-[13px] font-semibold capitalize text-ink">{k} analysis</p>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-3">{sys.modes[k]}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="dimensions" className="space-y-4">
          <h2 className="text-[17px] font-semibold text-ink">The six dimensions</h2>
          <p className="max-w-[72ch] text-[13px] leading-relaxed text-ink-2">
            Each score is a weighted mean of components on a 0–1 scale. Trained-model components come from heads trained on labelled music;
            signal components map a measurement to 0–1 with a fixed range (listed at the end of this section). Missing components are
            dropped and reported. These are perceptual estimates, not physical properties of the music.
          </p>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {(Object.entries(m.dimensions) as [DimensionKey, Methodology["dimensions"][DimensionKey]][]).map(([key, d]) => (
              <Panel
                key={key}
                title={
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ background: DIM_COLOR[key] }} aria-hidden />
                    {d.label}
                  </span>
                }
              >
                <div className="px-4 py-3">
                  <p className="text-[12px] text-ink-2">{d.description}</p>
                  <p className="mt-1 text-[11px] text-ink-3">{d.nature}</p>
                  <table className="mt-3 w-full text-[12px]">
                    <tbody>
                      {d.components.map((c) => (
                        <tr key={c.label} className="border-t border-line">
                          <td className="py-1.5 pr-2 text-ink-2">{c.label}</td>
                          <td className="py-1.5 pr-2">
                            <Chip tone={c.source === "model" ? "violet" : c.source === "signal" ? "cyan" : "neutral"}>{c.source}</Chip>
                          </td>
                          <td className="num w-12 py-1.5 text-right text-ink">{Math.round(c.weight * 100)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-2 text-[11px] text-ink-3">Bands: {d.bands.join(" · ")}</p>
                </div>
              </Panel>
            ))}
          </div>
          <details className="rounded-lg border border-line bg-panel px-4 py-3">
            <summary className="cursor-pointer text-[13px] text-ink">Signal normalisation ranges</summary>
            <table className="mt-3 w-full max-w-xl text-[12px]">
              <tbody>
                {Object.entries(m.norms).map(([k, [lo, hi]]) => (
                  <tr key={k} className="border-t border-line">
                    <td className="py-1.5 text-ink-2">{k.replaceAll("_", " ")}</td>
                    <td className="num py-1.5 text-right text-ink">
                      {lo} → {hi}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-ink-3">Values at or below the first number map to 0, at or above the second to 1, linearly between.</p>
          </details>
        </section>

        <section id="confidence" className="max-w-[72ch] space-y-3 text-[13px] leading-relaxed text-ink-2">
          <h2 className="text-[17px] font-semibold text-ink">Confidence & calibration</h2>
          <p>SONORA keeps three different kinds of number apart:</p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li><b className="text-ink">Model similarity</b> — CLAP cosine similarity between the audio and a phrase. Only meaningful relative to other phrases and other tracks; shown as “affinity”.</li>
            <li><b className="text-ink">Evidence strength</b> — the fused 0–100 score for a mood or dimension. Shown as a percentage, but uncalibrated: 70 means “strong, consistent evidence”, not “70% probability”.</li>
            <li><b className="text-ink">Calibrated probability</b> — reported only after Platt scaling against labelled validation audio (<code className="num">scripts/calibrate_moods.py</code>). Without a calibration file — the default — SONORA shows evidence strengths only.</li>
          </ul>
          <p>
            Dimension <b className="text-ink">confidence</b> combines agreement between components (45%), the components&apos; reliability priors
            (35%) and coverage of the intended evidence (20%). The ± band is a heuristic derived from the same quantities, not a statistical
            interval. Low-confidence needles are drawn dashed.
          </p>
        </section>

        <section id="moods" className="space-y-3">
          <h2 className="text-[17px] font-semibold text-ink">Mood taxonomy</h2>
          <p className="max-w-[72ch] text-[13px] text-ink-2">
            32 moods in four families. Missing evidence shrinks a mood toward a low prior rather than being renormalised away, so a mood cannot
            look strong just because its most direct evidence is unavailable. Deep analysis also ranks {m.open_vocabulary.length} open-vocabulary
            descriptors by CLAP similarity.
          </p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {["Positive", "Negative", "Energy", "Atmospheric"].map((g) => (
              <div key={g} className="rounded-lg border border-line bg-panel p-3">
                <p className="mb-2 text-[12px] font-semibold text-ink">{g}</p>
                <ul className="space-y-2">
                  {m.moods
                    .filter((x) => x.group === g)
                    .map((x) => (
                      <li key={x.id} className="text-[12px]" title={Object.entries(x.evidence).map(([k, w]) => `${k} ${Math.round(w * 100)}%`).join(" · ")}>
                        <span className="text-ink-2">{x.name}</span>
                        <span className="block text-[11px] leading-snug text-ink-3">{x.description}</span>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section id="models" className="space-y-3">
          <h2 className="text-[17px] font-semibold text-ink">Models</h2>
          <p className="max-w-[72ch] text-[13px] text-ink-2">
            Essentia models: {sys.essentia.license}. Metrics below are the authors&apos; published figures on their own test sets.
          </p>
          <div className="overflow-x-auto rounded-lg border border-line bg-panel">
            <table className="w-full min-w-[720px] text-[12px]">
              <thead>
                <tr className="border-b border-line text-left text-[11px] text-ink-3">
                  <th className="px-4 py-2 font-normal">Model</th>
                  <th className="px-3 py-2 font-normal">Task</th>
                  <th className="px-3 py-2 font-normal">Training data</th>
                  <th className="px-4 py-2 font-normal">Published metric</th>
                </tr>
              </thead>
              <tbody>
                {sys.essentia.cards.map((c) => (
                  <tr key={c.file} className="border-b border-line align-top last:border-0">
                    <td className="num px-4 py-2 text-ink">{c.file}</td>
                    <td className="px-3 py-2 text-ink-2">{c.task}</td>
                    <td className="px-3 py-2 text-ink-3">
                      {c.dataset} {c.dataset_size ? `(${c.dataset_size})` : ""}
                    </td>
                    <td className="num px-4 py-2 text-ink-3">{c.metrics ? JSON.stringify(c.metrics).replace(/[{}"]/g, "").replaceAll(",", ", ").slice(0, 120) : "–"}</td>
                  </tr>
                ))}
                <tr className="border-b border-line align-top">
                  <td className="num px-4 py-2 text-ink">{sys.clap.model_id ?? sys.clap.id}</td>
                  <td className="px-3 py-2 text-ink-2">{sys.clap.task}</td>
                  <td className="px-3 py-2 text-ink-3">LAION audio–text pairs · {sys.clap.license}</td>
                  <td className="px-4 py-2 text-ink-3">{sys.clap.output_semantics}</td>
                </tr>
                <tr className="align-top">
                  <td className="num px-4 py-2 text-ink">{sys.llm.configured ? `${sys.llm.label} · ${sys.llm.model}` : "AI writing (not configured)"}</td>
                  <td className="px-3 py-2 text-ink-2">Written explanations and Ask SONORA</td>
                  <td className="px-3 py-2 text-ink-3">{sys.llm.recipient}</td>
                  <td className="px-4 py-2 text-ink-3">{sys.llm.data_sent}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <h3 className="pt-2 text-[14px] font-semibold text-ink">Evaluated but not used</h3>
          <ul className="max-w-[80ch] space-y-2 text-[13px] text-ink-2">
            {sys.evaluated_not_shipped.map((e) => (
              <li key={e.id}>
                <span className="num text-ink">{e.id}</span> — {e.reason}
              </li>
            ))}
          </ul>
        </section>

        <section id="privacy" className="max-w-[72ch] space-y-2">
          <h2 className="text-[17px] font-semibold text-ink">Privacy</h2>
          <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-ink-2">
            {sys.privacy.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <p className="text-[12px] text-ink-3">
            Limits: {sys.limits.max_upload_mb} MB per file, {Math.round(sys.limits.max_duration_s / 60)} minutes, {sys.limits.uploads_per_hour} uploads per hour.
          </p>
        </section>
      </div>
    </div>
  );
}
