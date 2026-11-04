"use client";

import { useEffect, useRef, useState } from "react";
import { create } from "zustand";

/*
  One <audio> element for the whole app, so playback continues across routes. The Web Audio
  graph (MediaElementSource -> AnalyserNode -> destination) is created lazily on the first
  user gesture, because browsers only start an AudioContext after interaction.
*/

let audioEl: HTMLAudioElement | null = null;
let ctx: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let source: MediaElementAudioSourceNode | null = null;

export function getAudio(): HTMLAudioElement {
  if (typeof window === "undefined") throw new Error("audio is client-only");
  if (!audioEl) {
    audioEl = new Audio();
    audioEl.preload = "metadata";
    audioEl.crossOrigin = "anonymous";
    bindAudioEvents(audioEl);
  }
  return audioEl;
}

export function getAnalyser(): AnalyserNode | null {
  if (typeof window === "undefined") return null;
  const audio = getAudio();
  if (!ctx) {
    try {
      ctx = new AudioContext();
      source = ctx.createMediaElementSource(audio);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 8192;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      analyser.connect(ctx.destination);
    } catch {
      return null;
    }
  }
  if (ctx.state === "suspended") void ctx.resume();
  return analyser;
}

export function audioSampleRate(): number {
  return ctx?.sampleRate ?? 48000;
}

export interface LoadedTrack {
  id: string;
  title: string;
  artist?: string | null;
  src: string;
  duration: number;
}

export function absoluteSrc(src: string): string {
  return new URL(src, window.location.href).href;
}

function isTrackSrc(audio: HTMLAudioElement, t: LoadedTrack): boolean {
  return audio.src === absoluteSrc(t.src);
}

interface PlayerState {
  track: LoadedTrack | null;
  playing: boolean;
  time: number;
  duration: number;
  volume: number;
  muted: boolean;
  rate: number;
  loop: { start: number; end: number } | null;
  loopEnabled: boolean;
  error: string | null;
  load: (t: LoadedTrack, autoplay?: boolean) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seek: (t: number, play?: boolean) => void;
  nudge: (dt: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  setRate: (r: number) => void;
  setLoop: (l: { start: number; end: number } | null) => void;
  setLoopEnabled: (on: boolean) => void;
}

export const usePlayer = create<PlayerState>((set, get) => ({
  track: null,
  playing: false,
  time: 0,
  duration: 0,
  volume: 0.9,
  muted: false,
  rate: 1,
  loop: null,
  loopEnabled: false,
  error: null,
  load: (t, autoplay = false) => {
    const audio = getAudio();
    const current = get().track;
    if (current?.id !== t.id || !isTrackSrc(audio, t)) {
      // Switching source on a playing element does not reliably fire "pause", so reset state here.
      audio.pause();
      audio.src = t.src;
      audio.load();
      set({ track: t, playing: false, time: 0, duration: t.duration, loop: null, loopEnabled: false, error: null });
    }
    if (autoplay) get().play();
  },
  play: () => {
    const audio = getAudio();
    const { track } = get();
    if (!track) return;
    // The store is the only authority on what plays: repair the source if anything else changed it.
    if (!isTrackSrc(audio, track)) {
      audio.src = track.src;
      audio.load();
    }
    getAnalyser();
    audio.play().catch((e: Error) => set({ error: e.message }));
  },
  pause: () => getAudio().pause(),
  toggle: () => (get().playing ? get().pause() : get().play()),
  seek: (t, play) => {
    const audio = getAudio();
    const d = get().duration || audio.duration || 0;
    audio.currentTime = Math.max(0, Math.min(d || t, t));
    set({ time: audio.currentTime });
    if (play) get().play();
  },
  nudge: (dt) => get().seek(getAudio().currentTime + dt),
  setVolume: (v) => {
    getAudio().volume = v;
    set({ volume: v, muted: false });
    getAudio().muted = false;
  },
  toggleMute: () => {
    const m = !get().muted;
    getAudio().muted = m;
    set({ muted: m });
  },
  setRate: (r) => {
    const audio = getAudio();
    audio.playbackRate = r;
    audio.preservesPitch = true;
    set({ rate: r });
  },
  setLoop: (l) => set({ loop: l, loopEnabled: !!l }),
  setLoopEnabled: (on) => set({ loopEnabled: on && !!get().loop }),
}));

function bindAudioEvents(audio: HTMLAudioElement) {
  audio.volume = 0.9;
  audio.addEventListener("play", () => usePlayer.setState({ playing: true }));
  audio.addEventListener("pause", () => usePlayer.setState({ playing: false }));
  audio.addEventListener("ended", () => usePlayer.setState({ playing: false }));
  audio.addEventListener("loadedmetadata", () => {
    if (Number.isFinite(audio.duration)) usePlayer.setState({ duration: audio.duration });
  });
  audio.addEventListener("error", () => usePlayer.setState({ error: "The audio could not be played." }));
  audio.addEventListener("timeupdate", () => {
    const { loop, loopEnabled } = usePlayer.getState();
    if (loopEnabled && loop && audio.currentTime >= loop.end) audio.currentTime = loop.start;
    usePlayer.setState({ time: audio.currentTime });
  });
}

/** Smooth playhead time (rAF while playing, event-driven otherwise). */
export function usePlayhead(trackId?: string): number {
  const [t, setT] = useState(0);
  const playing = usePlayer((s) => s.playing);
  const storeTime = usePlayer((s) => s.time);
  const activeId = usePlayer((s) => s.track?.id);
  const inactive = !!trackId && activeId !== trackId;
  const raf = useRef<number | null>(null);
  useEffect(() => {
    if (inactive || !playing) return;
    const tick = () => {
      const audio = getAudio();
      const { loop, loopEnabled } = usePlayer.getState();
      if (loopEnabled && loop && audio.currentTime >= loop.end) audio.currentTime = loop.start;
      setT(audio.currentTime);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [playing, inactive]);
  if (inactive) return 0;
  // While paused the store's time is exact; while playing, the per-frame reading is smoother.
  return playing ? t : storeTime;
}

/** Is this track the one loaded in the global player? */
export function useIsActive(id: string | undefined) {
  return usePlayer((s) => !!id && s.track?.id === id);
}
