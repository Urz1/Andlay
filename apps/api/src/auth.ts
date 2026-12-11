import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export type AdminRole =
  | 'super_admin'
  | 'country_admin'
  | 'region_admin'
  | 'city_operator'
  | 'opd_auditor';

export type AdminAction =
  | 'audit_stop'
  | 'verify_hazard'
  | 'manage_driver'
  | 'manage_vehicle'
  | 'verify_vehicle'
  | 'issue_voucher';

export interface AdminAuthClaims {
  sub: string;
  role: AdminRole;
  allowedCityIds?: string[];
  allowedCountryCodes?: string[];
  allowedSubdivisionIds?: string[];
  authMethod: 'jwt' | 'legacy_static' | 'dev_open';
}

export interface AdminAuthConfig {
  staticToken?: string;
  jwtSecret?: string;
  publicKeyPem?: string;
  jwksKeys?: Record<string, string | crypto.JsonWebKey>;
  expectedIssuer?: string;
  expectedAudience?: string;
  strictJwtOnly?: boolean;
  revokedKeyIds?: ReadonlySet<string>;
  revokedSubjects?: ReadonlySet<string>;
}

const VALID_ROLES = new Set<AdminRole>([
  'super_admin',
  'country_admin',
  'region_admin',
  'city_operator',
  'opd_auditor',
]);

function base64UrlEncode(buf: Buffer | string): string {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/**
 * Signs an HS256 JWT containing admin role and city/country scope claims.
 */
export function signAdminJwt(
  claims: Omit<AdminAuthClaims, 'authMethod'>,
  secret: string,
  ttlSeconds = 3600,
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      ...claims,
      iat: now,
      exp: now + ttlSeconds,
    }),
  );
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`${header}.${payload}`).digest(),
  );
  return `${header}.${payload}.${sig}`;
}

/**
 * Phase 2 PKI Signer: Signs an RS256 or ES256 JWT using an asymmetric private key.
 */
export function signAdminJwtWithPrivateKey(
  claims: Omit<AdminAuthClaims, 'authMethod'> & { iss?: string; aud?: string },
  privateKeyPem: string | crypto.KeyObject,
  options: { alg: 'RS256' | 'ES256'; kid?: string; ttlSeconds?: number } = { alg: 'RS256' },
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(
    JSON.stringify({
      alg: options.alg,
      typ: 'JWT',
      ...(options.kid ? { kid: options.kid } : {}),
    }),
  );
  const payload = base64UrlEncode(
    JSON.stringify({
      ...claims,
      iat: now,
      exp: now + (options.ttlSeconds ?? 3600),
    }),
  );
  const signingInput = Buffer.from(`${header}.${payload}`);
  const signingKey =
    typeof privateKeyPem === 'string'
      ? crypto.createPrivateKey(privateKeyPem)
      : privateKeyPem;
  const sigBuf =
    options.alg === 'ES256'
      ? crypto.sign('sha256', signingInput, {
          key: signingKey,
          dsaEncoding: 'ieee-p1363',
        })
      : crypto.sign('RSA-SHA256', signingInput, signingKey);
  return `${header}.${payload}.${base64UrlEncode(sigBuf)}`;
}

function resolvePublicKey(
  kid: string | undefined,
  config: AdminAuthConfig,
): crypto.KeyObject | null {
  if (kid && config.jwksKeys && kid in config.jwksKeys) {
    const entry = config.jwksKeys[kid];
    return typeof entry === 'string'
      ? crypto.createPublicKey(entry)
      : crypto.createPublicKey({ key: entry as crypto.JsonWebKey, format: 'jwk' });
  }
  if (!kid && config.publicKeyPem) {
    return crypto.createPublicKey(config.publicKeyPem);
  }
  if (kid && config.jwksKeys) {
    // Explicit kid provided that is not in JWKS -> reject rotated/unknown key
    return null;
  }
  if (config.publicKeyPem) {
    return crypto.createPublicKey(config.publicKeyPem);
  }
  return null;
}

