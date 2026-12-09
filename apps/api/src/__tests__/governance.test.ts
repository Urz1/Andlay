import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAppServer } from '../app.js';

const TEST_JWT_SECRET = 'governance-test-jwt-secret-key';

test('3-Tier Governance: login, country registration, country-scoped place search, and regional operator RBAC', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-governance-'));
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
    // 1. Invalid PIN -> 401
    const badLoginRes = await fetch(`${baseUrl}/v1/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'UN-SUPER-01', pin: '0000' }),
    });
    assert.equal(badLoginRes.status, 401);

    // 2. Super Admin login (UN-SUPER-01 / 9999)
    const superLoginRes = await fetch(`${baseUrl}/v1/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'UN-SUPER-01', pin: '9999' }),
    });
    assert.equal(superLoginRes.status, 200);
    const superSession = (await superLoginRes.json()) as {
      token: string;
      user: { role: string };
    };
    assert.equal(superSession.user.role, 'super_admin');

    // 3. Super Admin lists global country benchmarks & registers a new country (Japan)
    const globalListRes = await fetch(`${baseUrl}/v1/admin/governance/countries`, {
      headers: { Authorization: `Bearer ${superSession.token}` },
    });
    assert.equal(globalListRes.status, 200);
    const globalList = (await globalListRes.json()) as {
      countries: Array<{ countryCode: string }>;
    };
    assert.ok(globalList.countries.some((c) => c.countryCode === 'US'));
    assert.ok(globalList.countries.some((c) => c.countryCode === 'ET'));

    const regCountryRes = await fetch(`${baseUrl}/v1/admin/governance/countries`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superSession.token}`,
      },
      body: JSON.stringify({
        countryCode: 'JP',
        countryName: 'Japan',
        currency: 'JPY',
        distanceUnit: 'km',
        authorityName: 'MLIT Universal Design Bureau',
        adminName: 'Tokyo National Coordinator',
        adminUserId: 'JP-ADMIN-01',
        adminPin: '5678',
      }),
    });
    assert.equal(regCountryRes.status, 201);

    // 4. Country Admin login (US-ADMIN-01 / 4321)
    const usLoginRes = await fetch(`${baseUrl}/v1/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'US-ADMIN-01', pin: '4321' }),
    });
    assert.equal(usLoginRes.status, 200);
    const usSession = (await usLoginRes.json()) as {
      token: string;
      user: { role: string; allowedCountryCodes: string[] };
    };
    assert.equal(usSession.user.role, 'country_admin');
    assert.deepEqual(usSession.user.allowedCountryCodes, ['US']);

    // Country Admin cannot register another country -> 403
    const forbiddenCountryRes = await fetch(`${baseUrl}/v1/admin/governance/countries`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${usSession.token}`,
      },
      body: JSON.stringify({
        countryCode: 'CA',
        countryName: 'Canada',
        currency: 'CAD',
        distanceUnit: 'km',
        authorityName: 'Transport Canada',
        adminName: 'Ottawa Coordinator',
        adminUserId: 'CA-ADMIN-01',
        adminPin: '4321',
      }),
    });
    assert.equal(forbiddenCountryRes.status, 403);

    // 5. Country-scoped place search: US-ADMIN-01 sees Austin (US), and even if ?countryCode=ET is passed, server enforces US scope
    const usPlacesRes = await fetch(
      `${baseUrl}/v1/admin/governance/country-places?q=Austin`,
      { headers: { Authorization: `Bearer ${usSession.token}` } },
    );
    assert.equal(usPlacesRes.status, 200);
    const usPlaces = (await usPlacesRes.json()) as {
      countryCode: string;
      places: Array<{ name: string; regionOrState: string }>;
    };
    assert.equal(usPlaces.countryCode, 'US');
    assert.ok(usPlaces.places.some((p) => p.name === 'Austin' && p.regionOrState === 'Texas'));

    const etQueryByUsRes = await fetch(
      `${baseUrl}/v1/admin/governance/country-places?countryCode=ET&q=Addis`,
      { headers: { Authorization: `Bearer ${usSession.token}` } },
    );
    assert.equal(etQueryByUsRes.status, 200);
    const etQueryByUs = (await etQueryByUsRes.json()) as {
      countryCode: string;
      places: Array<{ cityName: string }>;
    };
    assert.equal(etQueryByUs.countryCode, 'US');
    assert.equal(etQueryByUs.places.length, 0);

    // 6. US-ADMIN-01 registers Austin, TX + operator
    const regRegionRes = await fetch(`${baseUrl}/v1/admin/governance/regions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${usSession.token}`,
      },
      body: JSON.stringify({
        countryCode: 'US',
        cityName: 'Austin',
        lat: 30.2672,
        lon: -97.7431,
        operatorName: 'Austin CapMetro Operator',
        operatorPin: '4321',
        operatorRole: 'city_operator',
      }),
    });
    assert.equal(regRegionRes.status, 201);
    const regRegion = (await regRegionRes.json()) as {
      city: { id: string; countryCode: string };
      operator: { userId: string; pin: string };
    };
    assert.equal(regRegion.city.countryCode, 'US');
    assert.ok(regRegion.operator.userId.startsWith('US-AUSTI-OP'));

    // /v1/cities with US-ADMIN-01 JWT only returns US cities (including Austin, no Addis)
    const usCitiesRes = await fetch(`${baseUrl}/v1/cities`, {
      headers: { Authorization: `Bearer ${usSession.token}` },
    });
    assert.equal(usCitiesRes.status, 200);
    const usCities = (await usCitiesRes.json()) as Array<{ id: string; countryCode?: string }>;
    assert.ok(usCities.length >= 1);
    assert.ok(usCities.every((c) => c.countryCode === 'US'));
    assert.ok(usCities.some((c) => c.id === regRegion.city.id));

    // 7. Newly created city_operator logs in & is locked to Austin only
    const austinLoginRes = await fetch(`${baseUrl}/v1/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: regRegion.operator.userId, pin: '4321' }),
    });
    assert.equal(austinLoginRes.status, 200);
    const austinSession = (await austinLoginRes.json()) as {
      token: string;
      user: { role: string; allowedCityIds: string[] };
    };
    assert.equal(austinSession.user.role, 'city_operator');
    assert.deepEqual(austinSession.user.allowedCityIds, [regRegion.city.id]);

    const austinCitiesRes = await fetch(`${baseUrl}/v1/cities`, {
      headers: { Authorization: `Bearer ${austinSession.token}` },
    });
    assert.equal(austinCitiesRes.status, 200);
    const austinCities = (await austinCitiesRes.json()) as Array<{ id: string }>;
    assert.deepEqual(
      austinCities.map((c) => c.id),
      [regRegion.city.id],
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
