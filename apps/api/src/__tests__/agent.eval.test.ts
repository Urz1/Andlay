import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AGENT_PROFILE_MAX_CHARS,
  AgentActionResponseSchema,
  assessRouteAndFleet,
  SAMPLE_CITY_PACKS,
  type AccessibilityProfile,
  type HazardReport,
  type LiveBusMarker,
  type OutboxMutation,
} from '@inclusive-mobility/shared';
import { runOpenClawAgentLoop } from '../agent/executor.js';
import { OllamaPool } from '../agent/ollamaPool.js';
import type { ToolExecutionContext } from '../agent/tools/index.js';
import { clearTelemetrySpans, getRecentTelemetrySpans } from '../telemetry.js';

function createEvalCtx(): ToolExecutionContext {
  const pdx = SAMPLE_CITY_PACKS['portland-transit-mall'];
  const kgl = SAMPLE_CITY_PACKS['kigali-green-corridor'];
  return {
    getCityPack: (id: string) => SAMPLE_CITY_PACKS[id],
    liveDrivers: new Map<string, LiveBusMarker>([
      [
        'drv-pdx-1',
        {
          driverId: 'drv-pdx-1',
          cityId: pdx.city.id,
          routeId: pdx.routes[0].id,
          routeCode: pdx.routes[0].code,
          directionId: '0',
          headsign: pdx.routes[0].name,
          lat: 45.5189,
          lon: -122.6793,
          headingDeg: 0,
          speedKmh: 28,
          headingTowardRider: true,
          updatedAtIso: new Date().toISOString(),
        },
      ],
      [
        'drv-kgl-1',
        {
          driverId: 'drv-kgl-1',
          cityId: kgl.city.id,
          routeId: kgl.routes[0].id,
          routeCode: kgl.routes[0].code,
          directionId: '0',
          headsign: kgl.routes[0].name,
          lat: -1.9441,
          lon: 30.0619,
          headingDeg: 275,
          speedKmh: 24,
          headingTowardRider: true,
          updatedAtIso: new Date().toISOString(),
        },
      ],
    ]),
    hazardStore: [] as HazardReport[],
    outboxQueue: [] as OutboxMutation[],
    sharedBeacons: new Map(),
  };
}

