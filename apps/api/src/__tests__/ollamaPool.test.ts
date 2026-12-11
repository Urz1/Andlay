import assert from 'node:assert/strict';
import test from 'node:test';
import { SAMPLE_CITY_PACKS } from '@inclusive-mobility/shared';
import { OllamaPool } from '../agent/ollamaPool.js';
import { EXECUTOR_BUDGET_MS, runOpenClawAgentLoop } from '../agent/executor.js';

test('OllamaPool fails over from 503/OOM primary node to secondary node and enforces circuit breaker + cooldown', async () => {
  let primaryCalls = 0;
  let secondaryCalls = 0;
  let capturedBody: Record<string, unknown> | null = null;

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('http://primary:11434')) {
      primaryCalls += 1;
      return new Response('CUDA out of memory', { status: 503 });
    }
    secondaryCalls += 1;
    capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        message: { role: 'assistant', content: 'Route 42 is 2 stops away.' },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  const pool = new OllamaPool({
    nodeUrls: ['http://primary:11434', 'http://secondary:11434'],
    cooldownMs: 40,
    failureThreshold: 2,
    fetchImpl: mockFetch,
  });

  // Call 1: primary fails (1/2) -> fails over to secondary
  const res1 = await pool.chatWithFailover({
    messages: [{ role: 'user', content: 'Where is bus 42?' }],
    tools: [],
    signal: new AbortController().signal,
    startedAtMs: Date.now(),
  });
  assert.equal(res1.ok, true);
  if (res1.ok) {
    assert.equal(res1.nodeUrl, 'http://secondary:11434');
  }
  assert.equal(primaryCalls, 1);
  assert.equal(secondaryCalls, 1);
  assert.equal(capturedBody?.['keep_alive'], '10m');
  assert.deepEqual(capturedBody?.['options'], { temperature: 0.1, num_predict: 384 });

  // Call 2: primary fails (2/2) -> circuit breaker marks primary degraded
  await pool.chatWithFailover({
    messages: [{ role: 'user', content: 'Status?' }],
    tools: [],
    signal: new AbortController().signal,
    startedAtMs: Date.now(),
  });
  const statuses = pool.getNodeStatuses();
  assert.equal(statuses[0].healthy, false);
  assert.equal(statuses[1].healthy, true);

  // Call 3: primary skipped while degraded
  await pool.chatWithFailover({
    messages: [{ role: 'user', content: 'Next bus?' }],
    tools: [],
    signal: new AbortController().signal,
    startedAtMs: Date.now(),
  });
  assert.equal(primaryCalls, 2);
  assert.equal(secondaryCalls, 3);

  // After cooldown, primary auto-recovers
  await new Promise((r) => setTimeout(r, 55));
  const recovered = pool.getNodeStatuses();
  assert.equal(recovered[0].healthy, true);
});

test('agent loop enforces the 25s default budget and answers deterministically when Ollama stalls', async () => {
  assert.equal(EXECUTOR_BUDGET_MS, 25_000);

  const stalledFetch = ((_input: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      });
    })) as typeof fetch;

  const pool = new OllamaPool({
    nodeUrls: ['http://stalled:11434'],
    fetchImpl: stalledFetch,
  });

  const outcome = await runOpenClawAgentLoop({
    pack: SAMPLE_CITY_PACKS['addis-central-spine'],
    message: 'Take me to Megenagna',
    profiles: ['voice_first'],
    language: 'en',
    toolCtx: {
      getCityPack: (id) => SAMPLE_CITY_PACKS[id],
      liveDrivers: new Map(),
      hazardStore: [],
      outboxQueue: [],
    },
    pool,
    budgetMs: 40,
  });

  assert.equal(outcome.response.fallbackTriggered, true);
  assert.equal(outcome.fallbackReason, 'budget_exceeded');
  assert.ok(outcome.response.spokenSummary.length > 0, 'rider still gets an answer');
  assert.ok(outcome.response.latencyMs >= 30);
});
