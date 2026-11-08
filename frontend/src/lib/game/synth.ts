/*
  A tiny Web Audio synth for game sounds: echo-pad notes tuned to the song's key, metronome clicks
  for the bridge between songs, and short hit / miss cues. It has its own AudioContext so it never
  touches the music player's graph. Create it from a user gesture (the Start button).
*/

export class Synth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  volume = 0.5;

  ensure() {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ctx.destination);
      } catch {
        return null;
      }
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  /** A soft plucked tone for pitch class `pc`, in the octave above middle C's neighbourhood. */
  note(pc: number, gain = 0.22, dur = 0.32) {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const midi = 57 + ((pc - 9 + 12) % 12);
    const f = 440 * Math.pow(2, (midi - 69) / 12);
    const t = ctx.currentTime;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(this.master);
    for (const [type, mul, lvl] of [
      ["triangle", 1, 1],
      ["sine", 2, 0.35],
    ] as const) {
      const o = ctx.createOscillator();
      const og = ctx.createGain();
      o.type = type;
      o.frequency.value = f * mul;
      og.gain.value = lvl;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
  }

  click(accent = false) {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "square";
    o.frequency.value = accent ? 1760 : 1175;
    g.gain.setValueAtTime(accent ? 0.16 : 0.1, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.06);
  }

  thud() {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    g.gain.setValueAtTime(0.28, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.25);
  }

  sparkle() {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const t = ctx.currentTime;
    [0, 4, 7, 12].forEach((semi, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = 880 * Math.pow(2, semi / 12);
      const s = t + i * 0.05;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(0.08, s + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.25);
      o.connect(g).connect(this.master!);
      o.start(s);
      o.stop(s + 0.3);
    });
  }

  close() {
    void this.ctx?.close();
    this.ctx = null;
    this.master = null;
  }
}
