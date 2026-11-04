"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { api } from "@/lib/api";
import type { AnalysisResult } from "@/lib/types";
import { COLORMAP_NAMES, lutCss, type ColormapName } from "@/lib/colormaps";
import { MatrixView, type FreqScale, type TimeView } from "@/components/viz/MatrixView";
import { Oscilloscope, SpectrumAnalyzer } from "@/components/viz/LiveScopes";
import type { LandscapeMode } from "@/components/viz/Landscape3D";
import { Button, EmptyState, IconButton, Panel, Segmented, Spinner, Toggle } from "@/components/ui";

const Landscape3D = dynamic(() => import("@/components/viz/Landscape3D").then((m) => m.Landscape3D), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-[12px] text-ink-3">Building the landscape…</div>,
});

type Rep = "stft-log" | "stft-linear" | "mel" | "cqt";
const RANGES: Record<string, [number, number]> = {
  full: [30, 11025],
  bass: [30, 300],
  mids: [250, 4000],
  highs: [3000, 11025],
};

function useVisual(id: string, kind: string, available: boolean) {
  const key = `${id}/${kind}`;
  const [state, setState] = useState<{ key: string; data: Uint8Array | null; error: string | null }>({ key: "", data: null, error: null });
  useEffect(() => {
    if (!available) return;
    let alive = true;
    api
      .visual(id, kind)
      .then((d) => alive && setState({ key, data: d, error: null }))
      .catch((e: Error) => alive && setState({ key, data: null, error: e.message }));
    return () => {
      alive = false;
    };
  }, [id, kind, available, key]);
  // Data for a previous representation is never shown while the new one loads.
  return state.key === key ? { data: state.data, error: state.error } : { data: null, error: null };
}

function ColormapPicker({ value, onChange }: { value: ColormapName; onChange: (v: ColormapName) => void }) {
  return (
    <label className="flex items-center gap-2 text-[12px] text-ink-3">
      Colour
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as ColormapName)}
        className="h-7 rounded-md border border-line-2 bg-panel px-1.5 text-[12px] text-ink-2"
        aria-label="Colour map"
      >
        {COLORMAP_NAMES.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      <span className="h-2.5 w-16 rounded-sm" style={{ background: lutCss(value) }} aria-hidden />
    </label>
  );
}

