const NAVY = '#0B1F3A';
const YELLOW = '#FFC20E';

function Amina() {
  return (
    <svg viewBox="0 0 200 300" role="img" aria-label="Illustration of Amina, a blind rider, walking with a white cane.">
      <ellipse cx="100" cy="286" rx="70" ry="8" fill={NAVY} opacity="0.12" />
      <rect x="78" y="196" width="18" height="84" rx="8" fill={NAVY} />
      <rect x="104" y="196" width="18" height="84" rx="8" fill={NAVY} />
      <rect x="60" y="100" width="80" height="110" rx="30" fill={YELLOW} />
      <rect x="40" y="108" width="20" height="78" rx="10" fill={YELLOW} transform="rotate(8 50 108)" />
      <circle cx="100" cy="68" r="30" fill="#8D5524" />
      <path d="M68 66 C68 30 132 30 132 66 C132 52 118 46 100 46 C82 46 68 52 68 66Z" fill={NAVY} />
      <rect x="82" y="62" width="36" height="12" rx="6" fill={NAVY} />
      <path d="M150 120 L176 282" stroke="#FFFFFF" strokeWidth="7" strokeLinecap="round" />
      <path d="M150 120 L176 282" stroke={NAVY} strokeWidth="2" strokeLinecap="round" strokeDasharray="14 14" />
      <rect x="132" y="112" width="26" height="16" rx="8" fill="#8D5524" />
    </svg>
  );
}

function Daniel() {
  return (
    <svg viewBox="0 0 240 300" role="img" aria-label="Illustration of Daniel, a wheelchair user, waiting at a stop.">
      <ellipse cx="120" cy="286" rx="86" ry="8" fill={NAVY} opacity="0.12" />
      <circle cx="104" cy="236" r="46" fill="none" stroke={NAVY} strokeWidth="8" />
      <circle cx="104" cy="236" r="6" fill={NAVY} />
      <circle cx="184" cy="268" r="14" fill="none" stroke={NAVY} strokeWidth="6" />
      <path d="M96 190 H170 L178 240 H190" fill="none" stroke={NAVY} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="86" y="108" width="58" height="96" rx="26" fill={NAVY} />
      <rect x="112" y="186" width="70" height="20" rx="10" fill={NAVY} />
      <rect x="168" y="190" width="18" height="52" rx="8" fill="#5C3A21" transform="rotate(-8 176 190)" />
      <circle cx="116" cy="76" r="28" fill="#5C3A21" />
      <path d="M90 72 C92 44 140 44 142 72 C132 60 100 60 90 72Z" fill="#1A1A1A" />
      <rect x="120" y="130" width="46" height="18" rx="9" fill="#5C3A21" />
      <path d="M96 150 H150" stroke={YELLOW} strokeWidth="10" strokeLinecap="round" />
    </svg>
  );
}

function Hassan() {
  return (
    <svg viewBox="0 0 220 300" role="img" aria-label="Illustration of Hassan, a bus driver, holding a tablet.">
      <ellipse cx="110" cy="286" rx="72" ry="8" fill={NAVY} opacity="0.12" />
      <rect x="68" y="196" width="20" height="84" rx="8" fill={NAVY} />
      <rect x="112" y="196" width="20" height="84" rx="8" fill={NAVY} />
      <rect x="52" y="100" width="96" height="110" rx="30" fill={NAVY} />
      <rect x="82" y="104" width="36" height="44" rx="6" fill="#FFFFFF" />
      <rect x="90" y="112" width="20" height="6" rx="3" fill={YELLOW} />
      <circle cx="100" cy="68" r="30" fill="#C68642" />
      <path d="M66 58 H134 V48 C134 24 66 24 66 48Z" fill={YELLOW} />
      <rect x="62" y="56" width="76" height="9" rx="4" fill={YELLOW} />
      <rect x="140" y="132" width="42" height="56" rx="7" fill="#17335A" transform="rotate(10 160 160)" />
      <rect x="146" y="138" width="30" height="40" rx="3" fill={YELLOW} transform="rotate(10 160 160)" />
      <rect x="128" y="130" width="30" height="16" rx="8" fill="#C68642" />
    </svg>
  );
}

export function People() {
  return (
    <section className="band-white people" aria-labelledby="people-h">
      <div className="wrap">
        <h2 id="people-h" className="reveal">The people this is built for.</h2>
        <p className="lead">Illustrated riders and a driver. Real accessibility, one platform.</p>
        <div className="people-row">
          <figure className="person p-tall reveal">
            <Amina />
            <figcaption><strong>Amina</strong> is blind. She says where she is going. The bus finds her.</figcaption>
          </figure>
          <figure className="person p-mid reveal">
            <Daniel />
            <figcaption><strong>Daniel</strong> uses a wheelchair. One button tells the driver he is waiting.</figcaption>
          </figure>
          <figure className="person p-short reveal">
            <Hassan />
            <figcaption><strong>Hassan</strong> drives the bus. He sees the request and answers with one tap.</figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
