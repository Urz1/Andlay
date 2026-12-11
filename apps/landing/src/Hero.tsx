import { StreetMap } from './StreetMap';
import { Skyline } from './Backgrounds';

export function Hero() {
  return (
    <section className="hero" id="top">
      <Skyline className="skyline-hero" />
      <div className="hero-inner">
        <div className="hero-copy reveal">
          <h1>Say where you're going. The bus finds you.</h1>
          <p className="hero-sub">
            Amina is blind. She speaks, and the voice agent finds her bus. Daniel uses a wheelchair. One button
            tells the driver he is waiting. Public transport for every rider, in any country.
          </p>
          <div className="hero-actions">
            <a className="btn-dark" href="#journey">See how it works</a>
            <a className="btn-light" href="#get-app">Get the app</a>
          </div>
        </div>
        <StreetMap />
      </div>
    </section>
  );
}
