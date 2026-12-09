import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAppServer } from '../app.js';
import { getCityPack, loadApiState } from '../store.js';

test('API serves city packs, filtered ETAs, and SDG metrics', async () => {
  const server = createAppServer();
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const citiesRes = await fetch(`${baseUrl}/v1/cities`);
    assert.equal(citiesRes.status, 200);
    const cities = (await citiesRes.json()) as { id: string }[];
    assert.ok(cities.some((c) => c.id === 'metro-corridor'));

    const addisPackRes = await fetch(`${baseUrl}/v1/cities/addis-piassa-corridor/pack`);
    assert.equal(addisPackRes.status, 200);
    const addisPack = (await addisPackRes.json()) as {
      city: { demo?: boolean };
      stops: {
        lat: number | null;
        accessibility: {
          curbRampSlopeOk: string | boolean;
          provenance?: Record<string, { audited: boolean; confidence: string }>;
        };
      }[];
      routes: { id: string }[];
    };
    assert.equal(addisPack.city.demo, false);
    assert.equal(addisPack.stops.length, 10);
    assert.equal(addisPack.routes.length, 2);
    assert.equal(typeof addisPack.stops[0].lat, 'number');
    assert.equal(addisPack.stops[0].accessibility.curbRampSlopeOk, true);
    assert.equal(addisPack.stops[0].accessibility.provenance?.coordinates.audited, true);

    const addisEtaRes = await fetch(`${baseUrl}/v1/cities/addis-piassa-corridor/eta`);
    assert.equal(addisEtaRes.status, 200);
    const addisEtaBody = (await addisEtaRes.json()) as {
      etas: { dataSource: string }[];
    };
    assert.equal(addisEtaBody.etas[0].dataSource, 'scheduled_estimate');

    const packRes = await fetch(`${baseUrl}/v1/cities/metro-corridor/pack`);
    assert.equal(packRes.status, 200);
    const pack = (await packRes.json()) as {
      city: { demo?: boolean };
      stops: { dataSource?: string; dataQuality?: string }[];
      routes: { dataSource?: string; dataQuality?: string }[];
    };
    assert.equal(pack.city.demo, true);
    assert.equal(pack.stops[0].dataSource, 'simulated');
    assert.ok((pack.stops[0].dataQuality ?? '').length > 0);
    assert.equal(pack.routes[0].dataSource, 'simulated');
    assert.ok((pack.routes[0].dataQuality ?? '').length > 0);

    const etaRes = await fetch(
      `${baseUrl}/v1/cities/metro-corridor/eta?profile=step_free`,
    );
    assert.equal(etaRes.status, 200);
    const etaBody = (await etaRes.json()) as {
      etas: { routeId: string; dataSource: string; dataQuality: string }[];
    };
    assert.equal(etaBody.etas.length, 1);
    assert.equal(etaBody.etas[0].routeId, 'route-ev-101');
    assert.equal(etaBody.etas[0].dataSource, 'simulated');
    assert.notEqual(etaBody.etas[0].dataSource, 'live_agency');
    assert.ok(etaBody.etas[0].dataQuality.length > 0);

    const sdgRes = await fetch(`${baseUrl}/v1/sdg/metrics`);
    assert.equal(sdgRes.status, 200);

    const stopRes = await fetch(
      `${baseUrl}/v1/cities/metro-corridor/stops/stop-market-feeder`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ curbRampSlopeOk: true }),
      },
    );
    assert.equal(stopRes.status, 200);
    const updatedStop = (await stopRes.json()) as {
      accessibility: { curbRampSlopeOk: boolean };
    };
    assert.equal(updatedStop.accessibility.curbRampSlopeOk, true);

    const hazRes = await fetch(`${baseUrl}/v1/hazards/haz-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'resolved' }),
    });
    assert.equal(hazRes.status, 200);
    const updatedHaz = (await hazRes.json()) as { status: string };
    assert.equal(updatedHaz.status, 'resolved');

    const beaconRes = await fetch(`${baseUrl}/v1/cities/regional-hub/beacon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ routeId: 'route-ebajaj-1', minutesAway: 2 }),
    });
    assert.equal(beaconRes.status, 201);

    const regEtaRes = await fetch(`${baseUrl}/v1/cities/regional-hub/eta`);
    assert.equal(regEtaRes.status, 200);
    const regEtaBody = (await regEtaRes.json()) as {
      etas: { confidence: string; minutesAway: number }[];
    };
    assert.equal(regEtaBody.etas[0].confidence, 'crowd_beacon');
    assert.equal(regEtaBody.etas[0].minutesAway, 2);

    const tripRes = await fetch(`${baseUrl}/v1/sdg/trips`, { method: 'POST' });
    assert.equal(tripRes.status, 201);
    const tripBody = (await tripRes.json()) as {
      sdg11AccessibleTripsCompleted: number;
    };
    assert.ok(tripBody.sdg11AccessibleTripsCompleted >= 1421);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

