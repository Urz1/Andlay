import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAppServer } from '../app.js';
import { signAdminJwt, signAdminJwtWithPrivateKey } from '../auth.js';

const TEST_JWT_SECRET = 'phase1-test-jwt-secret-key';
const LEGACY_TOKEN = 'legacy-static-admin-token';

test('Phase 1 Dual-Token Auth: supports legacy static token, HS256 JWT city scope, and role RBAC', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-auth-phase1-'));
  const dataFilePath = path.join(tmpDir, 'state.json');
  const server = createAppServer({
    dataFilePath,
    adminToken: LEGACY_TOKEN,
    adminJwtSecret: TEST_JWT_SECRET,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Missing token -> 401
    const unauthRes = await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Blocked Driver',
        cityId: 'addis-central-spine',
        pin: '4321',
      }),
    });
    assert.equal(unauthRes.status, 401);

    // 2. Legacy static token still succeeds during Phase 1 migration
    const legacyRes = await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-token': LEGACY_TOKEN,
      },
      body: JSON.stringify({
        name: 'Legacy Token Driver',
        cityId: 'addis-central-spine',
        pin: '4321',
      }),
    });
    assert.equal(legacyRes.status, 201);

    // 3. City-scoped JWT (city_operator for addis-central-spine)
    const addisOperatorJwt = signAdminJwt(
      {
        sub: 'op-addis-1',
        role: 'city_operator',
        allowedCityIds: ['addis-central-spine'],
      },
      TEST_JWT_SECRET,
    );

    const addisAllowed = await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${addisOperatorJwt}`,
      },
      body: JSON.stringify({
        name: 'Addis JWT Driver',
        cityId: 'addis-central-spine',
        pin: '4321',
      }),
    });
    assert.equal(addisAllowed.status, 201);

    // Cross-jurisdiction attempt -> 403 Forbidden
    const crossCityBlocked = await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${addisOperatorJwt}`,
      },
      body: JSON.stringify({
        name: 'Helsinki Cross-Tenant Attempt',
        cityId: 'helsinki-central',
        pin: '4321',
      }),
    });
    assert.equal(crossCityBlocked.status, 403);

    // 4. OPD Auditor role: allowed to audit stops, blocked from managing drivers
    const opdJwt = signAdminJwt(
      {
        sub: 'auditor-1',
        role: 'opd_auditor',
        allowedCityIds: ['addis-piassa-corridor'],
      },
      TEST_JWT_SECRET,
    );

    const opdDriverBlocked = await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opdJwt}`,
      },
      body: JSON.stringify({
        name: 'OPD Driver Blocked',
        cityId: 'addis-piassa-corridor',
        pin: '4321',
      }),
    });
    assert.equal(opdDriverBlocked.status, 403);

    const packRes = await fetch(`${baseUrl}/v1/cities/addis-piassa-corridor/pack`);
    const piassaPack = (await packRes.json()) as { stops: Array<{ id: string }> };
    const targetStopId = piassaPack.stops[0]?.id;
    assert.ok(targetStopId);

    const opdStopAudit = await fetch(
      `${baseUrl}/v1/cities/addis-piassa-corridor/stops/${encodeURIComponent(targetStopId)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${opdJwt}`,
        },
        body: JSON.stringify({ curbRampSlopeOk: true, opdVerified: true }),
      },
    );
    assert.equal(opdStopAudit.status, 200);

    // 5. Expired JWT -> 401 Unauthorized
    const expiredJwt = signAdminJwt(
      {
        sub: 'expired-admin',
        role: 'super_admin',
      },
      TEST_JWT_SECRET,
      -10,
    );
    const expiredRes = await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${expiredJwt}`,
      },
      body: JSON.stringify({
        name: 'Expired Attempt',
        cityId: 'addis-central-spine',
        pin: '4321',
      }),
    });
    assert.equal(expiredRes.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 2 PKI/JWKS Auth: validates RS256/ES256 signatures, kid rotation, iss/aud, and country_admin boundaries', async () => {
  const { publicKey: rsaPubPem, privateKey: rsaPrivPem } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const { publicKey: ecPubKey, privateKey: ecPrivKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const ecPubJwk = ecPubKey.export({ format: 'jwk' }) as crypto.JsonWebKey;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-auth-phase2-'));
  const dataFilePath = path.join(tmpDir, 'state.json');
  const server = createAppServer({
    dataFilePath,
    adminJwksKeys: {
      'key-rs-1': rsaPubPem,
      'key-es-2': ecPubJwk,
    },
    adminJwtIssuer: 'https://auth.inclusivemobility.org',
    adminJwtAudience: 'inclusive-mobility-admin',
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. RS256 JWT scoped to countryCode 'ET' (country_admin)
    const etCountryJwt = signAdminJwtWithPrivateKey(
      {
        sub: 'country-admin-et',
        role: 'country_admin',
        allowedCountryCodes: ['ET'],
        iss: 'https://auth.inclusivemobility.org',
        aud: 'inclusive-mobility-admin',
      },
      rsaPrivPem,
      { alg: 'RS256', kid: 'key-rs-1' },
    );

    const etAllowed = await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${etCountryJwt}`,
      },
      body: JSON.stringify({
        name: 'Ethiopia Country Admin Driver',
        cityId: 'addis-central-spine',
        pin: '4321',
      }),
    });
    // Signature accepted (not 401), but country admins oversee and do not register drivers.
    assert.equal(etAllowed.status, 403);

    // Cross-border attempt (Finland 'FI') -> 403 Forbidden
    const fiBlocked = await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${etCountryJwt}`,
      },
      body: JSON.stringify({
        name: 'Helsinki Cross-Border Attempt',
        cityId: 'helsinki-central',
        pin: '4321',
      }),
    });
    assert.equal(fiBlocked.status, 403);

    // 2. Rotated ES256 JWK ('key-es-2') scoped to Helsinki ('helsinki-central')
    const fiCityJwt = signAdminJwtWithPrivateKey(
      {
        sub: 'city-op-fi',
        role: 'city_operator',
        allowedCityIds: ['helsinki-central'],
        iss: 'https://auth.inclusivemobility.org',
        aud: 'inclusive-mobility-admin',
      },
      ecPrivKey,
      { alg: 'ES256', kid: 'key-es-2' },
    );

    const fiAllowed = await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fiCityJwt}`,
      },
      body: JSON.stringify({
        name: 'Helsinki ES256 Operator Driver',
        cityId: 'helsinki-central',
        pin: '4321',
      }),
    });
    assert.equal(fiAllowed.status, 201);

    // 3. Unknown kid -> 401
    const unknownKidJwt = signAdminJwtWithPrivateKey(
      {
        sub: 'bad-kid',
        role: 'super_admin',
        iss: 'https://auth.inclusivemobility.org',
        aud: 'inclusive-mobility-admin',
      },
      rsaPrivPem,
      { alg: 'RS256', kid: 'revoked-key-999' },
    );
    const badKidRes = await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${unknownKidJwt}`,
      },
      body: JSON.stringify({
        name: 'Revoked Key Attempt',
        cityId: 'addis-central-spine',
        pin: '4321',
      }),
    });
    assert.equal(badKidRes.status, 401);

    // 4. Wrong issuer -> 401
    const wrongIssJwt = signAdminJwtWithPrivateKey(
      {
        sub: 'wrong-iss',
        role: 'super_admin',
        iss: 'https://untrusted.example.com',
        aud: 'inclusive-mobility-admin',
      },
      rsaPrivPem,
      { alg: 'RS256', kid: 'key-rs-1' },
    );
    const wrongIssRes = await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${wrongIssJwt}`,
      },
      body: JSON.stringify({
        name: 'Wrong Issuer Attempt',
        cityId: 'addis-central-spine',
        pin: '4321',
      }),
    });
    assert.equal(wrongIssRes.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 3 Scope Enforcement: GET /v1/admin/drivers, telemetry/summary, and /v1/admin/events SSE isolate by jurisdiction', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-auth-phase3-'));
  const dataFilePath = path.join(tmpDir, 'state.json');
  const server = createAppServer({
    dataFilePath,
    adminJwtSecret: TEST_JWT_SECRET,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const superJwt = signAdminJwt({ sub: 'super-1', role: 'super_admin' }, TEST_JWT_SECRET);
    const etJwt = signAdminJwt(
      { sub: 'et-op', role: 'country_admin', allowedCountryCodes: ['ET'] },
      TEST_JWT_SECRET,
    );

    // Seed one driver in ET and one in FI
    await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superJwt}` },
      body: JSON.stringify({ name: 'ET Driver', cityId: 'addis-central-spine', pin: '4321' }),
    });
    await fetch(`${baseUrl}/v1/admin/drivers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superJwt}` },
      body: JSON.stringify({ name: 'FI Driver', cityId: 'helsinki-central', pin: '4321' }),
    });

    // 1. Unauthenticated read endpoints -> 401
    assert.equal((await fetch(`${baseUrl}/v1/admin/drivers`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/v1/admin/telemetry/summary`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/v1/admin/events`)).status, 401);

    // 2. ET country_admin GET /v1/admin/drivers returns only ET drivers, and ?cityId=helsinki-central -> 403
    const etDriversRes = await fetch(`${baseUrl}/v1/admin/drivers`, {
      headers: { Authorization: `Bearer ${etJwt}` },
    });
    assert.equal(etDriversRes.status, 200);
    const etDriversBody = (await etDriversRes.json()) as {
      drivers: Array<{ cityId: string }>;
    };
    assert.ok(etDriversBody.drivers.length >= 1);
    assert.ok(etDriversBody.drivers.every((d) => d.cityId !== 'helsinki-central'));

    const fiDriversForbidden = await fetch(
      `${baseUrl}/v1/admin/drivers?cityId=helsinki-central`,
      { headers: { Authorization: `Bearer ${etJwt}` } },
    );
    assert.equal(fiDriversForbidden.status, 403);

    // 3. ET country_admin GET /v1/admin/telemetry/summary excludes FI tenants
    const telRes = await fetch(`${baseUrl}/v1/admin/telemetry/summary`, {
      headers: { Authorization: `Bearer ${etJwt}` },
    });
    assert.equal(telRes.status, 200);
    const telBody = (await telRes.json()) as {
      tenants: Array<{ cityId: string }>;
    };
    assert.ok(telBody.tenants.some((t) => t.cityId === 'addis-central-spine'));
    assert.ok(!telBody.tenants.some((t) => t.cityId === 'helsinki-central'));

    // 4. ET country_admin SSE stream receives ET hazards but NOT FI hazards
    const sseCtrl = new AbortController();
    const sseRes = await fetch(`${baseUrl}/v1/admin/events`, {
      headers: { Authorization: `Bearer ${etJwt}` },
      signal: sseCtrl.signal,
    });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();

    // Emit a FI hazard (must be filtered out) then an ET hazard (must arrive)
    await fetch(`${baseUrl}/v1/hazards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cityId: 'helsinki-central',
        category: 'broken_ramp',
        description: 'FI hazard should not leak to ET stream',
      }),
    });
    await fetch(`${baseUrl}/v1/hazards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cityId: 'addis-central-spine',
        category: 'blocked_sidewalk',
        description: 'ET hazard visible to ET admin',
      }),
    });

    let collected = '';
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && !collected.includes('ET hazard visible to ET admin')) {
      const { value, done } = await reader.read();
      if (done) break;
      collected += decoder.decode(value, { stream: true });
    }
    sseCtrl.abort();

    assert.ok(collected.includes('ET hazard visible to ET admin'));
    assert.ok(!collected.includes('FI hazard should not leak to ET stream'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 4 Completion: strictAdminJwt decommissions static tokens and fails closed without valid JWT', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-auth-phase4-'));
  const dataFilePath = path.join(tmpDir, 'state.json');

  // 1. Fail-closed when strictAdminJwt=true and no JWT verifier is configured
  const failClosedServer = createAppServer({
    dataFilePath,
    strictAdminJwt: true,
  });
  await new Promise<void>((resolve) => failClosedServer.listen(0, '127.0.0.1', () => resolve()));
  const fcAddr = failClosedServer.address();
  const fcPort = typeof fcAddr === 'object' && fcAddr ? fcAddr.port : 0;

  try {
    const res = await fetch(`http://127.0.0.1:${fcPort}/v1/admin/drivers`);
    assert.equal(res.status, 401);
  } finally {
    await new Promise<void>((resolve) => failClosedServer.close(() => resolve()));
  }

  // 2. Rejects legacy static IM_ADMIN_TOKEN even if passed, while accepting valid scoped JWT
  const strictServer = createAppServer({
    dataFilePath,
    adminToken: LEGACY_TOKEN,
    adminJwtSecret: TEST_JWT_SECRET,
    strictAdminJwt: true,
  });
  await new Promise<void>((resolve) => strictServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = strictServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const legacyRejected = await fetch(`${baseUrl}/v1/admin/drivers`, {
      headers: { 'x-admin-token': LEGACY_TOKEN },
    });
    assert.equal(legacyRejected.status, 401);

    const scopedJwt = signAdminJwt(
      { sub: 'strict-op', role: 'city_operator', allowedCityIds: ['addis-central-spine'] },
      TEST_JWT_SECRET,
    );
    const jwtAccepted = await fetch(`${baseUrl}/v1/admin/drivers`, {
      headers: { Authorization: `Bearer ${scopedJwt}` },
    });
    assert.equal(jwtAccepted.status, 200);
  } finally {
    await new Promise<void>((resolve) => strictServer.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
