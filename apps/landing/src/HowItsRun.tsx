import { Globe2, Flag, Building2, Bus, Languages, ShieldCheck, Phone, type LucideIcon } from 'lucide-react';
const LEVEL_ICONS: LucideIcon[] = [Globe2, Flag, Building2, Bus];
const FACT_ICONS: Record<string, LucideIcon> = { '5': ShieldCheck, '56': Languages, USSD: Phone };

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
              {(() => {
                const Icon = LEVEL_ICONS[i];
                return <Icon className="icon-md" aria-hidden="true" strokeWidth={2.25} />;
              })()}
              <span className="level-name">{l.name}</span>
              <span className="level-text">{l.text}</span>
            </li>
          ))}
        </ol>
        <ul className="facts">
          {FACTS.map((f) => (
            <li key={f.big} className="reveal">
              {(() => {
                const Icon = FACT_ICONS[f.big];
                return <Icon className="icon-lg" aria-hidden="true" strokeWidth={2} />;
              })()}
              <strong>{f.big}</strong>
              <span>{f.label}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
