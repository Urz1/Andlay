import { useEffect, useRef, useState, type CSSProperties } from 'react';

const SLIDES = [
  {
    kicker: 'Blind and low-vision riders',
    title: "I say where I'm going.",
    text: 'The voice agent finds my bus, tells me how far it is and when to step on.',
    src: '/photos/cane-boarding-bus.jpg',
    alt: 'A man with a crutch steps onto a city bus at a kerbside stop.',
    pos: '28% 50%',
  },
  {
    kicker: 'Deaf and hard-of-hearing riders',
    title: 'I read it. I feel it.',
    text: 'Every answer is on screen. The phone buzzes when my bus is near.',
    src: '/photos/deaf-rider-signing.jpg',
    alt: 'A young woman in a yellow top signing to the camera.',
    pos: '50% 30%',
  },
  {
    kicker: 'Wheelchair users',
    title: 'I press one button.',
    text: 'The driver is told a wheelchair is waiting. The ramp is ready before the doors open.',
    src: '/photos/wheelchair-bus-stop.jpg',
    alt: 'A woman in a wheelchair waits in a glass bus shelter on a sunny winter day.',
    pos: '52% 50%',
  },
  {
    kicker: 'Older riders',
    title: 'Two big buttons.',
    text: 'Easy mode keeps it simple: find a bus, or find where I am.',
    src: '/photos/older-riders-boarding.jpg',
    alt: 'Two older people board a city bus on a rainy day.',
    pos: '50% 55%',
  },
  {
    kicker: 'Drivers',
    title: 'I see it. I tap once.',
    text: 'The request shows on my screen. One tap tells the rider I am coming.',
    src: '/photos/bus-driver.jpg',
    alt: 'A bus driver seen from behind, looking ahead through the windscreen.',
    pos: '50% 30%',
  },
];

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** Pinned photo story: each scroll step slides the next photo in over the last (transform only). */
export function ScrollStory() {
  const ref = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const span = Math.max(1, r.height - window.innerHeight);
      const p = clamp(-r.top / span) * (SLIDES.length - 1);
      SLIDES.forEach((_, i) => el.style.setProperty(`--t${i}`, String(i === 0 ? 1 : clamp(p - (i - 1)))));
      setActive(Math.round(p));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <section className="scroll-story" ref={ref} aria-labelledby="ss-h">
      <div className="ss-stick">
        <div className="ss-media">
          {SLIDES.map((s, i) => (
            <div key={s.src} className="ss-slide" style={{ ['--t' as string]: `var(--t${i}, 1)`, zIndex: i } as CSSProperties}>
              <img src={s.src} alt={s.alt} loading={i === 0 ? 'eager' : 'lazy'} style={{ objectPosition: s.pos }} />
            </div>
          ))}
          <p className="ss-credit">Photos: Unsplash, Pexels</p>
        </div>
        <div className="ss-text">
          <h2 id="ss-h" className="ss-eyebrow">Everyone rides. Every rider is heard.</h2>
          <div className="ss-copy">
            {SLIDES.map((s, i) => (
              <div key={s.title} className={`ss-item${i === active ? ' is-on' : ''}`} aria-hidden={i !== active ? true : undefined}>
                <p className="ss-kicker">{s.kicker}</p>
                <p className="ss-title">{s.title}</p>
                <p className="ss-body">{s.text}</p>
              </div>
            ))}
          </div>
          <ol className="ss-steps" aria-hidden="true">
            {SLIDES.map((s, i) => (
              <li key={s.kicker} className={i === active ? 'is-on' : ''}><span /></li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