/**
 * Verifies HS256, RS256, or ES256 JWTs and validates role, scope, exp, nbf, iss, and aud.
 */
export function verifyAdminJwt(
  token: string,
  secretOrConfig: string | AdminAuthConfig,
): AdminAuthClaims | null {
  const config: AdminAuthConfig =
    typeof secretOrConfig === 'string' ? { jwtSecret: secretOrConfig } : secretOrConfig;

  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };

    if (header.kid && config.revokedKeyIds?.has(header.kid)) {
      return null;
    }

    const signingInput = `${headerB64}.${payloadB64}`;
    let signatureValid = false;

    if (header.alg === 'HS256') {
      if (!config.jwtSecret) return null;
      const expectedSig = base64UrlEncode(
        crypto.createHmac('sha256', config.jwtSecret).update(signingInput).digest(),
      );
      signatureValid = timingSafeEqualStr(sigB64, expectedSig);
    } else if (header.alg === 'RS256' || header.alg === 'ES256') {
      const keyObj = resolvePublicKey(header.kid, config);
      if (!keyObj) return null;
      const sigBuf = base64UrlDecode(sigB64);
      signatureValid =
        header.alg === 'ES256'
          ? crypto.verify(
              'sha256',
              Buffer.from(signingInput),
              { key: keyObj, dsaEncoding: 'ieee-p1363' },
              sigBuf,
            )
          : crypto.verify('RSA-SHA256', Buffer.from(signingInput), keyObj, sigBuf);
    } else {
      return null;
    }

    if (!signatureValid) return null;

    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
      sub?: unknown;
      role?: unknown;
      allowedCityIds?: unknown;
      allowedCountryCodes?: unknown;
      allowedSubdivisionIds?: unknown;
      exp?: unknown;
      nbf?: unknown;
      iss?: unknown;
      aud?: unknown;
    };

    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp === 'number' && payload.exp <= now) return null;
    if (typeof payload.nbf === 'number' && payload.nbf > now) return null;
    if (config.expectedIssuer && payload.iss !== config.expectedIssuer) return null;
    if (config.expectedAudience) {
      const audOk =
        payload.aud === config.expectedAudience ||
        (Array.isArray(payload.aud) && payload.aud.includes(config.expectedAudience));
      if (!audOk) return null;
    }
    if (typeof payload.sub !== 'string' || !payload.sub.trim()) return null;
    if (config.revokedSubjects?.has(payload.sub)) return null;
    if (typeof payload.role !== 'string' || !VALID_ROLES.has(payload.role as AdminRole)) {
      return null;
    }

    return {
      sub: payload.sub,
      role: payload.role as AdminRole,
      allowedCityIds: Array.isArray(payload.allowedCityIds)
        ? payload.allowedCityIds.filter((x): x is string => typeof x === 'string')
        : undefined,
      allowedCountryCodes: Array.isArray(payload.allowedCountryCodes)
        ? payload.allowedCountryCodes.filter((x): x is string => typeof x === 'string')
        : undefined,
      allowedSubdivisionIds: Array.isArray(payload.allowedSubdivisionIds)
        ? payload.allowedSubdivisionIds.filter((x): x is string => typeof x === 'string')
        : undefined,
      authMethod: 'jwt',
    };
  } catch {
    return null;
  }
}

function extractAdminToken(req: IncomingMessage): string | null {
  const xAdmin = req.headers['x-admin-token'];
  if (typeof xAdmin === 'string' && xAdmin.trim()) {
    return xAdmin.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const val = auth.slice(7).trim();
    if (val) return val;
  }
  return null;
}

/**
 * Phase 1 + Phase 2 Dual-Support Auth:
 * Accepts asymmetric PKI JWTs (RS256/ES256 via PEM or JWKS kid), HS256 JWTs,
 * or the legacy static IM_ADMIN_TOKEN during migration.
 */
