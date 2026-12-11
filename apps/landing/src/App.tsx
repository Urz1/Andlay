import { useEffect } from 'react';
import { AdminLogin } from './AdminLogin';
import { Privacy } from './Privacy';
import { TopBar } from './TopBar';
import { Hero } from './Hero';
import { Languages } from './Languages';
import { ScrollStory } from './ScrollStory';
import { Why } from './Why';
import { Challenges } from './Challenges';
import { Profiles } from './Profiles';
import { Journey } from './Journey';
import { People } from './People';
import { StoryB } from './StoryB';
import { HowItsRun } from './HowItsRun';
import { Benchmark } from './Benchmark';
import { GetApp } from './GetApp';
import { Operate, Footer } from './Footer';

function useReveal(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const els = document.querySelectorAll('.reveal');
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add('in');
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: '0px 0px -10% 0px' },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [enabled]);
}

export function App() {
  const isLogin = window.location.pathname.replace(/\/+$/, '') === '/admin/login';
  const isPrivacy = window.location.pathname.replace(/\/+$/, '') === '/privacy';
  useReveal(!isLogin && !isPrivacy);
  if (isLogin) return <AdminLogin />;
  if (isPrivacy) return <Privacy />;
  return (
    <>
      <a className="skip-link" href="#main">Skip to main content</a>
      <TopBar />
      <main id="main" tabIndex={-1}>
        <Hero />
        <Languages />
        <ScrollStory />
        <Why />
        <Profiles />
        <Journey />
        <People />
        <StoryB />
        <HowItsRun />
        <Challenges />
        <Benchmark />
        <GetApp />
        <Operate />
      </main>
      <Footer />
    </>
  );
}
