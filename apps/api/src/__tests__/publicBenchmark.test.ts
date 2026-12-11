import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAppServer } from '../app.js';

test('public benchmark: no login needed, only coarse per-country figures', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-benchmark-'));
  const server = createAppServer({ dataFilePath: path.join(tmpDir, 'state.json') });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/v1/public/benchmark`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { countries: Record<string, unknown>[] };
    assert.ok(body.countries.length > 0);
    for (const c of body.countries) {
      assert.equal(typeof c.countryCode, 'string');
      assert.equal(typeof c.inclusivityScore, 'number');
      for (const hidden of ['authorityName', 'currency', 'activeDriversCount', 'adminUsers']) {
        assert.equal(hidden in c, false, `${hidden} must not be public`);
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
