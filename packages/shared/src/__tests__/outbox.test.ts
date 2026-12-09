import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildIdempotencyKey,
  compareVersionVectors,
  computeRetryBackoffMs,
  createOutboxMutation,
  enqueueOutboxMutation,
  flushOutboxQueue,
  mergeVersionVectors,
  reconcileStopAuditConflict,
  type OutboxMutation,
} from '../outbox.js';

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

test('createOutboxMutation generates UUID v4 and explicit idempotencyKey for hazards and audits', () => {
  const hazardKey = buildIdempotencyKey('hazard_report', 'addis-central-spine', 'stop-1', 'abc123');
  const hazardItem = createOutboxMutation({
    type: 'hazard_report',
    cityId: 'addis-central-spine',
    idempotencyKey: hazardKey,
    payload: { stopId: 'stop-1', category: 'broken_ramp', description: 'Blocked curb ramp' },
  });

  assert.match(hazardItem.id, UUID_V4_RE);
  assert.equal(hazardItem.idempotencyKey, 'hazard_report:addis-central-spine:stop-1:abc123');
  assert.equal(hazardItem.status, 'pending');

  const auditItem = createOutboxMutation({
    type: 'stop_audit',
    cityId: 'kigali',
    payload: { stopId: 'kgl-10', accessibility: { curbRampSlopeOk: true } },
  });
  assert.match(auditItem.id, UUID_V4_RE);
  assert.ok(auditItem.idempotencyKey.startsWith('stop_audit:kigali:'));
});

test('enqueueOutboxMutation deduplicates by idempotencyKey', () => {
  const item = createOutboxMutation({
    type: 'hazard_report',
    cityId: 'addis-central-spine',
    idempotencyKey: 'hazard_report:addis-central-spine:stop-9:dedup1',
    payload: { category: 'missing_lighting', description: 'Dark platform' },
  });

  let queue: OutboxMutation[] = [];
  queue = enqueueOutboxMutation(queue, item);
  queue = enqueueOutboxMutation(queue, { ...item });
  assert.equal(queue.length, 1);
});

test('flushOutboxQueue retains mutations on simulated network disconnect, applies backoff, dead-letters, and flushes on reconnect', async () => {
  const item = createOutboxMutation({
    type: 'stop_audit',
    cityId: 'addis-central-spine',
    idempotencyKey: 'stop_audit:addis-central-spine:stop-5:audit1',
    payload: { stopId: 'stop-5', accessibility: { wheelchairBoarding: 'accessible' } },
    maxRetries: 2,
  });

  let queue = enqueueOutboxMutation([], item);
  const t0 = 1_700_000_000_000;

  // 1. Simulated network disconnect -> retained with attempts=1 and backoff
  const offlineRes1 = await flushOutboxQueue(
    queue,
    async () => {
      throw new Error('Network request failed');
    },
    t0,
  );
  assert.equal(offlineRes1.syncedCount, 0);
  assert.equal(offlineRes1.failedCount, 1);
  assert.equal(offlineRes1.queue.length, 1);
  assert.equal(offlineRes1.queue[0].attempts, 1);
  assert.equal(offlineRes1.queue[0].status, 'pending');
  assert.ok(offlineRes1.queue[0].nextRetryAtIso);

  // 2. Too early before backoff expires -> skipped, still pending
  const earlyRes = await flushOutboxQueue(offlineRes1.queue, async () => {}, t0 + 500);
  assert.equal(earlyRes.syncedCount, 0);
  assert.equal(earlyRes.queue.length, 1);

  // 3. After backoff expires and connectivity returns -> synced and removed
  const tAfterBackoff = t0 + computeRetryBackoffMs(1, { jitter: false }) + 100;
  const deliveredIds: string[] = [];
  const onlineRes = await flushOutboxQueue(
    offlineRes1.queue,
    async (mut) => {
      deliveredIds.push(mut.idempotencyKey);
    },
    tAfterBackoff,
  );
  assert.equal(onlineRes.syncedCount, 1);
  assert.equal(onlineRes.queue.length, 0);
  assert.deepEqual(deliveredIds, [item.idempotencyKey]);

  // 4. Exhausted retries -> dead_letter
  const failTwice1 = await flushOutboxQueue(
    queue,
    async () => {
      throw new Error('Offline');
    },
    t0,
  );
  const failTwice2 = await flushOutboxQueue(
    failTwice1.queue,
    async () => {
      throw new Error('Offline');
    },
    t0 + computeRetryBackoffMs(1, { jitter: false }) + 100,
  );
  assert.equal(failTwice2.deadLetterCount, 1);
  assert.equal(failTwice2.queue[0].status, 'dead_letter');
});

