import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { installDriverAuth } from './driverAuth.js';

installDriverAuth();
import type { AddressInfo } from 'node:net';
import { SAMPLE_CITY_PACKS } from '@inclusive-mobility/shared';
import { OllamaPool } from '../agent/ollamaPool.js';
import { createAppServer } from '../app.js';

test('E2E: mid-trip hazard injection emits autonomous proactive_reroute on /v1/rider/events within budget', async () => {
  const dataFilePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'im-watch-')), 'state.json');
  const fastFallbackPool = new OllamaPool({
    nodeUrls: ['http://offline-watcher:11434'],
    fetchImpl: (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch,
  });

  const server = createAppServer({ dataFilePath, watcherPool: fastFallbackPool });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const sseCtrl = new AbortController();

  try {
    const sseRes = await fetch(
      `${baseUrl}/v1/rider/events?cityId=portland-transit-mall&routeId=pdx-max-green&stopId=pdx-union-station&destination=OHSU&profile=step_free`,
      { signal: sseCtrl.signal },
    );
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body!.getReader();

    // Give SSE registration a tick to settle
    await new Promise((r) => setTimeout(r, 25));

    const t0 = Date.now();
    const hazRes = await fetch(`${baseUrl}/v1/hazards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cityId: 'portland-transit-mall',
        stopId: 'pdx-pioneer-sq',
        category: 'broken_ramp',
        severity: 'high',
        description: 'Broken boarding ramp at Pioneer Sq',
      }),
    });
    assert.equal(hazRes.status, 201);

    let sseText = '';
    for (let i = 0; i < 6 && !sseText.includes('event: proactive_reroute'); i += 1) {
      const { value, done } = await reader.read();
      if (done) break;
      sseText += new TextDecoder().decode(value);
    }
    const elapsedMs = Date.now() - t0;

    assert.ok(sseText.includes('event: proactive_reroute'), `Expected proactive_reroute in SSE: ${sseText}`);
    assert.ok(elapsedMs < 1500, `Expected proactive_reroute within budget, got ${elapsedMs}ms`);
    sseCtrl.abort();
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

test('E2E: missed-bus geofence pass triggers get_approaching_fleet and emits missed_bus_recovery on /v1/rider/events', async () => {
  const dataFilePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'im-missed-')), 'state.json');
  const server = createAppServer({ dataFilePath });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const sseCtrl = new AbortController();

  try {
    const pdx = SAMPLE_CITY_PACKS['portland-transit-mall'];
    const stop0 = pdx.stops[0]; // Union Station
    const stopLast = pdx.stops[2]; // OHSU (>3km away)

    // Register 2 drivers
    for (const id of ['drv-missed-1', 'drv-next-2']) {
      const reg = await fetch(`${baseUrl}/v1/admin/drivers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cityId: pdx.city.id,
          name: `Bus ${id}`,
          city: pdx.city.id,
          assignedRouteId: pdx.routes[0].id,
        }),
      });
      assert.equal(reg.status, 201);
    }
    const listRes = await fetch(`${baseUrl}/v1/admin/drivers?cityId=${pdx.city.id}`);
    const listBody = (await listRes.json()) as { drivers: Array<{ driverId: string }> };
    const [d1, d2] = listBody.drivers;

    const sseRes = await fetch(
      `${baseUrl}/v1/rider/events?cityId=${pdx.city.id}&routeId=${pdx.routes[0].id}&stopId=${stop0.id}&destination=OHSU&profile=voice_first`,
      { signal: sseCtrl.signal },
    );
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body!.getReader();
    await new Promise((r) => setTimeout(r, 25));

    // Next bus approaching at Pioneer Sq
    await fetch(`${baseUrl}/v1/drivers/position`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        driverId: d2.driverId,
        cityId: pdx.city.id,
        routeId: pdx.routes[0].id,
        routeCode: pdx.routes[0].code,
        directionId: '0',
        headsign: pdx.routes[0].name,
        lat: pdx.stops[1].lat!,
        lon: pdx.stops[1].lon!,
        headingDeg: 0,
        speedKmh: 28,
        isOnline: true,
      }),
    });

    // Bus 1 enters 120m geofence at Union Station, then passes >180m without boarding
    await fetch(`${baseUrl}/v1/drivers/position`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        driverId: d1.driverId,
        cityId: pdx.city.id,
        routeId: pdx.routes[0].id,
        routeCode: pdx.routes[0].code,
        directionId: '0',
        headsign: pdx.routes[0].name,
        lat: stop0.lat!,
        lon: stop0.lon!,
        headingDeg: 180,
        speedKmh: 28,
        isOnline: true,
      }),
    });
    await fetch(`${baseUrl}/v1/drivers/position`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        driverId: d1.driverId,
        cityId: pdx.city.id,
        routeId: pdx.routes[0].id,
        routeCode: pdx.routes[0].code,
        directionId: '0',
        headsign: pdx.routes[0].name,
        lat: stopLast.lat!,
        lon: stopLast.lon!,
        headingDeg: 180,
        speedKmh: 28,
        isOnline: true,
      }),
    });

    let sseText = '';
    for (let i = 0; i < 8 && !sseText.includes('event: missed_bus_recovery'); i += 1) {
      const { value, done } = await reader.read();
      if (done) break;
      sseText += new TextDecoder().decode(value);
    }
    assert.ok(sseText.includes('event: missed_bus_recovery'), `Expected missed_bus_recovery in SSE: ${sseText}`);
    sseCtrl.abort();
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});
