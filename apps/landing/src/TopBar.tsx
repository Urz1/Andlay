import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Same origin as the admin app and the API (see deploy/Caddyfile).
export const ADMIN_LOGIN_URL = '/admin/login';
export const ADMIN_URL = '/admin/';

const LINKS = [
  { id: 'journey', label: 'Riders' },
  { id: 'how-its-run', label: "How It's Run" },
  { id: 'countries', label: 'Countries' },
  { id: 'get-app', label: 'Get the App' },
];

export function TopBar() {
  const [active, setActive] = useState(-1);
  const [hover, setHover] = useState(-1);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [ind, setInd] = useState<{ x: number; w: number } | null>(null);
  const linkRefs = useRef<(HTMLAnchorElement | null)[]>([]);
  const progress = useRef<HTMLSpanElement>(null);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(LINKS.findIndex((l) => l.id === e.target.id));
      },
      { rootMargin: '-40% 0px -55% 0px' },
    );
    LINKS.forEach((l) => {
      const el = document.getElementById(l.id);
      if (el) io.observe(el);
    });
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 8);
      if (!openRef.current) {
        if (y > last + 6 && y > 160) setHidden(true);
        else if (y < last - 6 || y < 160) setHidden(false);
      }
      last = y;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (progress.current) progress.current.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max) : 0})`;
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  const lit = hover >= 0 ? hover : active;
  useLayoutEffect(() => {
    const el = linkRefs.current[lit];
    if (!el) { setInd(null); return; }
    setInd({ x: el.offsetLeft, w: el.offsetWidth });
  }, [lit]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className={`topbar${hidden && !open ? ' is-hidden' : ''}${scrolled ? ' is-scrolled' : ''}`}>
      <a className="skip" href="#main">Skip to content</a>
      <div className="pill">
        <a className="logo" href="#top" aria-label="Inclusive Mobility home">
          <svg width="36" height="36" viewBox="0 0 40 40" aria-hidden="true">
            <rect width="40" height="40" rx="9" fill="#FFC20E" />
            <circle cx="20" cy="9" r="3.5" fill="#0B1F3A" />
            <path d="M20 14v9m0 0l-5 9m5-9l6 9M12 18h16" stroke="#0B1F3A" strokeWidth="3" strokeLinecap="round" fill="none" />
          </svg>
          <span>Inclusive Mobility</span>
        </a>
        <nav className="links" aria-label="Sections" onMouseLeave={() => setHover(-1)}>
          <span
            className={`indicator${ind ? ' on' : ''}`}
            aria-hidden="true"
            style={ind ? { transform: `translateX(${ind.x}px) scaleX(${ind.w / 100})` } : undefined}
          />
          {LINKS.map((l, i) => (
            <a
              key={l.id}
              href={`#${l.id}`}
              ref={(el) => { linkRefs.current[i] = el; }}
              className={lit === i ? 'is-lit' : undefined}
              aria-current={active === i ? 'true' : undefined}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(-1)}
            >
              {l.label}
            </a>
          ))}
        </nav>
        <div className="topbar-actions">
          <a className="login-btn" href={ADMIN_LOGIN_URL}>Log in</a>
          <a className="cta-btn" href="#get-app">Get the app</a>
          <button
            type="button"
            className="menu-btn"
            aria-expanded={open}
            aria-controls="mobile-menu"
            onClick={() => setOpen((v) => !v)}
          >
            {open ? 'Close' : 'Menu'}
          </button>
        </div>
        <span className="progress" aria-hidden="true"><span ref={progress} /></span>
      </div>
      <nav id="mobile-menu" className="mobile-menu" aria-label="Sections" hidden={!open}>
        {LINKS.map((l, i) => (
          <a key={l.id} href={`#${l.id}`} onClick={() => setOpen(false)}>
            <span className="mm-n">{i + 1}</span>{l.label}
          </a>
        ))}
        <a className="mm-login" href={ADMIN_LOGIN_URL}>Log in</a>
      </nav>
    </header>
  );
}
