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

test('rider privacy: export, delete, lockout; driver logout revokes the token', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-privacy-'));
  const dataFile = path.join(dir, 'state.json');
  const server = createAppServer({ dataFilePath: dataFile, adminJwtSecret: 'privacy-test-secret-key' });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const reg = await call(base, 'POST', '/v1/riders/register', { name: 'Sara', phone: '0933111222', password: 'secret77', countryCode: 'KE' });
    assert.equal(reg.status, 201);
    const token = reg.body.sessionToken as string;

    const exp = await call(base, 'GET', '/v1/riders/me/export', undefined, token);
    assert.equal(exp.status, 200);
    assert.equal(exp.body.account.phone, '0933111222');
    assert.equal(exp.body.account.passwordHash, undefined);

    // Deleting needs the password; a wrong one leaves the account in place.
    assert.equal((await call(base, 'DELETE', '/v1/riders/me', { password: 'nope-nope' }, token)).status, 403);
    assert.equal((await call(base, 'GET', '/v1/riders/me', undefined, token)).status, 200);
    assert.equal((await call(base, 'DELETE', '/v1/riders/me', { password: 'secret77' }, token)).status, 200);
    assert.equal((await call(base, 'GET', '/v1/riders/me', undefined, token)).status, 401);
    assert.ok(!fs.readFileSync(dataFile, 'utf8').includes('0933111222'), 'the phone number is gone from storage');
    assert.equal((await call(base, 'POST', '/v1/riders/login', { phone: '0933111222', password: 'secret77' })).status, 401);

    // Five wrong passwords lock the sign-in for that phone number.
    for (let i = 0; i < 5; i++) {
      assert.equal((await call(base, 'POST', '/v1/riders/login', { phone: '0944000111', password: `wrong-${i}` })).status, 401);
    }
    assert.equal((await call(base, 'POST', '/v1/riders/login', { phone: '0944000111', password: 'wrong-again' })).status, 429);

    // Driver sign-out revokes the session token.
    const drv = await call(base, 'POST', '/v1/drivers/login', { driverId: 'DEMO-ADDIS-01', pin: '1234' });
    const t = drv.body.sessionToken as string;
    assert.equal((await call(base, 'POST', '/v1/drivers/change-pin', { currentPin: '1234', newPin: '2468' }, t)).status, 200);
    assert.equal((await call(base, 'POST', '/v1/drivers/logout', {}, t)).status, 200);
    assert.equal((await call(base, 'POST', '/v1/drivers/change-pin', { currentPin: '2468', newPin: '1357' }, t)).status, 401);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
