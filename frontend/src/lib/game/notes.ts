import type { VisualMeta } from "../types";

/*
  Musical events for charting, read from SONORA's spectrogram data (≈ 21.5 frames/s):

    onsets      from mel spectral flux (positive change summed over bands), peak-picked against a
                running median. Each onset carries its strength, how broadband / high-frequency it
                is (a sharp percussive transient vs. a soft melodic entry) and its low/high balance.
    sustains    from the CQT (one bin per semitone): a pitch that stays near the top of the
                spectrum for ≥ 0.3 s is a sustained note with a start, an end and a pitch.
                Without a CQT, chroma is used the same way (pitch class only).
*/

export interface Visual {
  data: Uint8Array;
  meta: VisualMeta;
}

export interface Onset {
  t: number;
  strength: number; // 0–1, relative to the song
  sharp: number; // 0–1: broadband, high-frequency transient (percussive)
  low: number; // 0–1: share of the change in the low bands (kick/bass)
}

export interface Sustain {
  start: number;
  end: number;
  pc: number; // pitch class 0–11
  pitch: number; // semitone index (CQT bin) or pitch class without CQT
  strength: number;
}

export interface NoteEvents {
  onsets: Onset[];
  sustains: Sustain[];
  /** Onsets per second around t (busy-ness), 0–1 relative to the song's busiest second. */
  densityAt: (t: number) => number;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1] ?? 0;
};

export function extractEvents(mel: Visual | null, cqt: Visual | null, chroma: Visual | null, duration: number): NoteEvents {
  const onsets: Onset[] = [];
  if (mel) {
    const { fps } = mel.meta;
    const B = mel.meta.bins;
    const F = Math.min(mel.meta.frames, Math.floor(mel.data.length / B));
    const flux = new Float32Array(F);
    const hi = new Float32Array(F);
    const lo = new Float32Array(F);
    const broad = new Float32Array(F);
    for (let f = 1; f < F; f++) {
      let s = 0;
      let h = 0;
      let l = 0;
      let n = 0;
      for (let b = 0; b < B; b++) {
        const d = mel.data[f * B + b] - mel.data[(f - 1) * B + b];
        if (d > 0) {
          s += d;
          if (b >= B * 0.6) h += d;
          if (b < B * 0.18) l += d;
          if (d > 6) n++;
        }
      }
      flux[f] = s;
      hi[f] = h;
      lo[f] = l;
      broad[f] = n / B;
    }
    const W = Math.round(fps * 1.5);
    const arr = Array.from(flux);
    const maxFlux = Math.max(1, ...arr);
    for (let f = 2; f < F - 2; f++) {
      if (!(flux[f] >= flux[f - 1] && flux[f] >= flux[f + 1] && flux[f] >= flux[f - 2] && flux[f] >= flux[f + 2])) continue;
      const local = median(arr.slice(Math.max(0, f - W), Math.min(F, f + W)));
      if (flux[f] < local * 1.35 + maxFlux * 0.04) continue;
      const t = (f - 0.5) / fps;
      if (onsets.length && t - onsets[onsets.length - 1].t < 0.07) continue;
      onsets.push({
        t,
        strength: Math.min(1, flux[f] / (maxFlux * 0.6)),
        sharp: 0.5 * (hi[f] / (flux[f] || 1)) + 0.5 * broad[f], // ranked below
        low: lo[f] / (flux[f] || 1),
      });
    }
  }

  // Sharpness is relative to the song: rank each onset's high-band share + broadband-ness.
  const order = onsets.map((o, i) => [o.sharp, i] as const).sort((a, b) => a[0] - b[0]);
  order.forEach(([, i], r) => (onsets[i].sharp = order.length > 1 ? r / (order.length - 1) : 0.5));

  // Sustained pitches: CQT bins that stay near the frame's loudest pitch.
  const sustains: Sustain[] = [];
  const src = cqt ?? chroma;
  if (src) {
    const { fps } = src.meta;
    const B = src.meta.bins;
    const F = Math.min(src.meta.frames, Math.floor(src.data.length / B));
    const isCqt = !!cqt;
    // Melodic range for the CQT (C2–B6); all bins for chroma.
    const b0 = isCqt ? 12 : 0;
    const b1 = isCqt ? Math.min(B, 72) : B;
    const near = isCqt ? 22 : 40; // within ≈ 7 dB of the frame max (u8 scale) / 85 % for chroma
    const minLen = Math.round(0.3 * fps);
    const runStart = new Int32Array(B).fill(-1);
    const runSum = new Float32Array(B);
    const close = (b: number, f: number) => {
      const s = runStart[b];
      if (s >= 0 && f - s >= minLen) {
        sustains.push({
          start: s / fps,
          end: f / fps,
          pc: isCqt ? b % 12 : b,
          pitch: b,
          strength: runSum[b] / (f - s) / 255,
        });
      }
      runStart[b] = -1;
      runSum[b] = 0;
    };
    for (let f = 0; f < F; f++) {
      let mx = 0;
      for (let b = b0; b < b1; b++) mx = Math.max(mx, src.data[f * B + b]);
      for (let b = b0; b < b1; b++) {
        const v = src.data[f * B + b];
        const peak = !isCqt || ((b === b0 || v >= src.data[f * B + b - 1]) && (b === b1 - 1 || v >= src.data[f * B + b + 1]));
        const on = mx > (isCqt ? 90 : 120) && v >= mx - near && peak;
        if (on) {
          if (runStart[b] < 0) runStart[b] = f;
          runSum[b] += v;
        } else if (runStart[b] >= 0) {
          // Allow a one-frame dropout before ending the note.
          const prevOn = f + 1 < F && src.data[(f + 1) * B + b] >= mx - near;
          if (!prevOn) close(b, f);
        }
      }
    }
    for (let b = 0; b < B; b++) close(b, F);
    sustains.sort((a, b) => a.start - b.start);
  }

  // Busy-ness: onsets per second in a 2 s window.
  const bins = Math.ceil(duration) + 1;
  const perSec = new Float32Array(bins);
  for (const o of onsets) perSec[Math.min(bins - 1, Math.floor(o.t))]++;
  const smooth = Array.from(perSec, (_, i) => (perSec[Math.max(0, i - 1)] + perSec[i] + perSec[Math.min(bins - 1, i + 1)]) / 3);
  const mxD = Math.max(1, ...smooth);
  return {
    onsets,
    sustains,
    densityAt: (t) => smooth[Math.max(0, Math.min(bins - 1, Math.floor(t)))] / mxD,
  };
}
