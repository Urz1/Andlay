const ITEMS = [
  {
    name: 'Accessibility',
    state: 'Built',
    text: 'Wheelchair riders only see buses with a ramp or low floor. Disability organisations verify the claim.',
  },
  {
    name: 'Road safety',
    state: 'Built',
    text: 'Riders report barriers. Auditors verify them. The planner steers around hazards and says why.',
  },
  {
    name: 'Affordability',
    state: 'Partly built',
    text: 'Free for riders. Fares are ranked and concessions are modelled. Payments are simulated.',
  },
  {
    name: 'Underserved areas',
    state: 'Partly built',
    text: 'A new city or country is added with its own data, no code. Field results are still to come.',
  },
];

export function Challenges() {
  return (
    <section className="band-yellow challenges" aria-labelledby="ch-h">
      <div className="wrap">
        <h2 id="ch-h" className="reveal">Four challenges. One platform.</h2>
        <ul className="ch-list">
          {ITEMS.map((i) => (
            <li key={i.name} className="reveal">
              <div className="ch-head">
                <strong>{i.name}</strong>
                <span className={`ch-state${i.state === 'Built' ? ' is-built' : ''}`}>{i.state}</span>
              </div>
              <p>{i.text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
