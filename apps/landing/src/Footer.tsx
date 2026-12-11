import { ADMIN_LOGIN_URL } from './TopBar';
import { Skyline } from './Backgrounds';

export function Operate() {
  return (
    <section className="band-yellow operate" id="admin" aria-labelledby="operate-title">
      <div className="wrap rel">
        <h2 id="operate-title">Operate the network.</h2>
        <p className="lead">Register. Verify. Dispatch.</p>
        <a className="notify-btn big-link" href={ADMIN_LOGIN_URL}>Log in</a>
      </div>
      <Skyline className="skyline-navy" />
    </section>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="wrap footer-grid">
        <div>
          <strong className="footer-brand">Andlay</strong>
          <p>Public transport that works for every rider, in any country.</p>
          <div className="badges footer-badges">
            <a className="store-badge" href="#get-app" aria-label="Download on the App Store (link coming soon)"><small>Download on the</small><strong>App Store</strong></a>
            <a className="store-badge" href="#get-app" aria-label="Get it on Google Play (link coming soon)"><small>Get it on</small><strong>Google Play</strong></a>
          </div>
        </div>
        <nav aria-label="Platform">
          <h2 className="footer-h">Platform</h2>
          <a href="#journey">Riders</a>
          <a href="#how-its-run">How it is run</a>
          <a href="#get-app">Get the app</a>
        </nav>
        <nav aria-label="Account">
          <h2 className="footer-h">Account</h2>
          <a href={ADMIN_LOGIN_URL}>Log in</a>
          <a href="#get-app">For riders</a>
          <a href="#get-app">For drivers</a>
          <a href="/privacy">Privacy</a>
        </nav>
      </div>
      <div className="wrap footer-base">
        <span>Built for the WFEO World Engineering Day hackathon.</span>
        <span>Screens on this page show example data. Photos: Sergio Moraga Cruz, Murphy Fang, viktor rejent, Jacob Martin (Unsplash); rollz, RDNE Stock, Francisco Ferreira (Pexels).</span>
      </div>
    </footer>
  );
}
