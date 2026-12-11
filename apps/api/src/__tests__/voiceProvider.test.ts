import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAppServer } from '../app.js';
import { createVoiceProviderStore, synthesize } from '../voiceProvider.js';

test('stored key is encrypted at rest, write-only, and cleared on request', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-vp-'));
  const file = path.join(dir, 'vp.json');
  const store = createVoiceProviderStore(file, 'test-secret');
  assert.equal(store.set({ provider: 'openai', apiKey: 'sk-test-1234567890abcdefWXYZ' }, 'UN-SUPER-01'), null);
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes('sk-test-1234567890abcdefWXYZ'));
  const view = store.view();
  assert.equal(view.hasKey, true);
  assert.equal(view.last4, 'WXYZ');
  assert.ok(!JSON.stringify(view).includes('sk-test'));
  assert.equal(store.secret().apiKey, 'sk-test-1234567890abcdefWXYZ');
  assert.equal(createVoiceProviderStore(file, 'other-secret').secret().apiKey, undefined);
  assert.match(store.set({ provider: 'elevenlabs' }, 'x') ?? '', /apiKey is required/);
  store.clear('UN-SUPER-01');
  assert.equal(store.view().hasKey, false);
});

test('synthesize falls back to the local voice when the provider fails', async () => {
  const calls: string[] = [];
  const fake = (async (url: string) => {
    calls.push(String(url));
    if (String(url).includes('openai')) return new Response('no', { status: 401 });
    return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  }) as unknown as typeof fetch;
  const out = await synthesize('hello', { provider: 'openai', apiKey: 'k'.repeat(20) }, 'http://local', fake);
  assert.equal(out?.contentType, 'audio/wav');
  assert.equal(calls.length, 2);
});

test('only a super admin can read or change voice provider settings', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-vp2-'));
  const server = createAppServer({ dataFilePath: path.join(dir, 'state.json') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  const login = async (userId: string, pin: string) =>
    ((await (await fetch(`${base}/v1/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, pin }) })).json()) as { token: string }).token;
  try {
    assert.equal((await fetch(`${base}/v1/admin/voice-provider`)).status, 401);
    const city = await login('ADDIS-OP-01', '4321');
    assert.equal((await fetch(`${base}/v1/admin/voice-provider`, { headers: { Authorization: `Bearer ${city}` } })).status, 403);
    const su = await login('UN-SUPER-01', '9999');
    const set = await fetch(`${base}/v1/admin/voice-provider`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${su}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'elevenlabs', apiKey: 'xi-abcdefghijklmnop1234' }),
    });
    const txt = await set.text();
    assert.equal(set.status, 200);
    assert.ok(!txt.includes('xi-abcdefghijklmnop1234'));
    assert.equal(JSON.parse(txt).last4, '1234');
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