export function resolveAdminAuth(
  req: IncomingMessage,
  config: AdminAuthConfig,
): AdminAuthClaims | null {
  const { staticToken, jwtSecret, publicKeyPem, jwksKeys, strictJwtOnly } = config;
  const hasJwtVerifier = Boolean(
    jwtSecret || publicKeyPem || (jwksKeys && Object.keys(jwksKeys).length > 0),
  );
  const token = extractAdminToken(req);

  if (strictJwtOnly) {
    // Phase 4: Fail-closed — legacy static tokens and open dev fallback are disabled.
    if (!hasJwtVerifier || !token || token.split('.').length !== 3) {
      return null;
    }
    return verifyAdminJwt(token, config);
  }

  if (!staticToken && !hasJwtVerifier) {
    if (token && token.split('.').length === 3) {
      return null;
    }
    return {
      sub: 'local-dev',
      role: 'super_admin',
      authMethod: 'dev_open',
    };
  }

  if (!token) return null;

  if (hasJwtVerifier && token.split('.').length === 3) {
    return verifyAdminJwt(token, config);
  }

  if (staticToken && timingSafeEqualStr(token, staticToken)) {
    return {
      sub: 'legacy-static-admin',
      role: 'super_admin',
      authMethod: 'legacy_static',
    };
  }

  return null;
}

export function isCityAllowedForClaims(
  claims: AdminAuthClaims,
  cityId: string,
  countryCode?: string,
  subdivisionId?: string,
): boolean {
  if (claims.role === 'super_admin') return true;
  if (claims.allowedCityIds?.includes(cityId)) return true;
  if (
    claims.role === 'country_admin' &&
    countryCode &&
    claims.allowedCountryCodes?.includes(countryCode.toUpperCase())
  ) {
    return true;
  }
  if (
    claims.role === 'region_admin' &&
    subdivisionId &&
    claims.allowedSubdivisionIds?.includes(subdivisionId)
  ) {
    return true;
  }
  return false;
}

/**
 * Role → action matrix. OPD auditors verify; region and city operators register drivers and
 * vehicles; UN and country admins oversee.
 * Vehicle accessibility verification is deliberately limited to OPD auditors
 * (and the super admin) so operators cannot self-certify ramps.
 */
export function canPerformAdminAction(
  claims: AdminAuthClaims,
  action: AdminAction,
): boolean {
  // Drivers and vehicles are registered by the level that runs them day to day:
  // region and city operators. UN and country admins oversee, they do not register them.
  // Signed-in people are held to this rule. The legacy static token and dev-open mode are
  // machine and development paths (seed and replay scripts), so they keep their old reach.
  if ((action === 'manage_driver' || action === 'manage_vehicle') && claims.authMethod === 'jwt') {
    return claims.role === 'region_admin' || claims.role === 'city_operator';
  }
  if (claims.role === 'super_admin') return true;
  if (action === 'verify_vehicle') return claims.role === 'opd_auditor';
  if (
    claims.role === 'country_admin' ||
    claims.role === 'region_admin' ||
    claims.role === 'city_operator'
  ) {
    return true;
  }
  return action === 'audit_stop' || action === 'verify_hazard';
}

const DRIVER_TOKEN_TTL_MS = 12 * 60 * 60_000;

/** Short-lived, HMAC-signed proof that a driver signed in with their PIN. */
export function signDriverToken(driverId: string, secret: string, ttlMs = DRIVER_TOKEN_TTL_MS): string {
  const body = Buffer.from(`${driverId}|${Date.now() + ttlMs}`).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

/** Returns the driverId the token was issued to, or null when it is forged or expired. */
export function verifyDriverToken(token: string | undefined, secret: string): string | null {
  if (!token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const [driverId, exp] = Buffer.from(body, 'base64url').toString().split('|');
  if (!driverId || !Number.isFinite(Number(exp)) || Number(exp) < Date.now()) return null;
  return driverId;
}
