import { audioSampleRate } from "../player";

/*
  Live frequency bands from the player's Web Audio analyser, for effects that react to the
  sound itself: bass (30–150 Hz), mids (300 Hz–2 kHz), highs (4–12 kHz), plus a kick detector
  (fast bass rising above slow bass). Values are 0–1 and smoothed.
*/
export class Bands {
  bass = 0;
  mid = 0;
  high = 0;
  kick = 0;
  private bassSlow = 0;
  private freq: Uint8Array<ArrayBuffer> | null = null;
  private ranges: [number, number][] | null = null;

  update(an: AnalyserNode | null) {
    if (!an) {
      this.bass *= 0.9;
      this.mid *= 0.9;
      this.high *= 0.9;
      this.kick *= 0.85;
      return;
    }
    if (!this.freq || this.freq.length !== an.frequencyBinCount) {
      this.freq = new Uint8Array(an.frequencyBinCount);
      const bins = an.frequencyBinCount;
      const nyq = audioSampleRate() / 2;
      const b = (f: number) => Math.max(1, Math.min(bins - 1, Math.round((f / nyq) * bins)));
      this.ranges = [
        [b(30), b(150)],
        [b(300), b(2000)],
        [b(4000), b(12000)],
      ];
    }
    an.getByteFrequencyData(this.freq);
    const avg = ([a, z]: [number, number]) => {
      let s = 0;
      for (let i = a; i <= z; i++) s += this.freq![i];
      return s / ((z - a + 1) * 255);
    };
    const [rb, rm, rh] = this.ranges!;
    const bass = avg(rb);
    const mid = avg(rm);
    const high = Math.min(1, avg(rh) * 2.2);
    this.bass += (bass - this.bass) * 0.5;
    this.mid += (mid - this.mid) * 0.3;
    this.high += (high - this.high) * 0.3;
    this.bassSlow += (bass - this.bassSlow) * 0.04;
    const k = Math.max(0, Math.min(1, (this.bass - this.bassSlow * 1.05) * 5));
    this.kick = Math.max(this.kick * 0.85, k);
  }
}
