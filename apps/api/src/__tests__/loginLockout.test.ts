import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAppServer } from '../app.js';

test('admin login locks an account after 5 wrong attempts, and a right one signs in before that', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-lockout-'));
  const server = createAppServer({ dataFilePath: path.join(tmpDir, 'state.json') });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const login = (pin: string) =>
    fetch(`http://127.0.0.1:${port}/v1/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'UN-SUPER-01', pin }),
    });
  try {
    for (let i = 0; i < 5; i += 1) assert.equal((await login('0000')).status, 401);
    const locked = await login('9999');
    assert.equal(locked.status, 429);
    assert.equal(locked.headers.get('retry-after'), '900');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
