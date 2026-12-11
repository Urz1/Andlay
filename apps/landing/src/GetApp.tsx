import { Smartphone, BusFront } from 'lucide-react';
import { TransitPattern } from './Backgrounds';
import { ADMIN_LOGIN_URL } from './TopBar';
// Store links are placeholders until the app is published.
const STORE_PLACEHOLDER = '#get-app';

function Badge({ store, line }: { store: string; line: string }) {
  return (
    <a className="store-badge" href={STORE_PLACEHOLDER} aria-label={`${line} ${store} (link coming soon)`}>
      <small>{line}</small>
      <strong>{store}</strong>
    </a>
  );
}

export function GetApp() {
  return (
    <section className="band-white get-app" id="get-app" aria-labelledby="get-app-title">
      <TransitPattern className="pattern-light" />
      <div className="wrap rel">
        <h2 id="get-app-title">Get the app.</h2>
        <figure className="photo photo-wide">
          <img src="/photos/bus-passengers.jpg" alt="Passengers seated on a city bus on a sunny day, seen from behind." loading="lazy" width="1600" height="2413" />
          <figcaption>Photo: Jacob Martin / Unsplash</figcaption>
        </figure>
        <div className="paths">
          <div className="path">
            <h3><Smartphone className="icon-md" aria-hidden="true" strokeWidth={2.25} /> I'm a rider</h3>
            <p>Install. Say where you are going. Add an account if you want your access needs on every phone.</p>
            <div className="badges">
              <Badge store="App Store" line="Download on the" />
              <Badge store="Google Play" line="Get it on" />
            </div>
          </div>
          <div className="path">
            <h3><BusFront className="icon-md" aria-hidden="true" strokeWidth={2.25} /> I'm a driver</h3>
            <p>Your operator registers you. Sign in with your ID and PIN.</p>
            <div className="badges">
              <a className="btn-outline" href={ADMIN_LOGIN_URL}>Operator log in</a>
            </div>
          </div>
        </div>
        <p className="soon">Store links will be added at launch.</p>
      </div>
    </section>
  );
}
