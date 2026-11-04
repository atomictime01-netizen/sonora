"use client";

import { useEffect, useRef, useState } from "react";
import { Minus, Plus, ScanLine } from "lucide-react";
import type WaveSurfer from "wavesurfer.js";
import type { Section, TrackEvent } from "@/lib/types";
import { absoluteSrc, getAudio, usePlayer } from "@/lib/player";
import { mmss } from "@/lib/format";
import { IconButton } from "@/components/ui";

const CLUSTER_TINT = ["rgba(139,108,255,0.10)", "rgba(63,216,240,0.08)", "rgba(255,79,168,0.08)", "rgba(236,235,243,0.06)"];

/**
 * The recording itself. WaveSurfer draws from its own silent <audio> element and only mirrors
 * the app's single player: clicks and drags seek the player, and the player's time moves the
 * cursor. WaveSurfer never touches the player's source, so a waveform that is still loading (or
 * one left behind by a previous page) cannot swap the track that plays. Drag across the
 * waveform to select a range; it becomes the loop region.
 */
export function Waveform({
  src,
  sections = [],
  events = [],
  height = 96,
  showControls = true,
}: {
  src: string;
  sections?: Section[];
  events?: TrackEvent[];
  height?: number;
  showControls?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const ws = useRef<WaveSurfer | null>(null);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const loop = usePlayer((s) => s.loop);

  useEffect(() => {
    let destroyed = false;
    let instance: WaveSurfer | null = null;
    let raf = 0;
    const shadow = document.createElement("audio");
    shadow.muted = true;
    shadow.preload = "auto";
    const url = absoluteSrc(src);
    const isActive = () => {
      const track = usePlayer.getState().track;
      return !!track && absoluteSrc(track.src) === url;
    };
    (async () => {
      const [{ default: WS }, { default: Regions }, { default: Timeline }] = await Promise.all([
        import("wavesurfer.js"),
        import("wavesurfer.js/plugins/regions"),
        import("wavesurfer.js/plugins/timeline"),
      ]);
      if (destroyed || !container.current) return;
      const regions = Regions.create();
      instance = WS.create({
        container: container.current,
        media: shadow,
        interact: true,
        height,
        waveColor: "rgba(182,180,198,0.55)",
        progressColor: "rgba(63,216,240,0.9)",
        cursorColor: "#3fd8f0",
        cursorWidth: 2,
        barWidth: 2,
        barGap: 1,
        barRadius: 2,
        normalize: true,
        dragToSeek: true,
        autoScroll: true,
        autoCenter: true,
        hideScrollbar: false,
        plugins: [
          regions,
          Timeline.create({
            container: timeline.current ?? undefined,
            height: 18,
            style: { color: "#8d8ba0", fontSize: "10px", fontFamily: "var(--font-geist-mono)" },
            secondaryLabelOpacity: 0.45,
          }),
        ],
      });
      ws.current = instance;
      instance.on("interaction", (t) => {
        if (isActive()) usePlayer.getState().seek(t);
      });
      instance.on("ready", () => {
        if (destroyed) return;
        setReady(true);
        // Mirror the shared player's position onto the waveform cursor.
        let last = -1;
        const follow = () => {
          if (destroyed || !instance) return;
          if (isActive()) {
            const t = getAudio().currentTime;
            if (Math.abs(t - last) > 0.01) {
              last = t;
              instance.setTime(t);
              // The silent element never "plays", so keep a zoomed view centred on the cursor here.
              const pxPerSec = instance.options.minPxPerSec ?? 0;
              if (pxPerSec > 0 && usePlayer.getState().playing && container.current) {
                instance.setScroll(Math.max(0, t * pxPerSec - container.current.clientWidth / 2));
              }
            }
          } else if (last !== 0) {
            last = 0;
            instance.setTime(0);
          }
          raf = requestAnimationFrame(follow);
        };
        raf = requestAnimationFrame(follow);
        sections.forEach((s, i) => {
          const el = document.createElement("span");
          el.textContent = s.name;
          el.style.cssText =
            "font: 500 10px var(--font-geist-sans); color: #b6b4c6; padding: 2px 5px; white-space: nowrap; pointer-events: none;";
          regions.addRegion({
            id: `sec-${i}`,
            start: s.start,
            end: s.end,
            color: CLUSTER_TINT[(s.cluster.charCodeAt(0) - 65) % CLUSTER_TINT.length],
            drag: false,
            resize: false,
            content: el,
          });
        });
        events
          .filter((e) =>
            ["energy_surge", "dynamic_drop", "rhythmic_entrance", "vocal_entrance", "key_change", "emotional_peak"].includes(e.type),
          )
          .forEach((e, i) => {
            const marker = document.createElement("span");
            marker.title = `${mmss(e.time)} · ${e.label}`;
            marker.style.cssText = "display:block;width:6px;height:6px;border-radius:50%;background:#ff4fa8;margin:2px 0 0 -3px;";
            regions.addRegion({ id: `ev-${i}`, start: e.time, color: "rgba(255,79,168,0.7)", drag: false, content: marker });
          });
        regions.enableDragSelection({ color: "rgba(139,108,255,0.28)" });
      });
      regions.on("region-created", (r) => {
        if (!r.id.startsWith("sec-") && !r.id.startsWith("ev-") && r.end > r.start) {
          regions.getRegions().forEach((o) => {
            if (o !== r && !o.id.startsWith("sec-") && !o.id.startsWith("ev-")) o.remove();
          });
          usePlayer.getState().setLoop({ start: r.start, end: r.end });
        }
      });
      regions.on("region-updated", (r) => {
        if (!r.id.startsWith("sec-") && !r.id.startsWith("ev-")) usePlayer.getState().setLoop({ start: r.start, end: r.end });
      });
      regions.on("region-clicked", (r, e) => {
        e.stopPropagation();
        if (isActive()) usePlayer.getState().seek(r.start);
      });
      try {
        await instance.load(url);
      } catch {
        /* decoding errors surface through the media element */
      }
    })();
    return () => {
      destroyed = true;
      cancelAnimationFrame(raf);
      instance?.destroy();
      shadow.removeAttribute("src");
      shadow.load();
      ws.current = null;
      setReady(false);
    };
    // sections/events are stable for a given analysis result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, height]);

  useEffect(() => {
    if (ws.current && ready) ws.current.zoom(zoom);
  }, [zoom, ready]);

  return (
    <div className="relative">
      <div
        className="relative overflow-hidden rounded-md bg-sunken"
        onMouseMove={(e) => {
          const d = ws.current?.getDuration();
          const rect = e.currentTarget.getBoundingClientRect();
          if (!d || zoom > 0) return setHover(null);
          const x = e.clientX - rect.left;
          setHover({ x, t: (x / rect.width) * d });
        }}
        onMouseLeave={() => setHover(null)}
      >
        <div ref={container} aria-label="Waveform — click to seek, drag to select a loop range" />
        {!ready && (
          <div className="absolute inset-0 flex items-center justify-center text-[12px] text-ink-3" style={{ height }}>
            Decoding waveform…
          </div>
        )}
        {hover && (
          <span
            className="num pointer-events-none absolute top-1 z-10 -translate-x-1/2 rounded bg-panel-3 px-1.5 py-0.5 text-[10px] text-ink"
            style={{ left: hover.x }}
          >
            {mmss(hover.t, true)}
          </span>
        )}
      </div>
      <div ref={timeline} />
      {showControls && (
        <div className="mt-1 flex items-center gap-1">
          <IconButton label="Zoom out" onClick={() => setZoom((z) => (z <= 20 ? 0 : Math.round(z / 1.6)))} disabled={zoom === 0}>
            <Minus size={14} />
          </IconButton>
          <IconButton label="Zoom in" onClick={() => setZoom((z) => Math.min(800, z === 0 ? 20 : Math.round(z * 1.6)))}>
            <Plus size={14} />
          </IconButton>
          <span className="num text-[11px] text-ink-3">{zoom === 0 ? "fit" : `${zoom} px/s`}</span>
          <span className="mx-2 h-4 w-px bg-line-2" aria-hidden />
          <ScanLine size={13} className="text-ink-3" aria-hidden />
          <span className="text-[11px] text-ink-3">
            {loop ? `Loop ${mmss(loop.start, true)}–${mmss(loop.end, true)}` : "Drag across the waveform to select a loop range"}
          </span>
          {loop && (
            <button
              className="ml-1 text-[11px] text-ink-3 underline hover:text-ink"
              onClick={() => {
                usePlayer.getState().setLoop(null);
                const regions = ws.current?.getActivePlugins().find((p) => "getRegions" in p) as
                  { getRegions: () => { id: string; remove: () => void }[] } | undefined;
                regions?.getRegions().forEach((r) => !r.id.startsWith("sec-") && !r.id.startsWith("ev-") && r.remove());
              }}
            >
              clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}
