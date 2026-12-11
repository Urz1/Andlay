// Small, dependency-free charts for the governance views. Every chart carries its numbers as
// text, so nothing depends on colour or shape alone.

type RankRow = { key: string; label: string; sub?: string; value: number };

export function ScoreRing({ value, label, caption }: { value: number; label: string; caption?: string }) {
  const v = Math.max(0, Math.min(100, value));
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <figure className="ring-chart">
      <svg viewBox="0 0 132 132" role="img" aria-label={`${label}: ${v} out of 100`}>
        <circle cx="66" cy="66" r={r} className="ring-track" />
        <circle
          cx="66"
          cy="66"
          r={r}
          className="ring-fill"
          strokeDasharray={`${(v / 100) * c} ${c}`}
          transform="rotate(-90 66 66)"
        />
        <text x="66" y="68" textAnchor="middle" className="ring-value">{v}</text>
        <text x="66" y="88" textAnchor="middle" className="ring-unit">/ 100</text>
      </svg>
      <figcaption>
        <strong>{label}</strong>
        {caption && <span>{caption}</span>}
      </figcaption>
    </figure>
  );
}

export function RankBars({ rows, unit = '' }: { rows: RankRow[]; unit?: string }) {
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  return (
    <ol className="rank-bars">
      {sorted.map((r, i) => (
        <li key={r.key}>
          <span className="rb-n">{i + 1}</span>
          <span className="rb-label">
            <strong>{r.label}</strong>
            {r.sub && <small>{r.sub}</small>}
          </span>
          <span className="rb-track" aria-hidden="true">
            <span className="rb-fill" style={{ width: `${Math.max(2, Math.min(100, r.value))}%` }} />
          </span>
          <span className="rb-value">{r.value}{unit}</span>
        </li>
      ))}
    </ol>
  );
}

type GroupRow = { key: string; label: string; a: number; b: number };

export function GroupedBars({ rows, aLabel, bLabel }: { rows: GroupRow[]; aLabel: string; bLabel: string }) {
  return (
    <div className="grouped">
      <ul className="legend" aria-hidden="true">
        <li><span className="sw a" />{aLabel}</li>
        <li><span className="sw b" />{bLabel}</li>
      </ul>
      <ul className="gb-list">
        {rows.map((r) => (
          <li key={r.key}>
            <span className="gb-label">{r.label}</span>
            <span className="gb-bars">
              <span className="gb-line"><span className="gb-fill a" style={{ width: `${Math.max(2, r.a)}%` }} /><em>{r.a}%</em></span>
              <span className="gb-line"><span className="gb-fill b" style={{ width: `${Math.max(2, r.b)}%` }} /><em>{r.b}%</em></span>
            </span>
            <span className="sr-only">{aLabel} {r.a} percent, {bLabel} {r.b} percent</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
