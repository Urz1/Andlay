import { useState, type PointerEvent } from 'react';

type Block = { x: number; y: number; w: number; d: number; h: number; tone: 'white' | 'navy' | 'mid'; delay: number };

// A small street grid. Roads run at y 120-160 and x 260-300; buildings sit on the blocks.
const BLOCKS: Block[] = [
  { x: 20, y: 20, w: 90, d: 80, h: 35, tone: 'white', delay: 0.1 },
  { x: 130, y: 20, w: 110, d: 80, h: 14, tone: 'navy', delay: 0.2 },
  { x: 320, y: 20, w: 80, d: 80, h: 60, tone: 'white', delay: 0.3 },
  { x: 20, y: 180, w: 70, d: 90, h: 10, tone: 'mid', delay: 0.4 },
  { x: 110, y: 180, w: 130, d: 90, h: 16, tone: 'white', delay: 0.5 },
  { x: 320, y: 180, w: 80, d: 90, h: 12, tone: 'navy', delay: 0.6 },
  { x: 20, y: 300, w: 380, d: 70, h: 6, tone: 'mid', delay: 0.7 },
];

function Box({ b }: { b: Block }) {
  return (
    <div
      className={`iso-box tone-${b.tone}`}
      style={{ left: b.x, top: b.y, width: b.w, height: b.d, ['--h' as string]: `${b.h}px`, ['--delay' as string]: `${b.delay}s` }}
    >
      <i className="face top" style={{ transform: `translateZ(${b.h}px)` }} />
      <i className="face south" style={{ top: b.d - b.h, width: b.w, height: b.h }} />
      <i className="face north" style={{ top: 0, width: b.w, height: b.h }} />
      <i className="face east" style={{ left: b.w - b.h, width: b.h, height: b.d }} />
      <i className="face west" style={{ left: 0, width: b.h, height: b.d }} />
    </div>
  );
}

/** Isometric street scene: a bus follows the route to the hospital. Transform and opacity only. */
export function IsoCity() {
  const [paused, setPaused] = useState(false);
  const tilt = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    e.currentTarget.style.setProperty('--tz', `${(x * 14).toFixed(2)}deg`);
    e.currentTarget.style.setProperty('--tx', `${(-y * 8).toFixed(2)}deg`);
  };
  const untilt = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.style.setProperty('--tz', '0deg');
    e.currentTarget.style.setProperty('--tx', '0deg');
  };
  return (
    <figure className={`iso${paused ? ' is-paused' : ''}`}>
      <div className="iso-stage" onPointerMove={tilt} onPointerLeave={untilt} role="img" aria-label="Isometric city map. A bus drives along the route from a stop to the hospital.">
        <div className="iso-plane">
          <div className="iso-road h" />
          <div className="iso-road v" />
          <div className="iso-route h" />
          <div className="iso-route v" />
          {BLOCKS.map((b, i) => <Box key={i} b={b} />)}
          <div className="iso-stop"><span className="iso-pulse" /></div>
          <div className="iso-hospital"><span className="iso-pulse" /><b>+</b></div>
          <div className="iso-bus"><i /><i /></div>
        </div>
        <div className="iso-bubble" aria-hidden="true"><span className="mic" /> Take me to the hospital.</div>
        <div className="iso-toast" aria-hidden="true"><span className="live-dot" /> Bus 12 has arrived</div>
      </div>
      <figcaption className="iso-cap">
        <span><span className="live-dot" aria-hidden="true" /> Example route</span>
        <button type="button" className="pause-btn" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
          {paused ? 'Play animation' : 'Pause animation'}
        </button>
      </figcaption>
    </figure>
  );
}
