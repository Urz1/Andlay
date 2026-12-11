const STATS = [
  { n: '24%', t: 'of people with disabilities in Ethiopia say accessible transport is always a problem.' },
  { n: '25%', t: 'always struggle to find trip information, against 16% of other people.' },
  { n: '72%', t: 'of 77 audited bus stops on two Addis Ababa corridors were rated physically poor.' },
];

export function Why() {
  return (
    <section className="band-navy why" aria-labelledby="why-h">
      <div className="wrap">
        <h2 id="why-h" className="reveal">Why it matters.</h2>
        <ul className="why-list">
          {STATS.map((s) => (
            <li key={s.n} className="reveal">
              <strong>{s.n}</strong>
              <span>{s.t}</span>
            </li>
          ))}
        </ul>
        <p className="why-src">
          Sources: UNICEF and PSI National Survey on Persons with Disabilities in Ethiopia, 2024/25; GIS audit of Sheger bus stops, Piassa corridors, 2023.
        </p>
      </div>
    </section>
  );
}
