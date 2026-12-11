import { useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, Lock, User } from 'lucide-react';
import { ADMIN_URL } from './TopBar';

const API_BASE: string = import.meta.env.VITE_API_URL ?? '';
// Same key the admin app reads, so a same-origin deployment signs in once.
const SESSION_STORAGE_KEY = 'im_admin_session_v1';

export function AdminLogin() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Enter your email or user ID, and your password or PIN.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/v1/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          email.includes('@')
            ? { email: email.trim(), password }
            : { userId: email.trim(), pin: password },
        ),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? 'Sign in failed. Try again.');
        setBusy(false);
        return;
      }
      const body = await res.json();
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(body));
      window.location.assign(ADMIN_URL);
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
      setBusy(false);
    }
  };

  return (
    <main className="auth">
      <aside className="auth-art" aria-hidden="false">
        <a className="auth-brand" href="/" aria-label="Andlay home">
          <svg width="44" height="44" viewBox="0 0 40 40" aria-hidden="true">
            <rect width="40" height="40" rx="9" fill="#FFC20E" />
            <rect x="7" y="8" width="26" height="22" rx="5" fill="#0B1F3A"/><rect x="10.5" y="11.5" width="19" height="9" rx="2.5" fill="#FFC20E"/><circle cx="13.5" cy="25" r="2.2" fill="#FFC20E"/><circle cx="26.5" cy="25" r="2.2" fill="#FFC20E"/><rect x="10" y="29" width="5" height="5" rx="1.5" fill="#0B1F3A"/><rect x="25" y="29" width="5" height="5" rx="1.5" fill="#0B1F3A"/>
          </svg>
          <span>Andlay</span>
        </a>
        <div className="auth-story">
          <img src="/photos/wheelchair-bus-stop.jpg" alt="A wheelchair user waiting at a bus stop as a bus arrives" />
          <h2>Every rider gets on.</h2>
          <p>Sign in to see your fleet, your stops and the riders who asked for a ramp.</p>
        </div>
      </aside>
      <section className="auth-panel">
        <a className="auth-back" href="/"><ArrowLeft size={20} aria-hidden="true" /> Back to overview</a>
        <form className="auth-form" onSubmit={submit} noValidate>
          <h1>Welcome back</h1>
          <p className="auth-lede">Sign in with your transit authority account.</p>
          <label htmlFor="email">Email or user ID</label>
          <div className="field">
            <User size={20} aria-hidden="true" />
            <input id="email" name="email" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <label htmlFor="password">Password or PIN</label>
          <div className="field">
            <Lock size={20} aria-hidden="true" />
            <input id="password" name="password" type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" className="eye" aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} onClick={() => setShow((v) => !v)}>
              {show ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
            </button>
          </div>
          <div className="auth-error" role="alert">{error}</div>
          <button type="submit" className="auth-submit" disabled={busy}>
            {busy ? 'Signing in…' : <>Sign in <ArrowRight size={20} aria-hidden="true" /></>}
          </button>
          <p className="auth-help">No account? Ask your transit authority administrator to create one. <a href="/privacy">Privacy</a></p>
        </form>
      </section>
    </main>
  );
}
