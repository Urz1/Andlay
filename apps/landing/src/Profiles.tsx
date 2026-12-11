import { Ear, Eye, Accessibility, Brain, Users } from 'lucide-react';

const PROFILES = [
  { Icon: Ear, name: 'Blind or low vision', text: 'Spoken guidance from the voice agent.' },
  { Icon: Eye, name: 'Deaf or hard of hearing', text: 'Visual alerts and vibration, no speech.' },
  { Icon: Accessibility, name: 'Wheelchair users', text: 'Only buses with a ramp or low floor.' },
  { Icon: Brain, name: 'Cognitive and neurodivergent', text: 'One plain step at a time.' },
  { Icon: Users, name: 'Older riders', text: 'Easy mode: big buttons, fewer choices.' },
];

export function Profiles() {
  return (
    <section className="band-yellow profiles" aria-labelledby="profiles-h">
      <div className="wrap">
        <h2 id="profiles-h">Five ways to ride. One platform.</h2>
        <ul className="profile-list">
          {PROFILES.map(({ Icon, name, text }) => (
            <li key={name} className="reveal">
              <Icon className="icon-md" aria-hidden="true" strokeWidth={2.25} />
              <strong>{name}</strong>
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
