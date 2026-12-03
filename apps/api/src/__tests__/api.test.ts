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