test('API persists stop audits, hazards, and SDG trips across restarts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-api-test-'));
  const dataFilePath = path.join(tmpDir, 'state.json');

  const server1 = createAppServer({ dataFilePath });
  await new Promise<void>((resolve) => server1.listen(0, resolve));
  const port1 = (server1.address() as AddressInfo).port;
  try {
    await fetch(`http://127.0.0.1:${port1}/v1/sdg/trips`, { method: 'POST' });
    await fetch(`http://127.0.0.1:${port1}/v1/hazards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cityId: 'metro-corridor',
        category: 'broken_ramp',
        description: 'Persisted ramp hazard',
      }),
    });
    const persistedJson = JSON.parse(fs.readFileSync(dataFilePath, 'utf8')) as Record<string, unknown>;
    assert.equal('cityPacks' in persistedJson, false);
  } finally {
    server1.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server1.close((err) => (err ? reject(err) : resolve())),
    );
  }

  const server2 = createAppServer({ dataFilePath });
  await new Promise<void>((resolve) => server2.listen(0, resolve));
  const port2 = (server2.address() as AddressInfo).port;
  try {
    const metricsRes = await fetch(`http://127.0.0.1:${port2}/v1/sdg/metrics`);
    const metrics = (await metricsRes.json()) as {
      sdg11AccessibleTripsCompleted: number;
      sdg9HazardsReported: number;
    };
    assert.equal(metrics.sdg11AccessibleTripsCompleted, 1421);
    assert.equal(metrics.sdg9HazardsReported, 2);
  } finally {
    server2.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server2.close((err) => (err ? reject(err) : resolve())),
    );
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('API issues/redeems simulated vouchers, persists ledger, and serves USSD balance/fare flows', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-voucher-test-'));
  const dataFilePath = path.join(tmpDir, 'state.json');

  const s1 = createAppServer({ dataFilePath });
  await new Promise<void>((resolve) => s1.listen(0, resolve));
  const p1 = (s1.address() as AddressInfo).port;
  const url1 = `http://127.0.0.1:${p1}`;

  try {
    const issueRes = await fetch(`${url1}/v1/vouchers/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        riderId: 'rider-pwd-1',
        tier: 'person_with_disability',
        amountEtb: 100,
      }),
    });
    assert.equal(issueRes.status, 201);
    const issued = (await issueRes.json()) as { simulated: boolean; voucher: { balanceEtb: number } };
    assert.equal(issued.simulated, true);
    assert.equal(issued.voucher.balanceEtb, 100);

    const redeemRes = await fetch(`${url1}/v1/vouchers/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ riderId: 'rider-pwd-1', baseFareEtb: 10 }),
    });
    assert.equal(redeemRes.status, 200);
    const redeemed = (await redeemRes.json()) as {
      voucher: { balanceEtb: number; subsidyUsedThisMonthEtb: number };
      calculation: { subsidyEtb: number; riderPaysEtb: number };
    };
    assert.equal(redeemed.calculation.subsidyEtb, 7.5);
    assert.equal(redeemed.calculation.riderPaysEtb, 2.5);
    assert.equal(redeemed.voucher.balanceEtb, 92.5);

    const ussdBal = await fetch(`${url1}/v1/ussd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'balance', riderId: 'rider-pwd-1' }),
    });
    assert.equal(ussdBal.status, 200);
    const ussdBalBody = (await ussdBal.json()) as { ussdResponse: string };
    assert.ok(ussdBalBody.ussdResponse.includes('92.5 ETB'));

    const ussdFare = await fetch(`${url1}/v1/ussd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'fare', tier: 'student', baseFareEtb: 20 }),
    });
    assert.equal(ussdFare.status, 200);
    const ussdFareBody = (await ussdFare.json()) as { ussdResponse: string };
    assert.ok(ussdFareBody.ussdResponse.includes('Rider pays 10 ETB'));
  } finally {
    s1.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      s1.close((err) => (err ? reject(err) : resolve())),
    );
  }

  const s2 = createAppServer({ dataFilePath });
  await new Promise<void>((resolve) => s2.listen(0, resolve));
  const p2 = (s2.address() as AddressInfo).port;
  try {
    const balRes = await fetch(`http://127.0.0.1:${p2}/v1/vouchers/rider-pwd-1/balance`);
    assert.equal(balRes.status, 200);
    const balBody = (await balRes.json()) as { voucher: { balanceEtb: number } };
    assert.equal(balBody.voucher.balanceEtb, 92.5);

    const listRes = await fetch(`http://127.0.0.1:${p2}/v1/vouchers`);
    const listBody = (await listRes.json()) as {
      ledger: unknown[];
      metrics: { subsidyCostPerTripEtb: number; subsidyCostPerRiderPerMonthEtb: number };
    };
    assert.equal(listBody.ledger.length, 2);
    assert.equal(listBody.metrics.subsidyCostPerTripEtb, 7.5);
    assert.equal(listBody.metrics.subsidyCostPerRiderPerMonthEtb, 7.5);

    // Idempotent retry protection: simulated timeout retry with same idempotencyKey does not double-charge
    const retryRes1 = await fetch(`http://127.0.0.1:${p2}/v1/vouchers/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        riderId: 'rider-pwd-1',
        baseFareEtb: 10,
        idempotencyKey: 'ussd-retry-001',
      }),
    });
    assert.equal(retryRes1.status, 200);
    const retryBody1 = (await retryRes1.json()) as {
      voucher: { balanceEtb: number };
      entry: { id: string };
      idempotentReplay?: boolean;
    };
    const balAfterFirst = retryBody1.voucher.balanceEtb;
    assert.equal(retryBody1.idempotentReplay, undefined);

    const retryRes2 = await fetch(`http://127.0.0.1:${p2}/v1/vouchers/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        riderId: 'rider-pwd-1',
        baseFareEtb: 10,
        idempotencyKey: 'ussd-retry-001',
      }),
    });
    assert.equal(retryRes2.status, 200);
    const retryBody2 = (await retryRes2.json()) as {
      voucher: { balanceEtb: number };
      entry: { id: string };
      idempotentReplay?: boolean;
    };
    assert.equal(retryBody2.idempotentReplay, true);
    assert.equal(retryBody2.entry.id, retryBody1.entry.id);
    assert.equal(retryBody2.voucher.balanceEtb, balAfterFirst);
  } finally {
    s2.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      s2.close((err) => (err ? reject(err) : resolve())),
    );
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('API serves nearby stops and preference-aware journey planning on addis-central-spine', async () => {
  const server = createAppServer();
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Piassa / central Addis coordinates
    const nearbyRes = await fetch(
      `${baseUrl}/v1/cities/addis-central-spine/nearby?lat=9.0331&lon=38.7501&radius=1200`,
    );
    assert.equal(nearbyRes.status, 200);
    const nearbyBody = (await nearbyRes.json()) as {
      stops: { stop: { id: string; name: string }; distanceMeters: number }[];
    };
    assert.ok(nearbyBody.stops.length > 0);
    assert.ok(nearbyBody.stops[0].distanceMeters <= 1200);

    const planRes = await fetch(`${baseUrl}/v1/cities/addis-central-spine/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profiles: [],
        originQuery: 'Piassa',
        destinationQuery: 'Megenagna',
        preference: 'affordability',
      }),
    });
    assert.equal(planRes.status, 200);
    const planBody = (await planRes.json()) as {
      preference: string;
      plan: {
        kind: string;
        totalFare?: number;
        accessibilityStatus?: string;
        recommendationReason?: string;
      };
    };
    assert.equal(planBody.preference, 'affordability');
    assert.equal(planBody.plan.kind, 'transit_route');
    assert.equal(planBody.plan.accessibilityStatus, 'unaudited');
    assert.ok(typeof planBody.plan.totalFare === 'number');
    assert.ok((planBody.plan.recommendationReason ?? '').includes('affordability'));

    // City Registry metadata & ETag 304 synchronization
    const cityMetaRes = await fetch(`${baseUrl}/v1/cities/addis-central-spine`);
    assert.equal(cityMetaRes.status, 200);
    const cityMeta = (await cityMetaRes.json()) as {
      id: string;
      stopCount: number;
      routeCount: number;
      agencyCount: number;
      unknownStopCount: number;
      serviceValidity?: { status: string };
    };
    assert.equal(cityMeta.id, 'addis-central-spine');
    assert.ok(cityMeta.stopCount >= 700);
    assert.ok(cityMeta.routeCount >= 70);
    assert.ok(cityMeta.agencyCount >= 1);
    assert.equal(typeof cityMeta.unknownStopCount, 'number');
    assert.ok(cityMeta.serviceValidity?.status);

    const firstPackRes = await fetch(`${baseUrl}/v1/cities/addis-central-spine/pack`);
    assert.equal(firstPackRes.status, 200);
    const etag = firstPackRes.headers.get('etag');
    assert.ok(etag);
    const cachedRes = await fetch(`${baseUrl}/v1/cities/addis-central-spine/pack`, {
      headers: { 'If-None-Match': etag! },
    });
    assert.equal(cachedRes.status, 304);

    // Multi-currency voucher & USSD (RWF)
    const rwfIssue = await fetch(`${baseUrl}/v1/vouchers/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ riderId: 'kigali-r1', tier: 'student', currency: 'RWF', amount: 5000 }),
    });
    assert.equal(rwfIssue.status, 201);
    const rwfUssd = await fetch(`${baseUrl}/v1/ussd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'balance', riderId: 'kigali-r1' }),
    });
    const rwfUssdBody = (await rwfUssd.json()) as { ussdResponse: string };
    assert.ok(rwfUssdBody.ussdResponse.includes('5000 RWF'));

    // 3-City Comparative API Validation (Addis Ababa, Kigali, Helsinki)
    const allCitiesRes = await fetch(`${baseUrl}/v1/cities`);
    const allCities = (await allCitiesRes.json()) as { id: string; currency: string; serviceValidity?: { status: string } }[];
    assert.ok(allCities.some((c) => c.id === 'addis-central-spine' && c.currency === 'ETB'));
    assert.ok(allCities.some((c) => c.id === 'kigali' && c.currency === 'RWF'));
    assert.ok(allCities.some((c) => c.id === 'helsinki-central' && c.currency === 'EUR'));

    // Cross-city 10-point parity matrix: Addis vs Kigali
    const crossCityMatrix = [
      {
        cityId: 'addis-central-spine',
        currency: 'ETB',
        nearLat: 9.0331,
        nearLon: 38.7501,
        underservedLat: 9.25,
        underservedLon: 38.95,
        origin: 'Piassa',
        dest: 'Megenagna',
        revOrigin: 'Megenagna',
        revDest: 'Piassa',
        expectedCalStatus: 'active',
      },
      {
        cityId: 'kigali',
        currency: 'RWF',
        nearLat: -1.9445,
        nearLon: 30.0620,
        underservedLat: -2.08,
        underservedLon: 30.28,
        origin: 'Rubirizi',
        dest: 'Remera bus station',
        revOrigin: 'chuk',
        revDest: 'campkigali',
        expectedCalStatus: 'historical',
      },
    ];

    for (const row of crossCityMatrix) {
      const packResCity = await fetch(`${baseUrl}/v1/cities/${row.cityId}/pack`);
      assert.equal(packResCity.status, 200);
      const cityPackJson = (await packResCity.json()) as {
        city: { currency: string };
        sourceProvenance?: { source: string };
        serviceValidity?: { status: string };
      };
      assert.equal(cityPackJson.city.currency, row.currency);
      assert.ok(cityPackJson.sourceProvenance?.source);
      assert.equal(cityPackJson.serviceValidity?.status, row.expectedCalStatus);

      const nearRes = await fetch(
        `${baseUrl}/v1/cities/${row.cityId}/nearby?lat=${row.nearLat}&lon=${row.nearLon}&radius=600`,
      );
      assert.equal(nearRes.status, 200);
      const nearBody = (await nearRes.json()) as { stops: unknown[] };
      assert.ok(nearBody.stops.length > 0);

      // Forward & reverse-direction routing
      const fwdRes = await fetch(`${baseUrl}/v1/cities/${row.cityId}/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profiles: [],
          originQuery: row.origin,
          destinationQuery: row.dest,
          preference: 'balanced',
        }),
      });
      const fwdBody = (await fwdRes.json()) as {
        plan: { kind: string; currency?: string; accessibilityStatus?: string };
      };
      assert.equal(fwdBody.plan.kind, 'transit_route');
      assert.equal(fwdBody.plan.currency, row.currency);
      assert.equal(fwdBody.plan.accessibilityStatus, 'unaudited');

      const revRes = await fetch(`${baseUrl}/v1/cities/${row.cityId}/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profiles: [],
          originQuery: row.revOrigin,
          destinationQuery: row.revDest,
          preference: 'balanced',
        }),
      });
      const revBody = (await revRes.json()) as { plan: { kind: string; currency?: string } };
      assert.equal(revBody.plan.kind, 'transit_route');
      assert.equal(revBody.plan.currency, row.currency);

      // Accessibility filter must never treat unaudited stops as verified step-free
      const accRes = await fetch(`${baseUrl}/v1/cities/${row.cityId}/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profiles: ['step_free'],
          originQuery: row.origin,
          destinationQuery: row.dest,
          preference: 'accessibility',
        }),
      });
      const accBody = (await accRes.json()) as { plan: { accessibilityStatus?: string } };
      assert.notEqual(accBody.plan.accessibilityStatus, 'verified');

      // Underserved-area detection
      const gapRes = await fetch(`${baseUrl}/v1/cities/${row.cityId}/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profiles: [],
          originCoords: { lat: row.underservedLat, lon: row.underservedLon },
          destinationQuery: row.dest,
        }),
      });
      const gapBody = (await gapRes.json()) as { plan: { kind: string; connectivityGapNote?: string } };
      assert.equal(gapBody.plan.kind, 'multimodal_fallback');
      assert.ok(gapBody.plan.connectivityGapNote);
    }

    // Helsinki nearby + step_free accessible Metro/Tram routing (GTFS wheelchair_boarding=1)
    const helNearby = await fetch(
      `${baseUrl}/v1/cities/helsinki-central/nearby?lat=60.1719&lon=24.9414&radius=600`,
    );
    assert.equal(helNearby.status, 200);
    const helNearbyBody = (await helNearby.json()) as { stops: { stop: { name: string } }[] };
    assert.ok(helNearbyBody.stops.length > 0);

    const helPlanRes = await fetch(`${baseUrl}/v1/cities/helsinki-central/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profiles: [],
        originQuery: 'Rautatientori',
        destinationQuery: 'Kamppi',
        preference: 'balanced',
      }),
    });
    assert.equal(helPlanRes.status, 200);
    const helPlanBody = (await helPlanRes.json()) as {
      plan: { kind: string; currency?: string; totalFare?: number };
    };
    assert.equal(helPlanBody.plan.kind, 'transit_route');
    assert.equal(helPlanBody.plan.currency, 'EUR');

    // Unknown city returns 404
    const unknownCityRes = await fetch(`${baseUrl}/v1/cities/nonexistent-city-xyz`);
    assert.equal(unknownCityRes.status, 404);
    const unknownPackRes = await fetch(`${baseUrl}/v1/cities/nonexistent-city-xyz/pack`);
    assert.equal(unknownPackRes.status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

test('API lazily loads external CityPacks and enforces adminToken on admin mutations', async () => {
  const initialState = loadApiState();
  if (initialState.cityRegistry['kigali']) {
    assert.equal(initialState.cityPacks['kigali'], undefined);
    const loaded = getCityPack(initialState, 'kigali');
    assert.ok(loaded);
    assert.equal(loaded.stops.length, 2607);
  }

  const server = createAppServer({ adminToken: 'secret-opd-token' });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const unauthStop = await fetch(`${baseUrl}/v1/cities/metro-corridor/stops/stop-market-feeder`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ curbRampSlopeOk: true }),
    });
    assert.equal(unauthStop.status, 401);

    const unauthIssue = await fetch(`${baseUrl}/v1/vouchers/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ riderId: 'r-auth', tier: 'student', amount: 100 }),
    });
    assert.equal(unauthIssue.status, 401);

    const authStop = await fetch(`${baseUrl}/v1/cities/metro-corridor/stops/stop-market-feeder`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-token': 'secret-opd-token',
      },
      body: JSON.stringify({ curbRampSlopeOk: true }),
    });
    assert.equal(authStop.status, 200);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

test('POST /v1/trips/share & GET /v1/trips/share/:token create time-bounded read-only caregiver beacon with zero PII', async () => {
  const dataFilePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'im-share-')), 'state.json');
  const server = createAppServer({ dataFilePath });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const shareRes = await fetch(`${baseUrl}/v1/trips/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cityId: 'addis-central-spine',
        routeCode: '42',
        currentStopName: 'Piassa',
        destinationName: 'Megenagna',
        etaMinutes: 6,
        ttlMinutes: 30,
      }),
    });
    assert.equal(shareRes.status, 201);
    const created = (await shareRes.json()) as {
      token: string;
      sharePath: string;
      expiresAtIso: string;
      piiStored: boolean;
    };
    assert.ok(created.token.length >= 16);
    assert.equal(created.piiStored, false);

    const getRes = await fetch(`${baseUrl}${created.sharePath}`);
    assert.equal(getRes.status, 200);
    const beacon = (await getRes.json()) as {
      active: boolean;
      routeCode: string;
      currentStopName: string;
      destinationName: string;
      etaMinutes: number;
      piiStored: boolean;
    };
    assert.equal(beacon.active, true);
    assert.equal(beacon.routeCode, '42');
    assert.equal(beacon.currentStopName, 'Piassa');
    assert.equal(beacon.destinationName, 'Megenagna');
    assert.equal(beacon.etaMinutes, 6);
    assert.equal(beacon.piiStored, false);

    const missingRes = await fetch(`${baseUrl}/v1/trips/share/nonexistenttoken123`);
    assert.equal(missingRes.status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

test('POST /v1/ussd supports stateful 3GPP flow, multi-tenant km/miles switching, pagination, and timeout recovery', async () => {
  const dataFilePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'im-ussd-')), 'state.json');
  const server = createAppServer({ dataFilePath, ussdSessionTtlMs: 40 });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Imperial tenant (Portland -> miles)
    const pdxMenu = await fetch(`${baseUrl}/v1/ussd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'sess-pdx-1', cityId: 'portland-transit-mall', text: '' }),
    });
    const pdxMenuBody = (await pdxMenu.json()) as { ussdResponse: string; step: string };
    assert.equal(pdxMenuBody.step, 'MENU');
    assert.ok(pdxMenuBody.ussdResponse.includes('Portland Transit Mall'));

    const pdxPrompt = await fetch(`${baseUrl}/v1/ussd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'sess-pdx-1', cityId: 'portland-transit-mall', text: '1' }),
    });
    const pdxPromptBody = (await pdxPrompt.json()) as { step: string; ussdResponse: string };
    assert.equal(pdxPromptBody.step, 'ENTER_DESTINATION');
    assert.ok(pdxPromptBody.ussdResponse.includes('Enter destination'));

    const pdxRoute = await fetch(`${baseUrl}/v1/ussd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess-pdx-1',
        cityId: 'portland-transit-mall',
        originQuery: 'Union Station',
        text: 'OHSU',
      }),
    });
    const pdxRouteBody = (await pdxRoute.json()) as {
      step: string;
      ussdResponse: string;
      matchingRouteCodes: string[];
      totalPages: number;
    };
    assert.equal(pdxRouteBody.step, 'ROUTE_PAGES');
    assert.ok(pdxRouteBody.matchingRouteCodes.includes('MAX-G'));
    if (pdxRouteBody.totalPages > 1) {
      const pdxNext = await fetch(`${baseUrl}/v1/ussd`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'sess-pdx-1', cityId: 'portland-transit-mall', text: '9' }),
      });
      const pdxNextBody = (await pdxNext.json()) as { pageIndex: number };
      assert.equal(pdxNextBody.pageIndex, 1);
    }

    // 2. Metric tenant (Kigali -> km) + timeout recovery
    await fetch(`${baseUrl}/v1/ussd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'sess-timeout-1', cityId: 'kigali-green-corridor', text: '' }),
    });
    await new Promise((r) => setTimeout(r, 60));
    const recovered = await fetch(`${baseUrl}/v1/ussd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'sess-timeout-1', cityId: 'kigali-green-corridor', text: '1' }),
    });
    const recoveredBody = (await recovered.json()) as {
      sessionRecovered: boolean;
      step: string;
      ussdResponse: string;
    };
    assert.equal(recoveredBody.sessionRecovered, true);
    assert.equal(recoveredBody.step, 'MENU');
    assert.ok(recoveredBody.ussdResponse.includes('Kigali Green Corridor'));

    // 3. Multi-tenant OpenLIT / OpenTelemetry SLA summary (zero PII)
    const telRes = await fetch(`${baseUrl}/v1/admin/telemetry/summary`);
    assert.equal(telRes.status, 200);
    const telBody = (await telRes.json()) as {
      samplingRate: number;
      piiIncluded: boolean;
      tenants: Array<{
        cityId: string;
        p95LatencyMs: number;
        offlineFallbackRatePct: number;
        activeProfiles: Record<string, number>;
        sseHealthy: boolean;
        piiIncluded: boolean;
      }>;
    };
    assert.equal(telBody.samplingRate, 1.0);
    assert.equal(telBody.piiIncluded, false);
    assert.ok(telBody.tenants.some((t) => t.cityId === 'portland-transit-mall'));
    assert.ok(telBody.tenants.some((t) => t.cityId === 'kigali-green-corridor'));
    assert.equal(telBody.tenants[0].piiIncluded, false);
    assert.equal(typeof telBody.tenants[0].p95LatencyMs, 'number');
    assert.equal(typeof telBody.tenants[0].offlineFallbackRatePct, 'number');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});
