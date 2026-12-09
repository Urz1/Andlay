import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AgentActionResponseSchema,
  SAMPLE_CITY_PACKS,
  type HazardReport,
  type LiveBusMarker,
  type OutboxMutation,
} from '@inclusive-mobility/shared';
import { MAX_AGENT_TURNS, runOpenClawAgentLoop } from '../agent/executor.js';
import { OllamaPool } from '../agent/ollamaPool.js';
import type { ToolExecutionContext } from '../agent/tools/index.js';

function createExecutorCtx(): ToolExecutionContext {
  const pdx = SAMPLE_CITY_PACKS['portland-transit-mall'];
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
    ]),
    hazardStore: [] as HazardReport[],
    outboxQueue: [] as OutboxMutation[],
    sharedBeacons: new Map(),
  };
}

function makeMockPool(responses: Array<Record<string, unknown>>): OllamaPool {
  let idx = 0;
  const mockFetch = (async () => {
    const payload = responses[Math.min(idx, responses.length - 1)];
    idx += 1;
    return new Response(JSON.stringify({ message: payload }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  return new OllamaPool({
    nodeUrls: ['http://mock-ollama:11434'],
    fetchImpl: mockFetch,
  });
}

test('(a) OpenClaw executor handles 1-turn direct structured answer conforming to AgentActionResponseSchema', async () => {
  const pool = makeMockPool([
    {
      role: 'assistant',
      content: JSON.stringify({
        spokenSummary: 'Take MAX-G from Union Station to OHSU.',
        visualCard: {
          title: 'Route MAX-G',
          subtitle: 'Direct light-rail service',
          routeCode: 'MAX-G',
          distanceUnit: 'miles',
        },
        activeAlerts: [],
      }),
    },
  ]);

  const res = await runOpenClawAgentLoop({
    pack: SAMPLE_CITY_PACKS['portland-transit-mall'],
    message: 'Take me to OHSU',
    profiles: ['voice_first'],
    language: 'en',
    toolCtx: createExecutorCtx(),
    pool,
  });

  assert.equal(res.turnsUsed, 1);
  assert.deepEqual(res.stateHistory, ['PLAN', 'SYNTHESIZE']);
  assert.equal(res.dedupShortCircuited, false);
  assert.equal(AgentActionResponseSchema.safeParse(res.response).success, true);
  assert.equal(res.response.visualCard.routeCode, 'MAX-G');
});

test('(b) OpenClaw executor executes 2-turn multi-tool chain (find_accessible_routes -> get_approaching_fleet -> SYNTHESIZE)', async () => {
  const pool = makeMockPool([
    {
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
    {
      role: 'assistant',
      content: 'Route MAX-G is approaching Union Station.',
    },
  ]);

  const res = await runOpenClawAgentLoop({
    pack: SAMPLE_CITY_PACKS['portland-transit-mall'],
    message: 'Wheelchair route to OHSU and approaching train',
    profiles: ['step_free'],
    language: 'en',
    toolCtx: createExecutorCtx(),
    pool,
  });

  assert.equal(res.turnsUsed, 2);
  assert.deepEqual(res.stateHistory, [
    'PLAN',
    'TOOL_CALL',
    'OBSERVE',
    'TOOL_CALL',
    'OBSERVE',
    'PLAN',
    'SYNTHESIZE',
  ]);
  assert.deepEqual(res.response.toolCallsExecuted, [
    'find_accessible_routes',
    'get_approaching_fleet',
  ]);
  assert.equal(res.response.fallbackTriggered, false);
  assert.ok(res.response.spokenSummary.includes('MAX-G'));
});

test('(c) OpenClaw executor detects duplicate tool calls and short-circuits to SYNTHESIZE', async () => {
  const duplicateCall = {
    function: {
      name: 'find_accessible_routes',
      arguments: {
        cityId: 'portland-transit-mall',
        destinationQuery: 'OHSU',
        accessibilityProfile: 'cognitive',
      },
    },
  };

  const pool = makeMockPool([
    { role: 'assistant', content: '', tool_calls: [duplicateCall] },
    { role: 'assistant', content: '', tool_calls: [duplicateCall] },
  ]);

  const res = await runOpenClawAgentLoop({
    pack: SAMPLE_CITY_PACKS['portland-transit-mall'],
    message: 'Go to OHSU',
    profiles: ['cognitive'],
    language: 'en',
    toolCtx: createExecutorCtx(),
    pool,
  });

  assert.equal(res.dedupShortCircuited, true);
  assert.equal(res.turnsUsed, 2);
  assert.equal(res.stateHistory[res.stateHistory.length - 1], 'SYNTHESIZE');
  assert.equal(res.response.toolCallsExecuted.length, 1);
  assert.equal(AgentActionResponseSchema.safeParse(res.response).success, true);
});

test('(d) OpenClaw executor enforces hard 3-turn cap and forces synthesis from observations', async () => {
  const pool = makeMockPool([
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          function: {
            name: 'find_accessible_routes',
            arguments: {
              cityId: 'portland-transit-mall',
              destinationQuery: 'OHSU',
              accessibilityProfile: 'voice_first',
            },
          },
        },
      ],
    },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          function: {
            name: 'get_approaching_fleet',
            arguments: {
              cityId: 'portland-transit-mall',
              routeIds: ['pdx-max-green'],
              stopId: 'pdx-union-station',
              accessibilityProfile: 'voice_first',
            },
          },
        },
      ],
    },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          function: {
            name: 'trigger_caregiver_beacon',
            arguments: {
              cityId: 'portland-transit-mall',
              routeId: 'pdx-max-green',
              currentStopId: 'pdx-union-station',
              etaMinutes: 4,
            },
          },
        },
      ],
    },
    // Should never reach a 4th turn
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          function: {
            name: 'resolve_ussd_query',
            arguments: { cityId: 'portland-transit-mall', destinationQuery: 'OHSU', page: 0 },
          },
        },
      ],
    },
  ]);

  const res = await runOpenClawAgentLoop({
    pack: SAMPLE_CITY_PACKS['portland-transit-mall'],
    message: 'Full check',
    profiles: ['voice_first'],
    language: 'en',
    toolCtx: createExecutorCtx(),
    pool,
  });

  assert.equal(res.turnsUsed, MAX_AGENT_TURNS);
  assert.equal(res.response.toolCallsExecuted.length, 3);
  assert.equal(res.stateHistory[res.stateHistory.length - 1], 'SYNTHESIZE');
  assert.equal(AgentActionResponseSchema.safeParse(res.response).success, true);
});
