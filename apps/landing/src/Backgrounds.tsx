// Decorative artwork, drawn for this page. All of it is aria-hidden and kept faint
// so it never reduces text contrast. Text never sits on the busy parts.

export function TransitPattern({ className = '' }: { className?: string }) {
  return (
    <svg className={`bg-art ${className}`} viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round">
        <path d="M-20 620 H260 L380 500 H700 L820 380 H1220" />
        <path d="M-20 180 H300 L420 300 H620 L740 180 H1220" />
        <path d="M200 -20 V260 L320 380 V820" />
        <path d="M900 -20 V200 L1000 300 V560 L920 640 V820" />
      </g>
      <g fill="#FFFFFF" stroke="currentColor" strokeWidth="6">
        {[[260, 620], [380, 500], [700, 500], [820, 380], [1060, 380], [300, 180], [420, 300], [620, 300], [740, 180], [200, 140], [320, 380], [320, 700], [900, 120], [1000, 300], [1000, 500], [920, 640]].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="14" />
        ))}
      </g>
    </svg>
  );
}

export function Skyline({ className = '' }: { className?: string }) {
  const blocks = [
    [0, 90, 60], [60, 140, 50], [110, 70, 70], [180, 170, 56], [236, 110, 64], [300, 60, 80], [380, 150, 52],
    [432, 100, 70], [502, 180, 60], [562, 80, 64], [626, 130, 56], [682, 60, 90], [772, 160, 50], [822, 100, 66],
    [888, 140, 60], [948, 70, 72], [1020, 120, 60], [1080, 170, 54], [1134, 90, 66],
  ];
  return (
    <svg className={`skyline ${className}`} viewBox="0 0 1200 200" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <g fill="currentColor">
        {blocks.map(([x, h, w]) => <rect key={x} x={x} y={200 - h} width={w} height={h} />)}
      </g>
      <g fill="#FFC20E">
        {blocks.map(([x, h, w]) => (
          <rect key={`w${x}`} x={x + 10} y={200 - h + 14} width={Math.max(8, w - 28)} height="8" opacity="0.55" />
        ))}
      </g>
    </svg>
  );
}
