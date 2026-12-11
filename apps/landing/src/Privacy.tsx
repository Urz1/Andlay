import { TopBar } from './TopBar';
import { Footer } from './Footer';

export function Privacy() {
  return (
    <>
      <TopBar />
      <main id="main" className="privacy">
        <div className="wrap">
          <h1>Privacy</h1>
          <p className="lead">Short and plain. Andlay works without an account. An account is optional.</p>

          <h2>What we keep if you make an account</h2>
          <ul>
            <li>Your name, phone number and country.</li>
            <li>Your password, stored only as a salted hash, never in clear.</li>
            <li>The access needs you choose, such as step-free or voice-first.</li>
          </ul>
          <p>Your country is used for counts, so policy makers can see how many riders each country has. It is not shown with your name.</p>

          <h2>What stays on your phone</h2>
          <ul>
            <li>Your profile photo. It is never uploaded.</li>
            <li>Your saved sign-in.</li>
          </ul>

          <h2>Location</h2>
          <p>
            The app sends your location when you ask for a bus, so the server can find the nearest stops and buses.
            It is not saved to your account.
          </p>

          <h2>Your choices</h2>
          <ul>
            <li>You can use the app without an account.</li>
            <li>In the app, open Profile and choose Delete my account. Your details are removed from our servers.</li>
          </ul>

          <h2>Drivers</h2>
          <p>A driver&rsquo;s name and bus plate are shown to riders on that bus. Drivers sign in with an ID and a PIN they can change.</p>

          <h2>Status of this page</h2>
          <p>This is the plain-language notice for the prototype. A legal privacy policy for each country will be written before a public launch.</p>
        </div>
      </main>
      <Footer />
    </>
  );
}
