import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAppServer } from '../app.js';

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
    assert.equal(addisPack.stops[0].lat, null);
    assert.equal(addisPack.stops[0].accessibility.curbRampSlopeOk, 'unaudited');
    assert.equal(addisPack.stops[0].accessibility.provenance?.coordinates.audited, false);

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
  } finally {
    s2.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      s2.close((err) => (err ? reject(err) : resolve())),
    );
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
