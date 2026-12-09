import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FieldTelemetryBatcher,
  MAX_TELEMETRY_BUFFER,
} from '../../.test-dist/fieldTelemetry.js';

test('FieldTelemetryBatcher caps buffer, flushes batches, and retains events on offline failure', async () => {
  const sentPayloads = [];
  let shouldFail = true;

  const batcher = new FieldTelemetryBatcher(
    () => 'http://localhost:4000/v1/telemetry/batch',
    async (_url, init) => {
      if (shouldFail) throw new Error('Offline');
      sentPayloads.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ accepted: true }), { status: 202 });
    },
  );

  // Offline: retains up to MAX_TELEMETRY_BUFFER without throwing
  for (let i = 0; i < MAX_TELEMETRY_BUFFER + 12; i += 1) {
    batcher.record({ kind: 'routing_latency', durationMs: 12 + i });
  }
  assert.equal(batcher.getBufferedCount(), MAX_TELEMETRY_BUFFER);

  // Online flush drains buffer cleanly
  shouldFail = false;
  const res = await batcher.flush();
  assert.equal(res.ok, true);
  assert.equal(res.sent, MAX_TELEMETRY_BUFFER);
  assert.equal(batcher.getBufferedCount(), 0);
  assert.equal(sentPayloads[0].events.length, MAX_TELEMETRY_BUFFER);
});
