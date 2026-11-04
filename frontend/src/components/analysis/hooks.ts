"use client";

import { useMemo } from "react";
import type { AnalysisResult, TimelineWindow } from "@/lib/types";
import { usePlayhead, useIsActive, usePlayer } from "@/lib/player";

/** Timeline window under the playhead, only while this analysis is the loaded track. */
export function useLiveWindow(result: AnalysisResult): TimelineWindow | null {
  const active = useIsActive(result.id);
  const playing = usePlayer((s) => s.playing);
  const time = usePlayer((s) => s.time);
  const t = usePlayhead(result.id);
  const windows = result.timeline?.windows;
  return useMemo(() => {
    if (!active || !windows?.length || (!playing && time === 0)) return null;
    let best = windows[0];
    let dist = Infinity;
    for (const w of windows) {
      const d = Math.abs(w.time - t);
      if (d < dist) {
        dist = d;
        best = w;
      }
    }
    return best;
  }, [active, windows, t, playing, time]);
}
