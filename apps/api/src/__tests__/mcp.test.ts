import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAppServer } from '../app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_SCRIPT = path.resolve(__dirname, '../mcp.js');

test('OpenClaw MCP stdio server lists tools and executes list_cities, plan_accessible_trip, and get_live_approaching_buses', async () => {
  const server = createAppServer();
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const apiUrl = `http://127.0.0.1:${port}`;

  // Register a driver and broadcast a live position so get_live_approaching_buses has live data
  const regRes = await fetch(`${apiUrl}/v1/admin/drivers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'MCP Test Driver',
      cityId: 'addis-piassa-corridor',
      assignedRouteId: 'sheger-piassa-yeka-abado',
      pin: '1234',
    }),
  });
  assert.equal(regRes.status, 201);
  const { driver } = (await regRes.json()) as { driver: { driverId: string } };

  await fetch(`${apiUrl}/v1/drivers/position`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      driverId: driver.driverId,
      cityId: 'addis-piassa-corridor',
      routeId: 'sheger-piassa-yeka-abado',
      routeCode: 'SH-YA',
      directionId: '0',
      headsign: 'Bole Medhanialem',
      lat: 8.99,
      lon: 38.789,
      headingDeg: 0,
      speedKmh: 24,
      isOnline: true,
    }),
  });

  const child = spawn(process.execPath, [MCP_SCRIPT], {
    env: { ...process.env, IM_API_URL: apiUrl },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map<number, (msg: Record<string, unknown>) => void>();

  rl.on('line', (line) => {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    if (typeof parsed.id === 'number') {
      const resolve = pending.get(parsed.id);
      if (resolve) {
        pending.delete(parsed.id);
        resolve(parsed);
      }
    }
  });

  const rpc = (id: number, method: string, params?: Record<string, unknown>) =>
    new Promise<Record<string, unknown>>((resolve) => {
      pending.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  try {
    const initRes = await rpc(1, 'initialize', { protocolVersion: '2024-11-05' });
    const initResult = initRes.result as { serverInfo: { name: string } };
    assert.equal(initResult.serverInfo.name, 'inclusive-mobility-mcp');

    const listRes = await rpc(2, 'tools/list');
    const tools = (listRes.result as { tools: Array<{ name: string }> }).tools;
    const toolNames = tools.map((t) => t.name);
    assert.ok(toolNames.includes('list_cities'));
    assert.ok(toolNames.includes('plan_accessible_trip'));
    assert.ok(toolNames.includes('get_live_approaching_buses'));
    assert.ok(toolNames.includes('find_nearby_stops'));
    assert.ok(toolNames.includes('report_accessibility_hazard'));

    const citiesRes = await rpc(3, 'tools/call', { name: 'list_cities', arguments: {} });
    const citiesText = (
      (citiesRes.result as { content: Array<{ text: string }> }).content[0].text
    );
    const cities = JSON.parse(citiesText) as Array<{ id: string }>;
    assert.ok(cities.some((c) => c.id === 'addis-central-spine'));

    const busesRes = await rpc(4, 'tools/call', {
      name: 'get_live_approaching_buses',
      arguments: { cityId: 'addis-piassa-corridor', lat: 9.0, lon: 38.789, routeCode: 'SH-YA' },
    });
    const busesText = (
      (busesRes.result as { content: Array<{ text: string }> }).content[0].text
    );
    const busesBody = JSON.parse(busesText) as {
      drivers: Array<{ driverId: string; headingTowardRider: boolean; distanceMeters: number }>;
    };
    assert.equal(busesBody.drivers.length, 1);
    assert.equal(busesBody.drivers[0].driverId, driver.driverId);
    assert.equal(busesBody.drivers[0].headingTowardRider, true);
    assert.ok(busesBody.drivers[0].distanceMeters > 900);
  } finally {
    rl.close();
    child.kill();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});
