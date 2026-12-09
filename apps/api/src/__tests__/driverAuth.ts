import { signDriverToken } from '../auth.js';

/**
 * Test helper: signs driver position posts the way a signed-in driver app would, unless the
 * request already carries its own Authorization header (so 401 paths can still be tested).
 */
export function installDriverAuth(secret = 'im-dev-session-secret'): void {
  const globalAny = globalThis as unknown as { __imDriverAuth?: string; fetch: typeof fetch };
  if (globalAny.__imDriverAuth === secret) return;
  const baseFetch = globalAny.__imDriverAuth ? (globalAny as any).__imBaseFetch : globalAny.fetch;
  (globalAny as any).__imBaseFetch = baseFetch;
  globalAny.__imDriverAuth = secret;
  globalAny.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/v1/drivers/position') && typeof init?.body === 'string') {
      const headers = new Headers(init.headers);
      if (!headers.has('Authorization')) {
        try {
          const { driverId } = JSON.parse(init.body) as { driverId?: string };
          if (driverId) headers.set('Authorization', `Bearer ${signDriverToken(driverId, secret)}`);
        } catch {
          // leave malformed bodies untouched
        }
      }
      return baseFetch(input, { ...init, headers });
    }
    return baseFetch(input, init);
  }) as typeof fetch;
}
