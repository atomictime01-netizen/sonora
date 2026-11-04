export function LogoMark({ size = 22 }: { size?: number }) {
  // A tuner scale: ticks of rising height with a cyan needle.
  const ticks = [3, 5, 8, 12, 8, 5, 9, 14, 9, 6, 4];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      {ticks.map((h, i) => (
        <rect key={i} x={1 + i * 2} y={19 - h} width={1} height={h} rx={0.5} fill="#ecebf3" opacity={0.35 + (h / 14) * 0.55} />
      ))}
      <rect x={14.6} y={2} width={1.6} height={20} rx={0.8} fill="#3fd8f0" />
      <rect x={13.4} y={2} width={4} height={20} rx={2} fill="#3fd8f0" opacity={0.18} />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      <span className="text-[14px] font-semibold tracking-[0.22em] text-ink">SONORA</span>
    </span>
  );
}
