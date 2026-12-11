import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Phone } from './Phone';
import { TransitPattern } from './Backgrounds';

const WORDS = 'Take me to the hospital.'.split(' ');
const ROUTE = 'M24 150 C 70 150, 80 100, 130 100 S 190 50, 240 40';

type Chapter = {
  id: string;
  area: string;
  title: string;
  body: string;
  who: string;
  points: string[];
  photo?: { src: string; alt: string; credit: string };
};

const CHAPTERS: Chapter[] = [
  {
    id: 'voice',
    area: 'Blind and low-vision',
    title: "Say where you're going. The right bus comes to you.",
    body: 'No sign to read. Amina speaks her destination and the voice agent finds the live bus heading there.',
    who: 'Amina, blind rider',
    points: ['Spoken answer with the bus, its distance and arrival time.', 'Spoken and vibrating alerts as the stop gets close.'],
  },
  {
    id: 'see',
    area: 'Deaf and hard of hearing',
    title: 'See it. Feel it.',
    body: 'Samuel never needs to hear an announcement. Speech is off, and every answer is on the screen.',
    who: 'Samuel, Deaf rider',
    points: ['Large visual banners for arrivals and stops.', 'Vibration when the bus is near.'],
  },
  {
    id: 'ramp',
    area: 'Wheelchair and limited mobility',
    title: 'The ramp is ready.',
    body: 'Daniel only sees buses he can board. One button tells the driver he is waiting, and the driver confirms.',
    who: 'Daniel, wheelchair user',
    points: ['Only buses with a ramp or low floor are listed.', 'Driver confirmation shown to the rider.'],
    photo: { src: '/photos/cane-boarding-bus.jpg', alt: 'A man with a crutch steps onto a city bus at a kerbside stop.', credit: 'Sergio Moraga Cruz' },
  },
  {
    id: 'steps',
    area: 'Cognitive and neurodivergent',
    title: 'One step at a time.',
    body: 'Lena sees one clear action, in plain words. Then the next. The route has the fewest changes.',
    who: 'Lena, neurodivergent rider',
    points: ['Short plain sentences.', 'A few action cards, never a crowded screen.'],
  },
  {
    id: 'any',
    area: 'Older riders and basic phones',
    title: 'Works on any phone.',
    body: 'Haile has a basic phone. He dials a menu and finds his bus. In the app, buttons and text are large.',
    who: 'Haile, older rider',
    points: ['Large buttons and text in Easy mode.', 'A text menu through USSD, no data needed.'],
  },
];

