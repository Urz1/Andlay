import { useId, useState } from 'react';
import { Globe } from './Globe';
import { INDICATORS, SAMPLE, numericId, useFlag, useLiveCountries, type Country } from './countryData';

function Flag({ code, big = false }: { code: string; big?: boolean }) {
  const url = useFlag(code);
  const w = big ? 48 : 28;
  const h = big ? 36 : 21;
  return url ? <img className={big ? 'flag big' : 'flag'} src={url} alt="" width={w} height={h} /> : <span className="flag blank" style={{ width: w, height: h }} />;
}

export function Benchmark() {
  const selectId = useId();
  const live = useLiveCountries();
  const [mode, setMode] = useState<'live' | 'sample'>('live');
  const useLive = mode === 'live' && live !== null;
  const data: Country[] = useLive ? live : SAMPLE;

  const [picked, setPicked] = useState('ET');
  const [table, setTable] = useState(false);
  const [spinPaused, setSpinPaused] = useState(false);

  const ranked = [...data].sort((a, b) => b.score - a.score);
  const sel = data.find((c) => c.code === picked) ?? ranked[0];
  const rank = ranked.findIndex((c) => c.code === sel.code) + 1;
  const inds = INDICATORS.filter((i) => data.every((c) => c.indicators[i.key] !== undefined));
  const avgOf = (f: (c: Country) => number) => Math.round(data.reduce((t, c) => t + f(c), 0) / data.length);
  const avgScore = avgOf((c) => c.score);
  const diff = sel.score - avgScore;
  const gaps = inds
    .map((i) => ({ ...i, gap: (sel.indicators[i.key] ?? 0) - avgOf((c) => c.indicators[i.key] ?? 0) }))
    .sort((a, b) => b.gap - a.gap);
  const strongest = gaps[0];
  const weakest = gaps[gaps.length - 1];
  const tag = useLive ? 'Live data' : 'Sample data';

  return (
    <section className="band-navy bench" id="countries" aria-labelledby="bench-title">
      <div className="wrap rel">
        <p className="eyebrow on-navy">Country by country</p>
        <h2 id="bench-title">Where is your country?</h2>
        <p className="lead on-navy">
          See how a country's public transport supports riders with disabilities, and where it can improve.
        </p>
        <div className="bench-tags">
          <p className={useLive ? 'example-tag live' : 'example-tag sample'}>
            {useLive && <span className="live-dot" aria-hidden="true" />}{tag}
          </p>
          {live !== null && (
            <div className="seg" role="group" aria-label="Data source">
              <button type="button" aria-pressed={useLive} onClick={() => setMode('live')}>Live</button>
              <button type="button" aria-pressed={!useLive} onClick={() => setMode('sample')}>Sample</button>
            </div>
          )}
        </div>

        <div className="bench-controls">
          <div className="bench-select">
            <label htmlFor={selectId}>Choose your country</label>
            <select id={selectId} value={sel.code} onChange={(e) => setPicked(e.target.value)}>
              {[...data].sort((a, b) => a.name.localeCompare(b.name)).map((c) => (
                <option key={c.code} value={c.code}>{c.name}</option>
              ))}
            </select>
          </div>
          <button type="button" className="toggle-btn" aria-pressed={table} onClick={() => setTable((v) => !v)}>
            {table ? 'Show chart' : 'Show as table'}
          </button>
        </div>

        {table ? (
          <div className="bench-table-wrap reveal in">
            <table className="bench-table">
              <caption>{tag}: inclusivity score by country, out of 100</caption>
              <thead>
                <tr><th scope="col">Rank</th><th scope="col">Country</th><th scope="col">Score</th>{inds.map((i) => <th key={i.key} scope="col">{i.label} (%)</th>)}</tr>
              </thead>
              <tbody>
                {ranked.map((c, n) => (
                  <tr key={c.code} aria-current={c.code === sel.code ? 'true' : undefined}>
                    <td>{n + 1}</td><th scope="row">{c.name}</th><td>{c.score}</td>
                    {inds.map((i) => <td key={i.key}>{c.indicators[i.key]}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="bench-grid reveal">
            <ol className="rank" aria-label="Countries ranked by inclusivity score">
              {ranked.map((c, n) => (
                <li key={c.code}>
                  <button type="button" className="rank-row" aria-pressed={c.code === sel.code} onClick={() => setPicked(c.code)}>
                    <span className="rank-n">{n + 1}</span>
                    <span className="rank-name"><Flag code={c.code} />{c.name}</span>
                    <span className="rank-track" aria-hidden="true"><span className="bar" style={{ ['--v' as string]: c.score / 100 }} /></span>
                    <span className="rank-val">{c.score}</span>
                  </button>
                </li>
              ))}
            </ol>

            <div className="side">
              <div className="globe-wrap">
                <Globe focus={numericId(sel.code)} marked={data.map((c) => numericId(c.code))} label={`Globe turned to ${sel.name}`} paused={spinPaused} />
                <button type="button" className="toggle-btn globe-pause" aria-pressed={spinPaused} onClick={() => setSpinPaused((v) => !v)}>
                  {spinPaused ? 'Resume globe motion' : 'Pause globe motion'}
                </button>
              </div>
              <div className="country-card" aria-live="polite">
                <p className="kicker">Selected country</p>
                <h3><Flag code={sel.code} big />{sel.name}</h3>
                <p className="big-score"><strong>{sel.score}</strong><span>/ 100 · rank {rank} of {ranked.length}</span></p>
                <ul className="ind-list">
                  {inds.map((i) => {
                    const v = sel.indicators[i.key] ?? 0;
                    const a = avgOf((c) => c.indicators[i.key] ?? 0);
                    return (
                      <li key={i.key}>
                        <div className="ind-head"><span>{i.label}</span><strong>{v}%</strong></div>
                        <div className="ind-track" role="img" aria-label={`${i.label}: ${v} percent. Average ${a} percent.`}>
                          <span className="bar ind" style={{ ['--v' as string]: v / 100 }} />
                          <span className="avg-tick" style={{ left: `${a}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <p className="legend"><span className="avg-key" aria-hidden="true" /> Average of listed countries</p>
                {sel.cities !== undefined && (
                  <p className="summary">{sel.cities} {sel.cities === 1 ? 'city' : 'cities'} registered · {sel.stops?.toLocaleString()} stops mapped.</p>
                )}
                <p className="summary">
                  {sel.name} scores {Math.abs(diff)} points {diff >= 0 ? 'above' : 'below'} the average of {avgScore}.
                  {strongest && weakest && strongest.key !== weakest.key && (
                    <> Strongest area: {strongest.label.toLowerCase()}. Most room to grow: {weakest.label.toLowerCase()}.</>
                  )}
                </p>
              </div>
            </div>
          </div>
        )}
        <p className="bench-note">
          {useLive
            ? 'Live figures from the countries registered on the platform. Scores combine audited stops and step-free vehicles.'
            : 'These numbers are examples for the demo. In production they come from registered cities, vehicles and audited stops.'}
        </p>
      </div>
    </section>
  );
}
