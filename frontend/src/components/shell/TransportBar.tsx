"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Pause, Play, Repeat, RotateCcw, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import { mmss } from "@/lib/format";
import { usePlayer, usePlayhead } from "@/lib/player";
import { IconButton, cx } from "@/components/ui";

const RATES = [0.5, 0.75, 1, 1.25, 1.5];

function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable || el.tagName === "SELECT");
}

export function TransportBar() {
  const track = usePlayer((s) => s.track);
  const playing = usePlayer((s) => s.playing);
  const duration = usePlayer((s) => s.duration);
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const rate = usePlayer((s) => s.rate);
  const loop = usePlayer((s) => s.loop);
  const loopEnabled = usePlayer((s) => s.loopEnabled);
  const error = usePlayer((s) => s.error);
  const { toggle, seek, nudge, setVolume, toggleMute, setRate, setLoopEnabled } = usePlayer.getState();
  const t = usePlayhead();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const s = usePlayer.getState();
      if (!s.track) return;
      if (e.code === "Space") {
        e.preventDefault();
        s.toggle();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        s.nudge(e.shiftKey ? -1 : -5);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        s.nudge(e.shiftKey ? 1 : 5);
      } else if (e.key.toLowerCase() === "l") {
        s.setLoopEnabled(!s.loopEnabled);
      } else if (e.key === "Home") {
        s.seek(0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const d = duration || track?.duration || 0;
  const pct = d ? (t / d) * 100 : 0;

  return (
    <footer
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-[rgba(11,10,16,0.94)] backdrop-blur-sm"
      style={{ height: "var(--transport-h)" }}
      aria-label="Playback"
    >
      <div className="mx-auto flex h-full items-center gap-3 px-4 md:gap-6 md:pl-[calc(var(--rail-w)+16px)]">
        <div className="hidden w-56 min-w-0 shrink-0 sm:block">
          {track ? (
            <Link href={`/analysis/${track.id}`} className="block min-w-0 hover:text-ink">
              <span className="block truncate text-[13px] font-medium text-ink">{track.title}</span>
              <span className="block truncate text-[12px] text-ink-3">{error ?? track.artist ?? "Now loaded"}</span>
            </Link>
          ) : (
            <span className="text-[12px] text-ink-3">No track loaded — open an analysis to listen.</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <IconButton label="Back 5 seconds (←)" onClick={() => nudge(-5)} disabled={!track} className="hidden sm:inline-flex">
            <SkipBack size={16} />
          </IconButton>
          <button
            aria-label={playing ? "Pause (Space)" : "Play (Space)"}
            title={playing ? "Pause (Space)" : "Play (Space)"}
            onClick={toggle}
            disabled={!track}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-ink text-bg transition-transform hover:scale-[1.04] active:scale-95 disabled:opacity-30"
          >
            {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="translate-x-[1px]" />}
          </button>
          <IconButton label="Forward 5 seconds (→)" onClick={() => nudge(5)} disabled={!track} className="hidden sm:inline-flex">
            <SkipForward size={16} />
          </IconButton>
          <IconButton label="Replay from start" onClick={() => seek(0, true)} disabled={!track} className="hidden sm:inline-flex">
            <RotateCcw size={15} />
          </IconButton>
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="num w-10 shrink-0 text-right text-[12px] text-ink-2 sm:w-12">{mmss(t)}</span>
          <div
            role="slider"
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.round(d)}
            aria-valuenow={Math.round(t)}
            aria-valuetext={mmss(t)}
            tabIndex={track ? 0 : -1}
            className="group relative h-6 flex-1 cursor-pointer"
            onPointerDown={(e) => {
              if (!d) return;
              const el = e.currentTarget;
              const rect = el.getBoundingClientRect();
              const go = (x: number) => seek(((x - rect.left) / rect.width) * d);
              go(e.clientX);
              const move = (ev: PointerEvent) => go(ev.clientX);
              const up = () => {
                window.removeEventListener("pointermove", move);
                window.removeEventListener("pointerup", up);
              };
              window.addEventListener("pointermove", move);
              window.addEventListener("pointerup", up);
            }}
          >
            <div className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-panel-3" />
            {loop && d > 0 && (
              <div
                className={cx("absolute top-1/2 h-[7px] -translate-y-1/2 rounded-sm", loopEnabled ? "bg-[rgba(139,108,255,0.45)]" : "bg-[rgba(139,108,255,0.18)]")}
                style={{ left: `${(loop.start / d) * 100}%`, width: `${((loop.end - loop.start) / d) * 100}%` }}
              />
            )}
            <div className="absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-ink-2" style={{ width: `${pct}%` }} />
            <div
              className="absolute top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-cyan shadow-[0_0_8px_rgba(63,216,240,0.8)]"
              style={{ left: `calc(${pct}% - 1px)` }}
            />
          </div>
          <span className="num w-10 shrink-0 text-[12px] text-ink-3 sm:w-12">{mmss(d)}</span>
        </div>

        <div className="hidden shrink-0 items-center gap-1 lg:flex">
          <IconButton
            label={loop ? (loopEnabled ? "Loop on (L)" : "Loop selection (L)") : "Select a range on the waveform to loop"}
            active={loopEnabled}
            disabled={!loop}
            onClick={() => setLoopEnabled(!loopEnabled)}
          >
            <Repeat size={15} />
          </IconButton>
          <label className="sr-only" htmlFor="rate">
            Playback speed
          </label>
          <select
            id="rate"
            value={rate}
            onChange={(e) => setRate(Number(e.target.value))}
            className="num h-8 rounded-md border border-line-2 bg-panel px-1.5 text-[12px] text-ink-2 hover:border-line-3"
            title="Playback speed (pitch preserved)"
          >
            {RATES.map((r) => (
              <option key={r} value={r}>
                {r}×
              </option>
            ))}
          </select>
          <IconButton label={muted ? "Unmute" : "Mute"} onClick={toggleMute}>
            {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </IconButton>
          <input
            aria-label="Volume"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={muted ? 0 : volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            className="w-24"
          />
        </div>
      </div>
    </footer>
  );
}
