const NAVY = '#0B1F3A';
const YELLOW = '#FFC20E';

function Avatar({ skin, hair, shirt, bg, children, label }: { skin: string; hair: string; shirt: string; bg: string; children?: React.ReactNode; label: string }) {
  return (
    <svg viewBox="0 0 80 80" width="72" height="72" role="img" aria-label={label} className="avatar">
      <circle cx="40" cy="40" r="40" fill={bg} />
      <path d="M12 74c2-16 14-22 28-22s26 6 28 22a40 40 0 0 1-56 0Z" fill={shirt} />
      <circle cx="40" cy="34" r="13" fill={skin} />
      <path d="M26 33c0-14 28-14 28 0-4-6-8-8-14-8s-10 2-14 8Z" fill={hair} />
      {children}
    </svg>
  );
}

const STORY = [
  {
    name: 'Amina',
    role: 'Rider, blind',
    text: 'Says where she is going.',
    art: (
      <Avatar label="Amina" skin="#8D5524" hair={NAVY} shirt={YELLOW} bg="#FFFFFF">
        <rect x="22" y="31" width="36" height="8" rx="4" fill={NAVY} />
      </Avatar>
    ),
  },
  {
    name: 'Daniel',
    role: 'Rider, wheelchair user',
    text: 'Presses one button at the stop.',
    art: (
      <Avatar label="Daniel" skin="#5C3A21" hair="#1A1A1A" shirt={NAVY} bg={YELLOW} />
    ),
  },
  {
    name: 'Hassan',
    role: 'Driver',
    text: 'Sees the request. Taps once.',
    art: (
      <Avatar label="Hassan" skin="#C68642" hair={YELLOW} shirt={NAVY} bg="#FFFFFF">
        <rect x="24" y="20" width="32" height="8" rx="4" fill={YELLOW} />
      </Avatar>
    ),
  },
];

export function People() {
  return (
    <section className="band-white people" aria-labelledby="people-h">
      <div className="wrap">
        <h2 id="people-h" className="reveal">One trip, three people.</h2>
        <ol className="story-line">
          {STORY.map((p, i) => (
            <li key={p.name} className="story-step reveal" style={{ transitionDelay: `${i * 120}ms` }}>
              {p.art}
              <div>
                <strong>{p.name}</strong>
                <span className="role">{p.role}</span>
                <p>{p.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
