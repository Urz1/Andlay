import test from 'node:test';
import assert from 'node:assert/strict';
import { runSpeech, cancelAllSpeech, isRecentDuplicate } from '../../.test-dist/speechLock.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('lines never overlap', async () => {
  let active = 0;
  let maxActive = 0;
  const order = [];
  const line = (name, ms) => async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    order.push(`start ${name}`);
    await wait(ms);
    order.push(`end ${name}`);
    active -= 1;
  };
  await Promise.all([runSpeech(line('hi', 30)), runSpeech(line('doing', 10)), runSpeech(line('route', 5))]);
  assert.equal(maxActive, 1);
  assert.deepEqual(order, ['start hi', 'end hi', 'start doing', 'end doing', 'start route', 'end route']);
});

test('cancel drops waiting lines, later lines still run', async () => {
  const ran = [];
  const first = runSpeech(async () => { await wait(20); ran.push('first'); });
  await wait(5); // first is now playing
  const dropped = runSpeech(async () => { ran.push('dropped'); });
  cancelAllSpeech();
  const after = runSpeech(async () => { ran.push('after'); });
  await Promise.all([first, dropped, after]);
  assert.deepEqual(ran, ['first', 'after']);
});

test('a failing line does not block the next', async () => {
  const ran = [];
  await runSpeech(async () => { throw new Error('boom'); });
  await runSpeech(async () => { ran.push('ok'); });
  assert.deepEqual(ran, ['ok']);
});

test('same words twice in a row are skipped', () => {
  assert.equal(isRecentDuplicate("Hi, I'm Unity. Where would you like to go?"), false);
  assert.equal(isRecentDuplicate("hi, i'm unity. where would you like to go?"), true);
});