test('Agent Eval Harness: 16 scenarios across 5 profiles, 3 tenants, phonetic queries, multi-tool chains, OOM failover, self-correction & <50ms fallback', async () => {
  // Warm network indexes & JIT paths (matches API server startup / city-pack load lifecycle)
  for (const cid of ['portland-transit-mall', 'kigali-green-corridor', 'addis-central-spine']) {
    assessRouteAndFleet({
      pack: SAMPLE_CITY_PACKS[cid],
      profiles: ['voice_first'],
      originQuery: '',
      destinationQuery: 'center',
    });
  }

  const ctx = createEvalCtx();
  const fallbackLatencies: number[] = [];

  // Scenarios 1-10: 5 profiles x 2 tenants (Portland miles & Kigali km) + phonetic/ambiguous destinations
  const matrix: Array<{ cityId: string; profile: AccessibilityProfile; query: string }> = [
    { cityId: 'portland-transit-mall', profile: 'voice_first', query: 'take me to ohsu' },
    { cityId: 'portland-transit-mall', profile: 'visual_haptic', query: 'pioneer sq train' },
    { cityId: 'portland-transit-mall', profile: 'step_free', query: 'wheelchair route to ohsu' },
    { cityId: 'portland-transit-mall', profile: 'cognitive', query: 'simple way to ohsu' },
    { cityId: 'portland-transit-mall', profile: 'simplified', query: 'union station to ohsu' },
    { cityId: 'kigali-green-corridor', profile: 'voice_first', query: 'nyabugogo to kimironko' },
    { cityId: 'kigali-green-corridor', profile: 'visual_haptic', query: 'kigali cbd bus' },
    { cityId: 'kigali-green-corridor', profile: 'step_free', query: 'step free to kimironko' },
    { cityId: 'kigali-green-corridor', profile: 'cognitive', query: 'easy bus to kimironko' },
    { cityId: 'addis-central-spine', profile: 'simplified', query: 'jemmo to megenegna' },
  ];

  for (const s of matrix) {
    const t0 = performance.now();
    const offlinePool = new OllamaPool({
      nodeUrls: ['http://offline:11434'],
      fetchImpl: (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
    });
    const res = await runOpenClawAgentLoop({
      pack: SAMPLE_CITY_PACKS[s.cityId],
      message: s.query,
      profiles: [s.profile],
      language: 'en',
      toolCtx: ctx,
      pool: offlinePool,
    });
    const elapsed = performance.now() - t0;
    fallbackLatencies.push(elapsed);

    assert.equal(AgentActionResponseSchema.safeParse(res.response).success, true);
    assert.equal(res.response.fallbackTriggered, true);
    assert.ok(res.response.spokenSummary.length <= AGENT_PROFILE_MAX_CHARS[s.profile]);
    if (s.profile === 'visual_haptic') assert.equal(res.response.spokenSummary, '');
  }

  // Scenario 11-12: Multi-tool chaining (route -> fleet -> hazard)
  let chainTurn = 0;
  const chainPool = new OllamaPool({
    nodeUrls: ['http://primary:11434'],
    fetchImpl: (async () => {
      chainTurn += 1;
      if (chainTurn === 1) {
        return new Response(
          JSON.stringify({
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  function: {
                    name: 'find_accessible_routes',
                    arguments: {
                      cityId: 'portland-transit-mall',
                      originStopId: 'pdx-union-station',
                      destinationQuery: 'OHSU',
                      accessibilityProfile: 'step_free',
                    },
                  },
                },
                {
                  function: {
                    name: 'get_approaching_fleet',
                    arguments: {
                      cityId: 'portland-transit-mall',
                      routeIds: ['pdx-max-green'],
                      stopId: 'pdx-union-station',
                      accessibilityProfile: 'step_free',
                    },
                  },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (chainTurn === 2) {
        return new Response(
          JSON.stringify({
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  function: {
                    name: 'report_corridor_hazard',
                    arguments: {
                      cityId: 'portland-transit-mall',
                      stopId: 'pdx-pioneer-sq',
                      hazardType: 'broken_ramp',
                      severity: 'high',
                    },
                  },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          message: {
            role: 'assistant',
            content: 'Route MAX-G verified step-free and ramp hazard flagged.',
          },
        }),
        { status: 200 },
      );
    }) as typeof fetch,
  });

  const chainRes = await runOpenClawAgentLoop({
    pack: SAMPLE_CITY_PACKS['portland-transit-mall'],
    message: 'Route to OHSU, check fleet, and report broken ramp at Pioneer Sq',
    profiles: ['step_free'],
    language: 'en',
    toolCtx: ctx,
    pool: chainPool,
  });
  assert.equal(chainRes.turnsUsed, 3);
  assert.deepEqual(chainRes.response.toolCallsExecuted, [
    'find_accessible_routes',
    'get_approaching_fleet',
    'report_corridor_hazard',
  ]);

  // Scenario 13: Primary Ollama node OOM -> secondary pool failover
  const oomPool = new OllamaPool({
    nodeUrls: ['http://oom-primary:11434', 'http://healthy-secondary:11434'],
    fetchImpl: (async (url: string | URL | Request) => {
      if (String(url).startsWith('http://oom-primary:11434')) {
        return new Response('CUDA out of memory', { status: 500 });
      }
      return new Response(
        JSON.stringify({
          message: { role: 'assistant', content: 'KG-101 arriving in 3 min.' },
        }),
        { status: 200 },
      );
    }) as typeof fetch,
  });
  const oomRes = await runOpenClawAgentLoop({
    pack: SAMPLE_CITY_PACKS['kigali-green-corridor'],
    message: 'Bus to Kimironko',
    profiles: ['voice_first'],
    language: 'en',
    toolCtx: ctx,
    pool: oomPool,
  });
  assert.equal(oomRes.response.fallbackTriggered, false);
  assert.ok(oomRes.response.spokenSummary.includes('KG-101'));

  // Scenario 14: Malformed LLM tool arguments -> graceful self-correction on turn 2
  let malTurn = 0;
  const selfCorrectPool = new OllamaPool({
    nodeUrls: ['http://self-correct:11434'],
    fetchImpl: (async () => {
      malTurn += 1;
      if (malTurn === 1) {
        return new Response(
          JSON.stringify({
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  function: {
                    name: 'find_accessible_routes',
                    arguments: {
                      cityId: 'portland-transit-mall',
                      destinationQuery: 'OHSU',
                      accessibilityProfile: 'invalid_hallucinated_profile',
                    },
                  },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          message: {
            role: 'assistant',
            content: '',
            tool_calls: [
              {
                function: {
                  name: 'find_accessible_routes',
                  arguments: {
                    cityId: 'portland-transit-mall',
                    destinationQuery: 'OHSU',
                    accessibilityProfile: 'step_free',
                  },
                },
              },
            ],
          },
        }),
        { status: 200 },
      );
    }) as typeof fetch,
  });
  const selfCorrectRes = await runOpenClawAgentLoop({
    pack: SAMPLE_CITY_PACKS['portland-transit-mall'],
    message: 'Route to OHSU',
    profiles: ['step_free'],
    language: 'en',
    toolCtx: ctx,
    pool: selfCorrectPool,
  });
  assert.equal(selfCorrectRes.response.activeAlerts.length >= 1, true);
  assert.equal(selfCorrectRes.response.visualCard.routeCode, 'MAX-G');

  // Scenario 15: Mid-trip 16s timeout -> <50ms local fallback
  const timeoutPool = new OllamaPool({
    nodeUrls: ['http://slow-node:11434'],
    fetchImpl: ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      })) as typeof fetch,
  });
  const timeoutRes = await runOpenClawAgentLoop({
    pack: SAMPLE_CITY_PACKS['portland-transit-mall'],
    message: 'Route to OHSU',
    profiles: ['voice_first'],
    language: 'en',
    toolCtx: ctx,
    pool: timeoutPool,
    budgetMs: 25,
  });
  assert.equal(timeoutRes.response.fallbackTriggered, true);
  assert.ok(timeoutRes.response.spokenSummary.includes('MAX-G'));

  const avgFallbackMs =
    fallbackLatencies.reduce((a, b) => a + b, 0) / fallbackLatencies.length;
  console.log(`[agent.eval] avgFallbackMs=${avgFallbackMs.toFixed(2)}ms across ${fallbackLatencies.length} scenarios`);
  assert.ok(avgFallbackMs < 50, `Expected <50ms average fallback latency, got ${avgFallbackMs.toFixed(2)}ms`);

  // Scenario 16: Concurrent load (25 parallel runs) -> 0 sampling gaps & complete OpenLIT tags
  clearTelemetrySpans();
  await Promise.all(
    Array.from({ length: 25 }, (_, i) =>
      runOpenClawAgentLoop({
        pack: SAMPLE_CITY_PACKS[i % 2 === 0 ? 'portland-transit-mall' : 'kigali-green-corridor'],
        message: 'Check route',
        profiles: ['voice_first'],
        language: 'en',
        toolCtx: ctx,
        pool: oomPool,
      }),
    ),
  );
  const spans = getRecentTelemetrySpans();
  const rootSpans = spans.filter((s) => s.name === 'agent.executor');
  assert.equal(rootSpans.length, 25);
  for (const s of rootSpans) {
    assert.equal(s.sampled, true);
    assert.ok(s.attributes['tenant.city_id']);
    assert.ok(s.attributes['accessibility_profile']);
    assert.ok(typeof s.attributes['agent.turn_count'] === 'number');
    assert.ok(typeof s.attributes['agent.tools_called'] === 'string');
    assert.ok(typeof s.attributes['agent.fallback_triggered'] === 'boolean');
    assert.ok(typeof s.attributes['agent.fallback_reason'] === 'string');
    assert.ok(typeof s.attributes['ollama.node_id'] === 'string');
  }
});
