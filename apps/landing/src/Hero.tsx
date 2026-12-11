import { StreetMap } from './StreetMap';
import { Skyline } from './Backgrounds';

export function Hero() {
  return (
    <section className="hero" id="top">
      <Skyline className="skyline-hero" />
      <div className="hero-inner">
        <div className="hero-copy reveal">
          <p className="eyebrow">Inclusive Mobility</p>
          <h1>Public transport that works for every rider.</h1>
          <p className="hero-sub">
            Blind, Deaf, in a wheelchair, neurodivergent or older. One platform finds the right bus for each rider,
            in any country.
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
