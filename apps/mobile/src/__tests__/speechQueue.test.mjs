import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleSpeechItem } from '../../.test-dist/speechQueue.js';

test('scheduleSpeechItem queues normal items behind active speech and lets critical alighting alerts express-preempt', () => {
  const activeNormal = {
    id: 'sp-1',
    message: 'Route 14 arrives in 8 minutes.',
    language: 'en-US',
    priority: 'normal',
  };

  // Normal incoming queues cleanly instead of abruptly stopping active speech
  const queuedNormal = scheduleSpeechItem({
    active: activeNormal,
    queue: [],
    incoming: {
      id: 'sp-2',
      message: 'Another bus is passing nearby.',
      language: 'en-US',
      priority: 'normal',
    },
  });
  assert.equal(queuedNormal.action, 'queued');
  assert.equal(queuedNormal.nextQueue.length, 1);

  // Critical alighting alert immediately interrupts active speech and drops stale normal queue items
  const preempted = scheduleSpeechItem({
    active: activeNormal,
    queue: queuedNormal.nextQueue,
    incoming: {
      id: 'sp-3',
      message: 'Alight now at Stadium.',
      language: 'en-US',
      priority: 'critical',
    },
  });
  assert.equal(preempted.action, 'interrupt');
  assert.equal(preempted.nextQueue.length, 0);
});

test('scheduleSpeechItem under heavy load (500 rapid alerts) never drops critical alighting overrides', () => {
  let active = {
    id: 'sp-0',
    message: 'Initial route guidance',
    language: 'en-US',
    priority: 'normal',
  };
  let queue = [];
  let criticalInterruptCount = 0;

  for (let i = 1; i <= 500; i += 1) {
    const isCritical = i % 50 === 0;
    const incoming = {
      id: `sp-${i}`,
      message: isCritical ? `Alight now #${i}` : `Background update #${i}`,
      language: 'en-US',
      priority: isCritical ? 'critical' : i % 5 === 0 ? 'high' : 'normal',
    };
    const res = scheduleSpeechItem({ active, queue, incoming });
    if (isCritical) {
      assert.equal(res.action, 'interrupt');
      active = incoming;
      queue = res.nextQueue;
      criticalInterruptCount += 1;
    } else if (res.action === 'interrupt') {
      active = incoming;
      queue = res.nextQueue;
    } else if (res.action === 'queued') {
      queue = res.nextQueue;
    }
  }

  assert.equal(criticalInterruptCount, 10);
});