function Screen({ id, active }: { id: string; active: boolean }) {
  const cls = `screen${active ? ' is-active' : ''}`;
  const d = (s: number) => ({ ['--d' as string]: `${s}s` });
  let body: ReactNode = null;
  if (id === 'voice') {
    body = (
      <>
        <p className="s-label">Listening</p>
        <div className="wave" aria-hidden="true">
          {Array.from({ length: 20 }, (_, i) => <span key={i} style={{ animationDelay: `${i * 55}ms` }} />)}
        </div>
        <p className="s-big" aria-label="Take me to the hospital.">
          {WORDS.map((w, i) => <span key={i} className="rv word" style={d(0.3 + i * 0.28)}>{w} </span>)}
        </p>
        <div className="s-card rv" style={d(2)}>
          <strong>Bus 12</strong>
          <span>400 m away · arrives in 4 min</span>
        </div>
        <svg viewBox="0 0 264 190" className="mini-map" role="img" aria-label="Example route drawn on a map">
          <rect width="264" height="190" fill="#FFFFFF" />
          <path d="M0 60H264M0 120H264M70 0V190M170 0V190" stroke="#0B1F3A" strokeOpacity="0.1" strokeWidth="10" />
          <defs>
            <clipPath id="mm-clip"><rect className="clip rv-clip" style={d(2.6)} width="264" height="190" /></clipPath>
          </defs>
          <g clipPath="url(#mm-clip)">
            <path d={ROUTE} fill="none" stroke="#FFC20E" strokeWidth="9" strokeLinecap="round" />
            <path d={ROUTE} fill="none" stroke="#0B1F3A" strokeWidth="2.5" strokeLinecap="round" />
          </g>
          <circle cx="24" cy="150" r="7" fill="#0B1F3A" />
          <circle cx="240" cy="40" r="10" fill="#0B1F3A" />
          <path d="M235 40h10M240 35v10" stroke="#FFF" strokeWidth="2.5" />
        </svg>
      </>
    );
  } else if (id === 'see') {
    body = (
      <>
        <p className="s-label">Sound off</p>
        <div className="banner-wrap">
          <span className="ring" aria-hidden="true" />
          <span className="ring r2" aria-hidden="true" />
          <div className="s-banner rv" style={d(0.2)}>Bus 12 arriving<br />in 2 min</div>
        </div>
        <div className="s-card rv" style={d(1.2)}><strong>Your stop is next</strong><span>Vibration on</span></div>
        <div className="s-card rv" style={d(1.8)}><strong>Step down on the right</strong><span>Shown as text only</span></div>
      </>
    );
  } else if (id === 'ramp') {
    body = (
      <>
        <p className="s-label">Buses you can board</p>
        <div className="s-card rv" style={d(0.2)}><strong>Bus 12 · Ramp</strong><span>Arrives in 4 min</span></div>
        <div className="s-card rv" style={d(0.6)}><strong>Bus 7 · Low floor</strong><span>Arrives in 9 min</span></div>
        <div className="stack">
          <div className="s-btn btn-a rv-out" style={d(2.2)}>Notify driver</div>
          <div className="s-btn confirmed rv" style={d(2.8)}><span className="live-dot" aria-hidden="true" />Driver confirmed</div>
        </div>
      </>
    );
  } else if (id === 'steps') {
    const card = (n: number, text: string, inD: number, outD?: number) => (
      <div className="step-card" style={{ ['--in' as string]: `${inD}s`, ['--out' as string]: `${outD ?? 999}s` }}>
        <p className="s-label">Step {n} of 3</p>
        <p className="s-big">{text}</p>
        <div className="s-btn">Next</div>
      </div>
    );
    body = (
      <div className="steps-stack">
        {card(1, 'Walk to the Tor Hailoch stop.', 0.2, 2.6)}
        {card(2, 'Board Bus 12 when it stops.', 3, 5.4)}
        {card(3, 'Get off at the hospital stop.', 5.8)}
      </div>
    );
  } else {
    body = (
      <>
        <p className="s-label">Easy mode</p>
        <div className="s-btn s-xl rv" style={d(0.2)}>Find a bus</div>
        <div className="s-btn s-xl alt rv" style={d(0.6)}>Where am I</div>
        <div className="ussd rv" style={d(1.2)} aria-label="Basic phone menu example">
          <p className="s-label">Basic phone · USSD</p>
          <p>1. Find a bus<br />2. Next stop<br />3. Help</p>
        </div>
      </>
    );
  }
  return <div className={cls} aria-hidden={!active && undefined}>{body}</div>;
}

export function Journey() {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLLIElement | null)[]>([]);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i));
      },
      { rootMargin: '-35% 0px -50% 0px' },
    );
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <section className="band-navy journey" id="journey" aria-labelledby="journey-title">
      <TransitPattern className="pattern-navy" />
      <div className="wrap rel">
        <p className="eyebrow on-navy">One journey, five riders</p>
        <h2 id="journey-title">Every trip starts with a need.</h2>
        <p className="lead on-navy">Follow a trip through five areas of access. The screens show example data.</p>
        <div className="journey-grid">
          <div className="sticky-phone" aria-hidden="true">
            <Phone label="Example app screen">
              <div className="screens">
                {CHAPTERS.map((c, i) => <Screen key={c.id} id={c.id} active={i === active} />)}
              </div>
            </Phone>
            <p className="example-caption">Example</p>
          </div>
          <ol className="chapters">
            {CHAPTERS.map((c, i) => (
              <li
                key={c.id}
                data-i={i}
                className={i === active ? 'chapter is-active' : 'chapter'}
                ref={(el) => { refs.current[i] = el; }}
              >
                <p className="kicker">Chapter {i + 1} · {c.area}</p>
                <h3>{c.title}</h3>
                <p className="ch-body">{c.body}</p>
                <ul className="points">{c.points.map((p) => <li key={p}>{p}</li>)}</ul>
                <p className="who">{c.who}</p>
                {c.photo && (
                  <figure className="photo">
                    <img src={c.photo.src} alt={c.photo.alt} loading="lazy" width="1600" height="1201" />
                    <figcaption>Photo: {c.photo.credit} / Unsplash</figcaption>
                  </figure>
                )}
                <div className="mobile-phone">
                  <Phone label={`Example screen: ${c.area}`}>
                    <div className="screens"><Screen id={c.id} active={i === active} /></div>
                  </Phone>
                  <p className="example-caption">Example</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
