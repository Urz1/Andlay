import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import { createAppServer } from '../app.js';

async function call(base: string, method: string, p: string, body?: unknown, token?: string) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as any) : {} };
}

test('rider accounts and driver PIN change', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-accounts-'));
  const dataFile = path.join(dir, 'state.json');
  const server = createAppServer({ dataFilePath: dataFile, adminJwtSecret: 'accounts-test-secret-key' });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    // Rider registration validates input, never stores the password, and blocks duplicates.
    assert.equal((await call(base, 'POST', '/v1/riders/register', { name: 'A', phone: '0911000000', password: 'secret1', countryCode: 'ET' })).status, 400);
    assert.equal((await call(base, 'POST', '/v1/riders/register', { name: 'Abebe', phone: 'abc', password: 'secret1', countryCode: 'ET' })).status, 400);
    assert.equal((await call(base, 'POST', '/v1/riders/register', { name: 'Abebe', phone: '0911000000', password: '123', countryCode: 'ET' })).status, 400);
    const reg = await call(base, 'POST', '/v1/riders/register', { name: 'Abebe', phone: '0911 000 000', password: 'secret1', countryCode: 'et' });
    assert.equal(reg.status, 201);
    assert.equal(reg.body.rider.countryCode, 'ET');
    assert.equal((await call(base, 'POST', '/v1/riders/register', { name: 'Kebede', phone: '0922000000', password: 'secret1' })).status, 400, 'country is required');
    assert.equal(reg.body.rider.passwordHash, undefined);
    assert.equal((await call(base, 'POST', '/v1/riders/register', { name: 'Abebe', phone: '0911000000', password: 'secret1', countryCode: 'ET' })).status, 409);
    assert.ok(!fs.readFileSync(dataFile, 'utf8').includes('secret1'), 'password is not stored in clear');

    assert.equal((await call(base, 'POST', '/v1/riders/login', { phone: '0911000000', password: 'wrong-pass' })).status, 401);
    const login = await call(base, 'POST', '/v1/riders/login', { phone: '0911000000', password: 'secret1' });
    assert.equal(login.status, 200);
    const token = login.body.sessionToken as string;
    assert.equal((await call(base, 'GET', '/v1/riders/me')).status, 401);
    const patched = await call(base, 'PATCH', '/v1/riders/me', { profiles: ['step_free'] }, token);
    assert.deepEqual(patched.body.rider.profiles, ['step_free']);

    // A rider token must not work as a driver token.
    const asDriver = await call(base, 'POST', '/v1/drivers/change-pin', { currentPin: '1', newPin: '123456' }, token);
    assert.equal(asDriver.status, 401);

    // Driver PIN change needs the current PIN and a valid new one.
    const drv = await call(base, 'POST', '/v1/drivers/login', { driverId: 'DEMO-ADDIS-01', pin: '1234' });
    assert.equal(drv.status, 200);
    {
      const t = drv.body.sessionToken as string;
      assert.equal((await call(base, 'POST', '/v1/drivers/change-pin', { currentPin: '0000', newPin: '5555' }, t)).status, 403);
      assert.equal((await call(base, 'POST', '/v1/drivers/change-pin', { currentPin: '1234', newPin: '12' }, t)).status, 400);
      assert.equal((await call(base, 'POST', '/v1/drivers/change-pin', { currentPin: '1234', newPin: '5555' }, t)).status, 200);
      assert.equal((await call(base, 'POST', '/v1/drivers/login', { driverId: 'DEMO-ADDIS-01', pin: '1234' })).status, 401);
      assert.equal((await call(base, 'POST', '/v1/drivers/login', { driverId: 'DEMO-ADDIS-01', pin: '5555' })).status, 200);
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