test('computeRetryBackoffMs enforces truncated binary exponential backoff with equal jitter', () => {
  // Attempt 0: ceiling=1000 -> equal jitter in [500, 1000]
  assert.equal(computeRetryBackoffMs(0, { randomFn: () => 0 }), 500);
  assert.equal(computeRetryBackoffMs(0, { randomFn: () => 1 }), 1000);
  // Attempt 3: ceiling=8000 -> equal jitter in [4000, 8000]
  assert.equal(computeRetryBackoffMs(3, { randomFn: () => 0 }), 4000);
  assert.equal(computeRetryBackoffMs(3, { randomFn: () => 0.5 }), 6000);
  assert.equal(computeRetryBackoffMs(3, { randomFn: () => 1 }), 8000);
  // Truncated at capMs=60_000 for large attempts
  assert.equal(computeRetryBackoffMs(20, { randomFn: () => 0 }), 30_000);
  assert.equal(computeRetryBackoffMs(20, { randomFn: () => 1 }), 60_000);
});

test('reconcileStopAuditConflict preserves OPD-verified server fields and applies LWW otherwise', () => {
  const opdWinner = reconcileStopAuditConflict(
    { updatedAtIso: '2026-12-07T10:00:00Z', opdVerified: true, fields: { curbRampSlopeOk: false } },
    { updatedAtIso: '2026-12-07T12:00:00Z', opdVerified: false, fields: { curbRampSlopeOk: true, hasShelter: true } },
  );
  assert.equal(opdWinner.winner, 'merged');
  assert.equal(opdWinner.fields.curbRampSlopeOk, false);
  assert.equal(opdWinner.fields.hasShelter, true);

  const lwwLocal = reconcileStopAuditConflict(
    { updatedAtIso: '2026-12-07T10:00:00Z', opdVerified: false, fields: { hasLighting: false } },
    { updatedAtIso: '2026-12-07T11:00:00Z', opdVerified: false, fields: { hasLighting: true } },
  );
  assert.equal(lwwLocal.winner, 'local');
  assert.equal(lwwLocal.fields.hasLighting, true);
});

test('compareVersionVectors and reconcileStopAuditConflict resolve concurrent dispersed node divergences deterministically', () => {
  assert.equal(
    compareVersionVectors({ nodeA: 2, nodeB: 1 }, { nodeA: 1, nodeB: 1 }),
    'after',
  );
  assert.equal(
    compareVersionVectors({ nodeA: 1, nodeB: 2 }, { nodeA: 2, nodeB: 1 }),
    'concurrent',
  );
  assert.deepEqual(
    mergeVersionVectors({ nodeA: 1, nodeB: 2 }, { nodeA: 2, nodeB: 1 }),
    { nodeA: 2, nodeB: 2 },
  );

  const concurrent = reconcileStopAuditConflict(
    {
      updatedAtIso: '2026-12-07T10:00:00Z',
      versionVector: { nodeA: 2, nodeB: 1 },
      fields: { hasShelter: false },
    },
    {
      updatedAtIso: '2026-12-07T10:05:00Z',
      versionVector: { nodeA: 1, nodeB: 2 },
      fields: { hasShelter: true, hasLighting: true },
    },
  );
  assert.equal(concurrent.relation, 'concurrent');
  assert.equal(concurrent.winner, 'local');
  assert.deepEqual(concurrent.versionVector, { nodeA: 2, nodeB: 2 });
  assert.equal(concurrent.fields.hasShelter, true);
  assert.equal(concurrent.fields.hasLighting, true);
});
