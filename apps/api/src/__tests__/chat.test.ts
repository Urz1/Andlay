import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { installDriverAuth } from './driverAuth.js';

installDriverAuth();
import type { AddressInfo } from 'node:net';
import { OllamaPool } from '../agent/ollamaPool.js';
import { createAppServer } from '../app.js';

/** Mock Ollama node answering from a scripted list of assistant messages. */
function scriptedPool(script: Array<Record<string, unknown>>, seen: Array<Record<string, unknown>> = []) {
  let i = 0;
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    seen.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
    const message = script[Math.min(i, script.length - 1)];
    i += 1;
    return new Response(JSON.stringify({ model: 'qwen2.5:7b', message, done: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  return new OllamaPool({ nodeUrls: ['http://mock-ollama:11434'], fetchImpl });
}

async function withServer(
  pool: OllamaPool | undefined,
  fn: (baseUrl: string) => Promise<void>,
) {
  const server = createAppServer({ assistantPool: pool });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const post = (baseUrl: string, path: string, body: unknown) =>
  fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

async function sendPosition(baseUrl: string, accessibility?: Record<string, boolean>) {
  const res = await post(baseUrl, '/v1/drivers/position', {
    driverId: 'DEMO-ADDIS-01',
    cityId: 'addis-piassa-corridor',
    routeId: 'sheger-piassa-yeka-abado',
    routeCode: 'SH-YA',
    lat: 9.0331,
    lon: 38.74,
    headingDeg: 90,
    speedKmh: 24,
    ...(accessibility ? { accessibility } : {}),
  });
  assert.equal(res.status, 200);
}

test('chat endpoint runs the shared executor: tool call uses rider GPS and registry accessibility, model never sees stop IDs', async () => {
  const seen: Array<Record<string, unknown>> = [];
  const pool = scriptedPool(
    [
      {
        role: 'assistant',
        content: '',
        // The model only supplies what the rider said; city, profile and GPS come from the request.
        tool_calls: [{ function: { name: 'get_approaching_fleet', arguments: {} } }],
      },
      {
        role: 'assistant',
        content: JSON.stringify({
          spokenSummary: 'Bus SH-YA is on its way.',
          visualCard: { title: 'Route SH-YA', subtitle: 'Heading toward you', routeCode: 'SH-YA' },
          activeAlerts: [],
        }),
      },
    ],
    seen,
  );

  await withServer(pool, async (baseUrl) => {
    // DEMO-ADDIS-01 is bound to the verified step-free vehicle; its phone claims no ramp.
    await sendPosition(baseUrl, { wheelchairRamp: false });
    const res = await post(baseUrl, '/v1/assistant/chat', {
      cityId: 'addis-piassa-corridor',
      message: 'Which bus is coming?',
      profiles: ['step_free'],
      lat: 9.0331,
      lon: 38.7505,
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.equal(body.source, 'ollama');
    assert.equal(body.reply, 'Bus SH-YA is on its way.');
    assert.deepEqual(body.toolNames, ['get_approaching_fleet']);
    assert.equal(body.agent.fallbackTriggered, false);
    assert.ok(Array.isArray(body.liveBuses) && body.liveBuses.length === 1);
    assert.equal(body.liveBuses[0].accessibilitySource, 'verified');

    // The tool result fed back to the model reports the verified step-free bus.
    const toolMsg = (seen[1].messages as Array<{ role: string; content: string }>).find(
      (m) => m.role === 'tool',
    );
    const toolResult = JSON.parse(toolMsg!.content) as any;
    assert.equal(toolResult.ok, true);
    assert.equal(toolResult.data.nearestBus.stepFree, true);
    assert.equal(toolResult.data.nearestBus.accessibilitySource, 'verified');
    assert.ok(toolResult.data.nearestBus.distanceMeters > 0);
  });
});

test('wheelchair profile never gets a bus whose registered vehicle has no ramp or low floor', async () => {
  await withServer(undefined, async (baseUrl) => {
    // Move the demo driver onto the registry's non-step-free minibus.
    const loginRes = await post(baseUrl, '/v1/admin/drivers', {
      name: 'Minibus Driver',
      cityId: 'addis-piassa-corridor',
      assignedVehicleId: 'VEH-ET-AA-002',
      pin: '9999',
    });
    assert.equal(loginRes.status, 201);
    const { driver } = (await loginRes.json()) as { driver: { driverId: string } };
    const pos = await post(baseUrl, '/v1/drivers/position', {
      driverId: driver.driverId,
      cityId: 'addis-piassa-corridor',
      routeId: 'sheger-piassa-yeka-abado',
      routeCode: 'SH-YA',
      lat: 9.0331,
      lon: 38.74,
      headingDeg: 90,
      // The phone claims a ramp; the registry says the minibus has none.
      accessibility: { wheelchairRamp: true },
    });
    assert.equal(pos.status, 200);

    const tool = async (profile: string) =>
      (await (
        await post(baseUrl, '/v1/agent/tools/get_approaching_fleet', {
          cityId: 'addis-piassa-corridor',
          lat: 9.0331,
          lon: 38.7505,
          profiles: [profile],
        })
      ).json()) as any;

    const wheelchair = await tool('step_free');
    assert.equal(wheelchair.ok, true);
    assert.equal(wheelchair.data.approachingCount, 0);
    assert.equal(wheelchair.data.nearestBus, null);
    assert.equal(wheelchair.data.excludedNotStepFreeCount, 1);

    const blind = await tool('voice_first');
    assert.equal(blind.data.nearestBus.stepFree, false);
    assert.equal(blind.data.nearestBus.accessibilitySource, 'operator_declared');
  });
});

test('chat endpoint still answers when Ollama is down, skipped, or the request is malformed', async () => {
  const downPool = new OllamaPool({
    nodeUrls: ['http://down:11434'],
    fetchImpl: (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch,
  });

  await withServer(downPool, async (baseUrl) => {
    const down = await post(baseUrl, '/v1/assistant/chat', {
      cityId: 'addis-piassa-corridor',
      message: 'Take me from Piassa to Arat Kilo',
      profiles: ['voice_first'],
    });
    assert.equal(down.status, 200);
    const downBody = (await down.json()) as any;
    assert.equal(downBody.source, 'deterministic_fallback');
    assert.ok(downBody.fallbackReason);
    assert.ok(downBody.reply.length > 0);
    assert.equal(downBody.agent.fallbackTriggered, true);

    const skipped = await post(baseUrl, '/v1/assistant/chat', {
      cityId: 'addis-piassa-corridor',
      message: 'Take me to Arat Kilo',
      profiles: ['visual_haptic'],
      skipLlm: true,
    });
    const skippedBody = (await skipped.json()) as any;
    assert.equal(skippedBody.fallbackReason, 'skip_llm');
    assert.equal(skippedBody.agent.spokenSummary, '', 'deaf profile gets no spoken output');
    assert.ok(skippedBody.reply.length > 0, 'but the text reply is still present for display');

    assert.equal((await post(baseUrl, '/v1/assistant/chat', { message: 'hi' })).status, 400);
    assert.equal(
      (await post(baseUrl, '/v1/assistant/chat', { cityId: 'nowhere', message: 'hi' })).status,
      404,
    );
    assert.equal(
      (await post(baseUrl, '/v1/assistant/chat', { cityId: 'addis-piassa-corridor' })).status,
      400,
    );
  });
});

test('agent tool endpoint lists shared tools, enforces tenant isolation, and reports hazards to the live feed', async () => {
  await withServer(undefined, async (baseUrl) => {
    const list = (await (await fetch(`${baseUrl}/v1/agent/tools`)).json()) as {
      tools: Array<{ name: string }>;
    };
    assert.ok(list.tools.some((t) => t.name === 'find_nearby_stops'));

    const nearby = await post(baseUrl, '/v1/agent/tools/find_nearby_stops', {
      cityId: 'addis-piassa-corridor',
      lat: 9.0331,
      lon: 38.7501,
    });
    assert.equal(nearby.status, 200);
    const nearbyBody = (await nearby.json()) as any;
    assert.ok(nearbyBody.data.stops.length > 0);
    assert.ok(['none', 'partial', 'full', 'unaudited'].includes(nearbyBody.data.stops[0].wheelchairBoarding));

    const crossTenant = await post(baseUrl, '/v1/agent/tools/find_nearby_stops', {
      cityId: 'addis-piassa-corridor',
      args: { cityId: 'portland-transit-mall', lat: 45.5, lon: -122.6 },
    });
    assert.equal(crossTenant.status, 403);

    const noGps = await post(baseUrl, '/v1/agent/tools/find_nearby_stops', {
      cityId: 'addis-piassa-corridor',
    });
    assert.equal(noGps.status, 400);
    assert.equal((await post(baseUrl, '/v1/agent/tools/hack_the_bus', { cityId: 'addis-piassa-corridor' })).status, 404);

    const stopId = nearbyBody.data.stops[0].stopId as string;
    const haz = await post(baseUrl, '/v1/agent/tools/report_corridor_hazard', {
      cityId: 'addis-piassa-corridor',
      args: { stopId, hazardType: 'broken_ramp' },
    });
    assert.equal(haz.status, 200);
    const { data } = (await haz.json()) as any;
    const pack = (await (await fetch(`${baseUrl}/v1/cities/addis-piassa-corridor/pack`)).json()) as any;
    assert.ok(
      pack.hazards.some((h: any) => h.id === data.hazardId && h.status === 'reported'),
      'agent-reported hazard is served to every client through the pack',
    );
  });
});

test('wheelchair boarding request round trip: request, duplicate guard, driver ack, rider cancel', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-boarding-'));
  const server = createAppServer({ dataFilePath: path.join(tmpDir, 'state.json') });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, p: string, body?: unknown) => {
    const res = await fetch(`${base}${p}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  try {
    const cityId = 'addis-piassa-corridor';
    const payload = { cityId, stopId: 's1', stopName: 'Piassa', driverId: 'DEMO-ADDIS-01' };
    assert.equal((await call('POST', '/v1/drivers/boarding-request', { ...payload, cityId: 'nowhere' })).status, 404);
    assert.equal((await call('POST', '/v1/drivers/boarding-request', payload)).status, 404, 'bus must be online');

    await call('POST', '/v1/drivers/position', {
      driverId: 'DEMO-ADDIS-01', cityId, routeId: 'sheger-piassa-yeka-abado', routeCode: 'SH-YA', lat: 9.03, lon: 38.75,
    });
    const created = await call('POST', '/v1/drivers/boarding-request', payload);
    assert.equal(created.status, 201);
    assert.equal(created.body.request.status, 'pending');
    const id = created.body.request.id as string;
    const again = await call('POST', '/v1/drivers/boarding-request', payload);
    assert.equal(again.body.duplicate, true);
    assert.equal(again.body.request.id, id);

    assert.equal((await call('POST', `/v1/drivers/boarding-requests/${id}/ack`, { driverId: 'DEMO-ADDIS-01', pin: '0000' })).status, 401);
    assert.equal((await call('POST', `/v1/drivers/boarding-requests/${id}/ack`, { driverId: 'DEMO-PDX-01', pin: '1234' })).status, 403);
    const ack = await call('POST', `/v1/drivers/boarding-requests/${id}/ack`, { driverId: 'DEMO-ADDIS-01', pin: '1234' });
    assert.equal(ack.status, 200);
    assert.equal(ack.body.request.status, 'acknowledged');
    assert.equal((await call('GET', `/v1/drivers/boarding-requests/${id}`)).body.request.acknowledgedBy, 'DEMO-ADDIS-01');

    assert.equal((await call('POST', `/v1/drivers/boarding-requests/${id}/cancel`, { cancelToken: 'guess' })).status, 403);
    const second = await call('POST', '/v1/drivers/boarding-request', { ...payload, stopId: 's2' });
    const cancelled = await call('POST', `/v1/drivers/boarding-requests/${second.body.request.id}/cancel`, {
      cancelToken: second.body.cancelToken,
    });
    assert.equal(cancelled.body.request.status, 'cancelled');
    const list = await call('GET', `/v1/drivers/boarding-requests?cityId=${cityId}`);
    assert.deepEqual(list.body.requests.map((r: any) => r.id), [id]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('driver cannot broadcast a route that does not exist or is not assigned to them', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-route-'));
  const server = createAppServer({ dataFilePath: path.join(tmpDir, 'state.json') });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (p: string, body: unknown) => {
    const res = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  try {
    const pos = { driverId: 'DEMO-ADDIS-01', cityId: 'addis-piassa-corridor', routeCode: 'X', lat: 9.03, lon: 38.75 };
    assert.equal((await post('/v1/drivers/position', { ...pos, routeId: 'made-up-route' })).status, 400);
    assert.equal((await post('/v1/drivers/position', { ...pos, routeId: 'sheger-piassa-yeka-abado' })).status, 200);
    const reg = await fetch(`${base}/v1/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: 'UN-SUPER-01', pin: '9999' }) });
    const token = ((await reg.json()) as any).token as string;
    const patch = await fetch(`${base}/v1/admin/drivers/DEMO-ADDIS-01`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ assignedRouteId: 'sheger-piassa-yeka-abado' }),
    });
    assert.equal(patch.status, 200);
    const other = (await (await fetch(`${base}/v1/cities/addis-piassa-corridor/pack`)).json()) as any;
    const otherRoute = other.routes.find((r: any) => r.id !== 'sheger-piassa-yeka-abado');
    if (otherRoute) {
      assert.equal((await post('/v1/drivers/position', { ...pos, routeId: otherRoute.id })).status, 403);
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('driver position and acknowledge require a signed driver session', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-driver-auth-'));
  const server = createAppServer({ dataFilePath: path.join(tmpDir, 'state.json'), adminJwtSecret: 'driver-auth-secret-key' });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (p: string, body: unknown, token?: string) => {
    const res = await fetch(`${base}${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const pos = {
    driverId: 'DEMO-ADDIS-01', cityId: 'addis-piassa-corridor', routeId: 'sheger-piassa-yeka-abado',
    routeCode: 'SH-YA', lat: 9.03, lon: 38.75,
  };
  try {
    assert.equal((await post('/v1/drivers/position', pos)).status, 401, 'no token');
    assert.equal((await post('/v1/drivers/position', pos, 'forged.token')).status, 401, 'forged token');

    assert.equal((await post('/v1/drivers/login', { driverId: 'DEMO-ADDIS-01', pin: '0000' })).status, 401);
    const login = await post('/v1/drivers/login', { driverId: 'DEMO-ADDIS-01', pin: '1234' });
    const token = login.body.sessionToken as string;
    assert.ok(token);
    assert.equal((await post('/v1/drivers/position', pos, token)).status, 200);

    // A token for one driver cannot move another driver's bus.
    const other = await post('/v1/drivers/login', { driverId: 'DEMO-PDX-01', pin: '1234' });
    assert.equal((await post('/v1/drivers/position', pos, other.body.sessionToken)).status, 401);

    // The token alone acknowledges a request; no PIN needs to be re-sent.
    const req = await post('/v1/drivers/boarding-request', {
      cityId: pos.cityId, stopId: 's1', stopName: 'Piassa', driverId: 'DEMO-ADDIS-01',
    });
    const ack = await post(`/v1/drivers/boarding-requests/${req.body.request.id}/ack`, {}, token);
    assert.equal(ack.status, 200);
    assert.equal(ack.body.request.acknowledgedBy, 'DEMO-ADDIS-01');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
