import { useState, type FormEvent } from 'react';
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
    <main className="login-page">
      <div className="login-wrap">
        <a className="back-link" href="/">← Back to overview</a>
        <h1>Log in</h1>
        <form className="login-form" onSubmit={submit} noValidate>
          <label htmlFor="email">Email or user ID</label>
          <input id="email" name="email" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} />
          <label htmlFor="password">Password or PIN</label>
          <div className="pw-row">
            <input id="password" name="password" type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" className="pw-toggle" aria-pressed={show} onClick={() => setShow((v) => !v)}>
              {show ? 'Hide' : 'Show'}
            </button>
          </div>
          <div className="form-error" role="alert">{error}</div>
          <button type="submit" className="notify-btn" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    </main>
  );
}