export function LabView({ result }: { result: AnalysisResult }) {
  const d = result.track.duration;
  const vis = result.visuals;
  const [rep, setRep] = useState<Rep>("stft-log");
  const [range, setRange] = useState<keyof typeof RANGES>("full");
  const [colormap, setColormap] = useState<ColormapName>("sonora");
  const [view, setView] = useState<TimeView>({ t0: 0, t1: d });
  const [follow, setFollow] = useState(true);
  const [mode3d, setMode3d] = useState<LandscapeMode>("surface");
  const [height3d, setHeight3d] = useState(2.6);
  const exportSpec = useRef<(() => void) | null>(null);
  const exportChroma = useRef<(() => void) | null>(null);
  const kind = rep.startsWith("stft") ? "stft" : rep;
  const spec = useVisual(result.id, kind, !!vis[kind as keyof typeof vis]);
  const chroma = useVisual(result.id, "chroma", !!vis.chroma);
  const mel = useVisual(result.id, "mel", !!vis.mel);
  const onView = useCallback((v: TimeView) => setView(v), []);
  const span = view.t1 - view.t0;
  const zoom = (f: number) => {
    const c = (view.t0 + view.t1) / 2;
    const s = Math.min(d, Math.max(1, span * f));
    const t0 = Math.max(0, Math.min(d - s, c - s / 2));
    setView({ t0, t1: t0 + s });
  };
  const [fmin, fmax] = RANGES[range];
  const title = (result.track.title || "sonora").replace(/[^\w-]+/g, "_");
  const meta = vis[kind as keyof typeof vis];

  return (
    <div className="space-y-5">
      <Panel
        title="Spectrogram"
        actions={
          <Button size="sm" variant="ghost" onClick={() => exportSpec.current?.()} disabled={!spec.data}>
            <Download size={13} /> PNG
          </Button>
        }
      >
        <div className="space-y-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              size="sm"
              label="Representation"
              value={rep}
              onChange={setRep}
              options={[
                { id: "stft-log", label: "STFT · log", title: "Short-time Fourier transform, logarithmic frequency axis" },
                { id: "stft-linear", label: "STFT · linear" },
                { id: "mel", label: "Mel", title: "128-band mel spectrogram" },
                { id: "cqt", label: "CQT", title: "Constant-Q transform, one row per semitone (Deep analysis)" },
              ]}
            />
            <Segmented
              size="sm"
              label="Frequency range"
              value={range}
              onChange={setRange}
              options={[
                { id: "full", label: "Full" },
                { id: "bass", label: "< 300 Hz" },
                { id: "mids", label: "Mids" },
                { id: "highs", label: "> 3 kHz" },
              ]}
            />
            <ColormapPicker value={colormap} onChange={setColormap} />
            <div className="ml-auto flex items-center gap-1">
              <IconButton label="Zoom in (or Ctrl + wheel)" onClick={() => zoom(0.5)}>
                <ZoomIn size={15} />
              </IconButton>
              <IconButton label="Zoom out" onClick={() => zoom(2)} disabled={span >= d - 0.01}>
                <ZoomOut size={15} />
              </IconButton>
              <IconButton label="Show whole track (double-click)" onClick={() => setView({ t0: 0, t1: d })}>
                <Maximize2 size={14} />
              </IconButton>
              <span className="ml-2">
                <Toggle checked={follow} onChange={setFollow} label="Follow playhead" />
              </span>
            </div>
          </div>
          {!meta ? (
            <EmptyState title="Not computed in this analysis mode">The constant-Q transform is produced by Deep analysis.</EmptyState>
          ) : spec.error ? (
            <EmptyState title="Could not load the spectrogram">{spec.error}</EmptyState>
          ) : !spec.data ? (
            <div className="flex h-[340px] items-center justify-center"><Spinner /></div>
          ) : (
            <MatrixView
              trackId={result.id}
              data={spec.data}
              meta={meta}
              kind={kind as "stft" | "mel" | "cqt"}
              duration={d}
              view={view}
              onView={onView}
              colormap={colormap}
              fmin={kind === "cqt" ? Math.max(33, fmin) : fmin}
              fmax={kind === "cqt" ? Math.min(4186, fmax) : fmax}
              scale={rep === "stft-linear" ? ("linear" as FreqScale) : "log"}
              follow={follow}
              exportName={title}
              exportRef={exportSpec}
            />
          )}
          <p className="text-[11px] text-ink-3">
            X = time, Y = frequency, colour = intensity ({meta ? `${Math.round(meta.max - meta.min)} dB range` : "dB"}). Drag to pan, Ctrl + wheel to zoom, click to seek.
            Computed from the decoded audio ({kind === "stft" ? "2048-point STFT, 22.05 kHz" : kind === "mel" ? "128 mel bands" : "84 semitones, C1–B7"}).
          </p>
        </div>
      </Panel>

      <Panel
        title="Chromagram"
        actions={
          <Button size="sm" variant="ghost" onClick={() => exportChroma.current?.()} disabled={!chroma.data}>
            <Download size={13} /> PNG
          </Button>
        }
      >
        <div className="px-4 py-3">
          {chroma.data && vis.chroma ? (
            <MatrixView
              trackId={result.id}
              data={chroma.data}
              meta={vis.chroma}
              kind="chroma"
              duration={d}
              view={view}
              onView={onView}
              colormap={colormap}
              fmin={0}
              fmax={12}
              height={170}
              follow={follow}
              exportName={title}
              exportRef={exportChroma}
            />
          ) : (
            <div className="flex h-[170px] items-center justify-center"><Spinner /></div>
          )}
          <p className="mt-1 text-[11px] text-ink-3">
            Energy in each of the 12 pitch classes over time (time view linked to the spectrogram). Dominant classes:{" "}
            {result.fingerprint.dominant_pitch_classes?.join(", ")} · estimated key {result.fingerprint.key}.
          </p>
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-5 2xl:grid-cols-2">
        <Panel title="Live frequency spectrum">
          <div className="px-4 py-3">
            <SpectrumAnalyzer trackId={result.id} />
          </div>
        </Panel>
        <Panel title="Oscilloscope">
          <div className="px-4 py-3">
            <Oscilloscope trackId={result.id} />
          </div>
        </Panel>
      </div>

      <Panel
        title="3D audio landscape"
        actions={
          <div className="flex items-center gap-3">
            <Segmented
              size="sm"
              label="Landscape mode"
              value={mode3d}
              onChange={setMode3d}
              options={[
                { id: "surface", label: "Surface" },
                { id: "wireframe", label: "Wireframe" },
                { id: "points", label: "Points" },
              ]}
            />
            <label className="hidden items-center gap-2 text-[12px] text-ink-3 md:flex">
              Height
              <input type="range" min={0.8} max={5} step={0.1} value={height3d} onChange={(e) => setHeight3d(Number(e.target.value))} aria-label="Height scale" />
            </label>
          </div>
        }
      >
        <div className="h-[440px] overflow-hidden rounded-b-lg">
          {mel.data && vis.mel ? (
            <Landscape3D
              trackId={result.id}
              data={mel.data}
              meta={vis.mel}
              duration={d}
              sections={result.sections}
              mode={mode3d}
              heightScale={height3d}
              colormap={colormap}
            />
          ) : (
            <div className="flex h-full items-center justify-center"><Spinner /></div>
          )}
        </div>
        <p className="border-t border-line px-4 py-2 text-[11px] text-ink-3">
          X = time, depth = mel frequency (low at the front), height = intensity from the 128-band mel spectrogram. Drag to rotate, scroll to
          zoom, right-drag to pan. The cyan plane follows playback; the violet bar marks the current section.
        </p>
      </Panel>
    </div>
  );
}
