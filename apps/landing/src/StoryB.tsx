import { useState } from 'react';

const BUSES = [
  { id: 'b1', name: 'Bus 12', info: 'Arrives in 4 min', mark: 'Ramp', trust: 'Verified by an auditor' },
  { id: 'b2', name: 'Bus 7', info: 'Arrives in 9 min', mark: 'Low floor', trust: 'Declared by the operator' },
];

type Phase = 'idle' | 'sent' | 'confirmed';

export function StoryB() {
  const [sel, setSel] = useState('b1');
  const [phase, setPhase] = useState<Phase>('idle');
  const bus = BUSES.find((b) => b.id === sel)!;

  return (
    <section className="band-yellow story-b" aria-labelledby="story-b-title">
      <div className="wrap">
        <p className="eyebrow">Try it</p>
        <h2 id="story-b-title">One button. The driver knows.</h2>
        <p className="lead">Only buses a wheelchair user can board are listed. Pick one and press the button.</p>
        <p className="example-tag on-yellow">Example</p>
        <div className="story-b-grid">
          <div className="bus-col">
            <figure className="photo photo-b">
              <img src="/photos/accessibility-button.jpg" alt="A wheelchair-symbol call button on a train wall, with a label in Czech that means call the staff." loading="lazy" width="1600" height="1200" />
              <figcaption>Photo: viktor rejent / Unsplash</figcaption>
            </figure>
            <ul className="bus-list" aria-label="Buses a wheelchair user can board">
              {BUSES.map((b) => (
                <li key={b.id}>
                  <button
                    type="button"
                    className="bus-row"
                    aria-pressed={sel === b.id}
                    onClick={() => {
                      setSel(b.id);
                      setPhase('idle');
                    }}
                  >
                    <span className="bus-name">{b.name}</span>
                    <span className="marker">
                      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                        <circle cx="10" cy="10" r="10" fill="#FFC20E" />
                        <path d="M5 10.5l3.5 3.5L15 7" stroke="#0B1F3A" strokeWidth="2.5" fill="none" strokeLinecap="round" />
                      </svg>
                      {b.mark}
                    </span>
                    <span className="bus-meta">{b.info} · {b.trust}</span>
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="notify-btn" onClick={() => setPhase('sent')} disabled={phase !== 'idle'}>
              Notify driver
            </button>
            <p className="rider-status" role="status">
              {phase === 'idle' && 'The driver has not been told yet.'}
              {phase === 'sent' && 'Sent. Waiting for the driver.'}
              {phase === 'confirmed' && (
                <>
                  <span className="live-dot" aria-hidden="true" /> Driver confirmed.
                </>
              )}
            </p>
          </div>

          <div className="driver-screen demo-frame">
            <div className="driver-head">
              <div>
                <strong>Driver screen</strong>
                <span>{bus.name}</span>
              </div>
            </div>
            <div aria-live="assertive" className="driver-body">
              {phase === 'idle' && <p className="quiet">No requests.</p>}
              {phase !== 'idle' && (
                <div className="alert" role="alert">
                  <strong>Rider needs the ramp</strong>
                  <p>Wheelchair rider waiting at the next stop.</p>
                  {phase === 'sent' ? (
                    <button type="button" className="ack-btn" onClick={() => setPhase('confirmed')}>
                      Acknowledge
                    </button>
                  ) : (
                    <p className="acked">Acknowledged</p>
                  )}
                </div>
              )}
            </div>
            <button type="button" className="reset-btn" onClick={() => setPhase('idle')} hidden={phase === 'idle'}>
              Reset demo
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
