export function PhotoBand() {
  return (
    <section className="photo-band" aria-labelledby="photo-band-h">
      <figure className="pb-photo">
        <img
          src="/photos/cane-boarding-bus.jpg"
          alt="A man with a crutch steps onto a city bus at a kerbside stop on a sunny street."
          width="1600"
          height="1201"
        />
        <figcaption>Photo: Sergio Moraga Cruz / Unsplash</figcaption>
      </figure>
      <div className="pb-text">
        <p className="pb-kicker">The problem</p>
        <h2 id="photo-band-h">A kerb, a bus, and a rider who needs to know it will stop.</h2>
        <p>
          For many riders the hard part is not the ride. It is finding the right bus, knowing the ramp works, and
          telling the driver. Andlay starts there.
        </p>
      </div>
    </section>
  );
}
