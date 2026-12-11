const LEVELS = [
  { name: 'UN', text: 'The super admin sits at the top and can act anywhere.' },
  { name: 'Country', text: 'A country admin registers regions and cities, and manages everything inside the country.' },
  { name: 'City or region', text: 'An operator registers the vehicles and drivers for their own area.' },
  { name: 'Driver and bus', text: 'Each driver signs in with an ID and PIN. Each bus has a registered record. An OPD auditor verifies its ramp.' },
];

const FACTS = [
  { big: '5', label: 'areas of access, built into one platform' },
  { big: '56', label: 'languages registered, 5 of them reviewed as core' },
  { big: 'USSD', label: 'menu for basic phones, no data needed' },
];

export function HowItsRun() {
  return (
    <section className="band-white how" id="how-its-run" aria-labelledby="how-title">
      <div className="wrap">
        <p className="eyebrow">Behind the journey</p>
        <h2 id="how-title">Run from the UN down to the driver.</h2>
        <p className="lead">Every level has its own role. Nobody sees more than they should.</p>
        <ol className="levels">
          {LEVELS.map((l, i) => (
            <li key={l.name} className="level reveal" style={{ transitionDelay: `${i * 90}ms` }}>
              <span className="level-node" aria-hidden="true">{i + 1}</span>
              <span className="level-name">{l.name}</span>
              <span className="level-text">{l.text}</span>
            </li>
          ))}
        </ol>
        <ul className="facts">
          {FACTS.map((f) => (
            <li key={f.big} className="reveal">
              <strong>{f.big}</strong>
              <span>{f.label}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
