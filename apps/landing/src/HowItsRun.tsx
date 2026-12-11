const LEVELS = [
  { name: 'UN', text: 'Sees everything.' },
  { name: 'Country', text: 'Runs its cities.' },
  { name: 'City or region', text: 'Registers buses and drivers.' },
  { name: 'Driver and bus', text: 'Signs in with an ID and PIN. Ramp checked by an auditor.' },
];

const FACTS = [
  { big: '5', label: 'areas of access' },
  { big: '56', label: 'languages' },
  { big: 'USSD', label: 'menu, no data needed' },
];

export function HowItsRun() {
  return (
    <section className="band-white how" id="how-its-run" aria-labelledby="how-title">
      <div className="wrap">
        <h2 id="how-title">Run from the UN down to the driver.</h2>
        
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
