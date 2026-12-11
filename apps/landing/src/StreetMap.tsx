import { useEffect, useRef, useState } from 'react';

const ROUTE = 'M50 310 C 120 310, 130 240, 210 240 S 300 150, 380 150 S 480 80, 560 70';

export function StreetMap() {
  const pathRef = useRef<SVGPathElement>(null);
  const busRef = useRef<SVGGElement>(null);
  const reduce = useRef(false);
  const [paused, setPaused] = useState(false);
  const t0 = useRef(0);
  const offset = useRef(0);

  useEffect(() => {
    const path = pathRef.current;
    const bus = busRef.current;
    if (!path || !bus) return;
    const len = path.getTotalLength();
    const place = (t: number) => {
      const p = path.getPointAtLength(len * t);
      const q = path.getPointAtLength(Math.min(len, len * t + 1));
      const a = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
      bus.style.transform = `translate(${p.x}px, ${p.y}px) rotate(${a}deg)`;
    };
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reduce.current = mq.matches;
    if (mq.matches || paused) {
      place(offset.current || 0.82);
      return;
    }
    let raf = 0;
    t0.current = performance.now();
    const base = offset.current;
    const D = 12000;
    const tick = (now: number) => {
      const t = (base + (now - t0.current) / D) % 1;
      offset.current = t;
      place(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paused]);

  return (
    <figure className="map reveal">
      <svg viewBox="0 0 620 380" role="img" aria-label="Street map. A bus travels along a route toward the rider's stop.">
        <rect width="620" height="380" fill="#F4F6F9" />
        <path d="M0 330 C 80 300, 120 350, 220 340 S 380 300, 470 345 S 580 350, 620 330 V380 H0Z" fill="#0B1F3A" opacity="0.1" />
        <g fill="#0B1F3A" opacity="0.07">
          <rect x="110" y="40" width="110" height="70" rx="4" />
          <rect x="250" y="190" width="100" height="60" rx="4" />
          <rect x="420" y="110" width="90" height="60" rx="4" />
          <rect x="60" y="170" width="70" height="50" rx="4" />
          <rect x="500" y="230" width="80" height="60" rx="4" />
        </g>
        <g stroke="#FFFFFF" strokeWidth="16" strokeLinecap="round">
          <path d="M0 130H620M0 210H620M0 290H620M90 0V380M240 0V380M400 0V380M540 0V380" />
        </g>
        <g stroke="#0B1F3A" strokeWidth="1.5" opacity="0.18" strokeDasharray="6 8">
          <path d="M0 130H620M0 210H620M90 0V380M240 0V380M400 0V380" />
        </g>
        <path ref={pathRef} d={ROUTE} fill="none" stroke="#FFC20E" strokeWidth="14" strokeLinecap="round" />
        <path d={ROUTE} fill="none" stroke="#0B1F3A" strokeWidth="3" strokeLinecap="round" strokeDasharray="1 10" />
        <g transform="translate(50 310)">
          <circle r="10" fill="#0B1F3A" />
          <circle r="4" fill="#FFFFFF" />
          <text x="18" y="5" fontSize="16" fontWeight="800" fill="#0B1F3A" stroke="#F4F6F9" strokeWidth="5" paintOrder="stroke">Your stop</text>
        </g>
        <g transform="translate(560 70)">
          <circle r="14" fill="#0B1F3A" />
          <path d="M-6 0h12M0 -6v12" stroke="#FFFFFF" strokeWidth="3.5" />
          <text x="-60" y="44" fontSize="16" fontWeight="800" fill="#0B1F3A" stroke="#F4F6F9" strokeWidth="5" paintOrder="stroke">Hospital</text>
        </g>
        <g ref={busRef}>
          <rect x="-26" y="-14" width="52" height="28" rx="6" fill="#0B1F3A" />
          <rect x="-20" y="-9" width="9" height="9" rx="1.5" fill="#FFFFFF" />
          <rect x="-8" y="-9" width="9" height="9" rx="1.5" fill="#FFFFFF" />
          <rect x="4" y="-9" width="9" height="9" rx="1.5" fill="#FFFFFF" />
          <rect x="16" y="-9" width="7" height="14" rx="1.5" fill="#FFC20E" />
          <circle cx="-14" cy="14" r="4.5" fill="#0B1F3A" stroke="#FFFFFF" strokeWidth="2" />
          <circle cx="14" cy="14" r="4.5" fill="#0B1F3A" stroke="#FFFFFF" strokeWidth="2" />
        </g>
      </svg>
      <figcaption className="map-cap">
        <span><span className="live-dot" aria-hidden="true" />Example route</span>
        <button type="button" className="pause-btn" aria-pressed={paused} onClick={() => setPaused((v) => !v)}>
          {paused ? 'Play animation' : 'Pause animation'}
        </button>
      </figcaption>
    </figure>
  );
}
