import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AGENT_PROFILE_MAX_CHARS,
  SAMPLE_CITY_PACKS,
  type AccessibilityProfile,
  type HazardReport,
  type LiveBusMarker,
  type OutboxMutation,
} from '@inclusive-mobility/shared';
import { runOpenClawAgentLoop } from '../agent/executor.js';
import { OllamaPool } from '../agent/ollamaPool.js';
import { buildOpenClawSystemPrompt } from '../agent/prompts.js';
import type { ToolExecutionContext } from '../agent/tools/index.js';

test('Same transit query produces distinct, compliant prompts and sanitized outputs across all 5 accessibility profiles', async () => {
  const pdx = SAMPLE_CITY_PACKS['portland-transit-mall'];
  const profiles: AccessibilityProfile[] = [
    'voice_first',
    'visual_haptic',
    'step_free',
    'cognitive',
    'simplified',
  ];

  const prompts = profiles.map((p) =>
    buildOpenClawSystemPrompt({ pack: pdx, profiles: [p], language: 'en' }),
  );
  // All 5 prompts are distinct
  assert.equal(new Set(prompts).size, 5);
  assert.ok(prompts[0].includes('blind_voice_first'));
  assert.ok(prompts[1].includes('visual_haptic'));
  assert.ok(prompts[2].includes('1.5x boarding lead time'));
  assert.ok(prompts[3].includes('3-4 short, plain-language sentences'));
  assert.ok(prompts[4].includes('3GPP character budgeting'));

  const ctx: ToolExecutionContext = {
    getCityPack: (id: string) => SAMPLE_CITY_PACKS[id],
    liveDrivers: new Map<string, LiveBusMarker>(),
    hazardStore: [] as HazardReport[],
    outboxQueue: [] as OutboxMutation[],
    sharedBeacons: new Map(),
  };

  const outputs: Record<string, string> = {};
  for (const profile of profiles) {
    let capturedSystem = '';
    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const reqBody = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      capturedSystem = reqBody.messages[0]?.content ?? '';
      return new Response(
        JSON.stringify({
          message: {
            role: 'assistant',
            content: JSON.stringify({
              spokenSummary:
                '**MAX-G** 🚊 is 0.4 miles away in 2 min. Low-floor ramp verified with <8% grade. Walk to Platform A. Board calmly.',
              visualCard: {
                title: 'Route MAX-G 🚊',
                subtitle: '0.4 miles · 2 min',
                routeCode: 'MAX-G',
                distanceUnit: 'miles',
              },
              cognitiveSteps: [
                { stepNumber: 1, title: 'Walk', instruction: 'Go to Platform A.' },
                { stepNumber: 2, title: 'Board', instruction: 'Board MAX-G.' },
              ],
              activeAlerts: [],
            }),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const res = await runOpenClawAgentLoop({
      pack: pdx,
      message: 'How do I get from Union Station to OHSU?',
      profiles: [profile],
      language: 'en',
      toolCtx: ctx,
      pool: new OllamaPool({ nodeUrls: ['http://mock:11434'], fetchImpl: mockFetch }),
    });

    assert.ok(capturedSystem.includes('Portland Transit Mall'));
    assert.ok(!res.response.spokenSummary.includes('**'));
    assert.ok(!res.response.spokenSummary.includes('🚊'));
    assert.ok(res.response.spokenSummary.length <= AGENT_PROFILE_MAX_CHARS[profile]);
    outputs[profile] = res.response.spokenSummary;
  }

  assert.equal(outputs.visual_haptic, '');
  assert.ok(outputs.voice_first.length > 0);
  assert.ok(outputs.cognitive.length > 0);
});
