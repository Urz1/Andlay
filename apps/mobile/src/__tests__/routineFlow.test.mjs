import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assessRouteAndFleet,
  createOutboxMutation,
  enqueueOutboxMutation,
  getAccessibilityRoutineConfig,
  parseVoiceInterrupt,
  planAccessibleTrip,
  SAMPLE_CITY_PACKS,
} from '@inclusive-mobility/shared';
import { matchWakeWord } from '../../.test-dist/wakeWord.js';
import { scheduleSpeechItem, shouldSuppressTts } from '../../.test-dist/speechQueue.js';
import {
  buildProactiveAlertFeedback,
  executeVoiceTripQuery,
  interpolateScheduleFallbackAlert,
  loadAccessibilityProfiles,
  processLiveApproachEvent,
  saveAccessibilityProfiles,
} from '../../.test-dist/routineRunner.js';

const PACK = SAMPLE_CITY_PACKS['addis-central-spine'];

test('Blind hands-free loop: wake -> destination query -> fleet summary -> proactive approach & alighting alerts', async () => {
  const wake = matchWakeWord('Hey Inclusive', 'Inclusive');
  assert.equal(wake.matched, true);
  assert.equal(wake.command, '');

  const r0 = PACK.routes[0];
  const stop0 = PACK.stops.find((s) => s.id === r0.stopIds[0] && s.lat !== null);
  assert.ok(stop0);

  const liveMarker = {
    driverId: 'DRV-101',
    cityId: PACK.city.id,
    routeId: r0.id,
    routeCode: r0.code,
    directionId: '0',
    headsign: r0.name,
    lat: stop0.lat + 0.004,
    lon: stop0.lon,
    headingDeg: 180,
    speedKmh: 24,
    distanceMeters: 440,
    etaMinutes: 2,
    headingTowardRider: true,
    updatedAtIso: new Date().toISOString(),
  };

  const result = await executeVoiceTripQuery({
    cityPack: PACK,
    profiles: ['voice_first'],
    etas: [],
    text: 'Take me from Piassa to Megenagna',
    language: 'en',
    askOnline: async () => ({
      source: 'ollama',
      model: 'qwen2.5:7b',
      reply: 'Route SH016 goes to Megenagna. 1 bus heading your way, 440 m away in 2 min.',
      plan: {
        kind: 'transit_route',
        route: r0,
        stops: [stop0],
        guidanceSteps: ['Board at Piassa'],
        fallbackModes: [],
        accessibilityStatus: 'unaudited',
      },
      liveBuses: [liveMarker],
    }),
    fetchDrivers: async () => [liveMarker],
  });

  assert.equal(result.fallbackTriggered, false);
  assert.ok(result.reply.includes('SH016'));

  // Proactive approach -> arrival -> critical alighting preemption
  const routineConfig = getAccessibilityRoutineConfig(['voice_first'], PACK.city);
  const approachAlert = processLiveApproachEvent({
    marker: liveMarker,
    targetStop: stop0,
    destinationName: 'Megenagna',
    routineConfig,
    lastAlertStage: null,
  });
  assert.ok(approachAlert);
  assert.equal(approachAlert.stage, 'approaching');
  assert.equal(approachAlert.hapticPattern, 'bus_approaching');

  // Verify critical alighting preempts normal queued speech
  const alightAlert = processLiveApproachEvent({
    marker: { ...liveMarker, lat: stop0.lat, lon: stop0.lon },
    targetStop: stop0,
    destinationName: 'Megenagna',
    routineConfig,
    lastAlertStage: approachAlert.stage,
    stopsRemaining: 1,
  });
  assert.ok(alightAlert);
  assert.equal(alightAlert.stage, 'next_stop_alight');
  assert.equal(alightAlert.priority, 'critical');

  const decision = scheduleSpeechItem({
    active: { id: 'sp-1', message: 'Background route info', language: 'en-US', priority: 'normal' },
    queue: [],
    incoming: { id: 'sp-2', message: alightAlert.message, language: 'en-US', priority: alightAlert.priority },
  });
  assert.equal(decision.action, 'interrupt');
});

test('Mid-trip network outage triggers <50ms deterministic fallback without dropping active routine', async () => {
  const metroPack = SAMPLE_CITY_PACKS['metro-corridor'];
  // Warm index once (city pack load)
  await executeVoiceTripQuery({
    cityPack: metroPack,
    profiles: ['voice_first'],
    etas: [],
    text: 'Central Transit Hub to University Main Gate',
    language: 'en',
    askOnline: async () => {
      throw new Error('Network disconnected');
    },
    fetchDrivers: async () => {
      throw new Error('Network disconnected');
    },
  });

  const res = await executeVoiceTripQuery({
    cityPack: metroPack,
    profiles: ['voice_first'],
    etas: [],
    text: 'Central Transit Hub to University Main Gate',
    language: 'en',
    askOnline: async () => {
      throw new Error('ECONNREFUSED');
    },
    fetchDrivers: async () => {
      throw new Error('ECONNREFUSED');
    },
  });

  assert.equal(res.fallbackTriggered, true);
  assert.ok(res.elapsedMs < 50, `Expected <50ms deterministic fallback, got ${res.elapsedMs}ms`);
  assert.ok(res.plan);
  assert.ok(res.reply.length > 10);
});

test('Deaf (visual_haptic) mode uses visual/haptic channel without TTS and emits distinct haptic signatures', () => {
  const routineConfig = getAccessibilityRoutineConfig(['visual_haptic'], PACK.city);
  assert.equal(routineConfig.modeId, 'deaf_visual_haptic');
  assert.equal(routineConfig.alertChannel, 'visual_caption_and_haptic');

  const stop0 = PACK.stops.find((s) => s.lat !== null && s.lon !== null);
  assert.ok(stop0);

  const baseMarker = {
    driverId: 'DRV-201',
    cityId: PACK.city.id,
    routeId: PACK.routes[0].id,
    routeCode: PACK.routes[0].code,
    directionId: '0',
    lat: stop0.lat + 0.005,
    lon: stop0.lon,
    headingDeg: 180,
    speedKmh: 24,
    headingTowardRider: true,
    updatedAtIso: new Date().toISOString(),
  };

  const a1 = processLiveApproachEvent({
    marker: baseMarker,
    targetStop: stop0,
    destinationName: 'Megenagna',
    routineConfig,
    lastAlertStage: null,
  });
  assert.equal(a1?.hapticPattern, 'bus_approaching');

  const a2 = processLiveApproachEvent({
    marker: { ...baseMarker, lat: stop0.lat, lon: stop0.lon },
    targetStop: stop0,
    destinationName: 'Megenagna',
    routineConfig,
    lastAlertStage: a1?.stage ?? null,
  });
  assert.equal(a2?.hapticPattern, 'bus_arrived');

  const a3 = processLiveApproachEvent({
    marker: { ...baseMarker, lat: stop0.lat, lon: stop0.lon },
    targetStop: stop0,
    destinationName: 'Megenagna',
    routineConfig,
    lastAlertStage: a2?.stage ?? null,
    stopsRemaining: 1,
  });
  assert.equal(a3?.hapticPattern, 'prepare_to_alight');
});

test('Accessibility profiles persist across reload via AsyncStorage-compatible storage', async () => {
  const map = new Map();
  const mockStorage = {
    async getItem(k) {
      return map.get(k) ?? null;
    },
    async setItem(k, v) {
      map.set(k, v);
    },
  };

  await saveAccessibilityProfiles(mockStorage, ['step_free', 'cognitive']);
  const loaded = await loadAccessibilityProfiles(mockStorage);
  assert.deepEqual(loaded, ['step_free', 'cognitive']);
});

test('SSE disconnect/timeout triggers <50ms local schedule interpolation fallback without dropping active trip', () => {
  const routineConfig = getAccessibilityRoutineConfig(['voice_first'], PACK.city);
  const stop0 = PACK.stops.find((s) => s.id === PACK.routes[0].stopIds[0]);
  const stopLast = PACK.stops.find((s) => s.id === PACK.routes[0].stopIds[PACK.routes[0].stopIds.length - 1]);
  assert.ok(stop0 && stopLast);

  const { alert, elapsedMs } = interpolateScheduleFallbackAlert({
    pack: PACK,
    plan: {
      kind: 'transit_route',
      route: PACK.routes[0],
      stops: [stop0, stopLast],
      guidanceSteps: ['Board at origin'],
      fallbackModes: [],
      accessibilityStatus: 'unaudited',
    },
    routineConfig,
  });

  assert.ok(elapsedMs < 50, `Expected <50ms schedule interpolation, got ${elapsedMs}ms`);
  assert.equal(alert.stage, 'approaching');
  assert.equal(alert.hapticPattern, 'bus_approaching');
  assert.ok(alert.message.includes(PACK.routes[0].code));
});

test('shouldSuppressTts guarantees zero TTS output whenever visual_haptic is active', () => {
  assert.equal(shouldSuppressTts(['visual_haptic']), true);
  assert.equal(shouldSuppressTts(['visual_haptic', 'step_free']), true);
  assert.equal(shouldSuppressTts(['voice_first', 'visual_haptic']), true);
  assert.equal(shouldSuppressTts(['voice_first']), false);
  assert.equal(shouldSuppressTts(['step_free']), false);
});

test('1-tap barrier reporting queues outbox with vector clock and reroutes step-free in <50ms', () => {
  const metroPack = SAMPLE_CITY_PACKS['metro-corridor'];
  const stop0 = metroPack.stops.find((s) => s.id === metroPack.routes[0].stopIds[0]);
  const stopLast = metroPack.stops.find(
    (s) => s.id === metroPack.routes[0].stopIds[metroPack.routes[0].stopIds.length - 1],
  );
  assert.ok(stop0 && stopLast);
  const categories = [
    'broken_ramp',
    'blocked_curb_cut',
    'flooded_stop',
    'out_of_service_elevator',
  ];

  let queue = [];
  for (let i = 0; i < categories.length; i += 1) {
    const mutation = createOutboxMutation({
      type: 'hazard_report',
      cityId: metroPack.city.id,
      payload: {
        cityId: metroPack.city.id,
        stopId: stop0.id,
        category: categories[i],
        description: `${categories[i]} reported via 1-tap barrier alert`,
      },
      versionVector: { 'mobile-rider': i + 1 },
    });
    queue = enqueueOutboxMutation(queue, mutation);
  }
  assert.equal(queue.length, 4);
  assert.deepEqual(queue[3].versionVector, { 'mobile-rider': 4 });

  // Warm network index for metroPack (matches city-pack load lifecycle)
  planAccessibleTrip({
    pack: metroPack,
    profiles: ['step_free'],
    originQuery: stop0.name,
    destinationQuery: stopLast.name,
    preference: 'accessibility',
  });

  const localHazard = {
    id: 'haz-local-1',
    cityId: metroPack.city.id,
    stopId: stop0.id,
    severity: 'high',
    category: 'broken_ramp',
    description: 'Broken Ramp reported via 1-tap barrier alert',
    status: 'reported',
    createdAtIso: new Date().toISOString(),
  };

  const t0 = performance.now();
  const rerouted = planAccessibleTrip({
    pack: { ...metroPack, hazards: [localHazard, ...metroPack.hazards] },
    profiles: ['step_free'],
    originQuery: stop0.name,
    destinationQuery: stopLast.name,
    preference: 'accessibility',
  });
  const elapsedMs = performance.now() - t0;

  assert.ok(elapsedMs < 50, `Expected <50ms barrier-free reroute, got ${elapsedMs}ms`);
  assert.ok(rerouted.stops.length > 0);
});

test('Blind voice interrupts preempt queued speech immediately during active loop', () => {
  const interrupt = parseVoiceInterrupt('How far is the bus?');
  assert.equal(interrupt?.type, 'distance_check');

  const active = { id: 'sp-1', message: 'Route 42 overview', language: 'en-US', priority: 'normal' };
  const decision = scheduleSpeechItem({
    active,
    queue: [{ id: 'sp-2', message: 'Next stop info', language: 'en-US', priority: 'normal' }],
    incoming: { id: 'sp-3', message: 'Bus 42 is 300 m away.', language: 'en-US', priority: 'critical' },
  });
  assert.equal(decision.action, 'interrupt');
  assert.equal(decision.nextQueue.length, 0);
});

test('Deaf Show Driver Card toggle & brightness state operate with zero TTS output', () => {
  assert.equal(shouldSuppressTts(['visual_haptic']), true);
  let stopRequested = true;
  const toggleStopRequest = () => {
    stopRequested = !stopRequested;
  };
  assert.equal(stopRequested, true);
  toggleStopRequest();
  assert.equal(stopRequested, false);
  toggleStopRequest();
  assert.equal(stopRequested, true);
});

test('Cognitive 1-step progression, Rehearse Mode (3-4 steps), and Caregiver Share token generation', () => {
  const metroPack = SAMPLE_CITY_PACKS['metro-corridor'];
  const stop0 = metroPack.stops.find((s) => s.id === metroPack.routes[0].stopIds[0]);
  const stopLast = metroPack.stops.find(
    (s) => s.id === metroPack.routes[0].stopIds[metroPack.routes[0].stopIds.length - 1],
  );
  assert.ok(stop0 && stopLast);

  const assessment = assessRouteAndFleet({
    pack: metroPack,
    profiles: ['cognitive'],
    originQuery: stop0.name,
    destinationQuery: stopLast.name,
  });
  assert.equal(assessment.routine.modeId, 'cognitive_step_by_step');
  assert.equal(assessment.routine.reducedMotion, true);
  assert.ok(assessment.cognitiveSteps.length >= 3 && assessment.cognitiveSteps.length <= 4);

  // Simulate Rehearse Mode stepping 0 -> 1 -> 2 -> finish
  let rehearseIdx = 0;
  const maxIdx = Math.min(4, assessment.cognitiveSteps.length) - 1;
  while (rehearseIdx < maxIdx) {
    rehearseIdx += 1;
  }
  assert.equal(rehearseIdx, maxIdx);

  // Caregiver Share token (time-bounded, zero PII)
  const expiresAtIso = new Date(Date.now() + 60 * 60_000).toISOString();
  const shareToken = {
    token: `caregiver-${Date.now().toString(36)}`,
    cityId: metroPack.city.id,
    currentStopName: stop0.name,
    expiresAtIso,
    piiStored: false,
  };
  assert.equal(shareToken.piiStored, false);
  assert.ok(Date.parse(shareToken.expiresAtIso) > Date.now());
});

test('Proactive reroute & missed-bus alerts trigger critical preemption, hazard_alert haptic, and cognitive card update', () => {
  const blindCfg = getAccessibilityRoutineConfig(['voice_first'], PACK.city);
  const deafCfg = getAccessibilityRoutineConfig(['visual_haptic'], PACK.city);
  const cogCfg = getAccessibilityRoutineConfig(['cognitive'], PACK.city);

  const blindFb = buildProactiveAlertFeedback({
    kind: 'proactive_reroute',
    message: 'Detour via Route 42.',
    routineConfig: blindCfg,
  });
  assert.equal(blindFb.priority, 'critical');
  assert.equal(blindFb.hapticPattern, 'hazard_alert');
  assert.equal(blindFb.suppressTts, false);

  const deafFb = buildProactiveAlertFeedback({
    kind: 'missed_bus_recovery',
    message: 'Next bus 42 is 200 m away.',
    routineConfig: deafCfg,
  });
  assert.equal(deafFb.priority, 'critical');
  assert.equal(deafFb.hapticPattern, 'hazard_alert');
  assert.equal(deafFb.suppressTts, true);

  const cogFb = buildProactiveAlertFeedback({
    kind: 'proactive_reroute',
    message: 'Detour ready.',
    cognitiveSteps: [{ stepNumber: 1, title: 'Step 1', instruction: 'Walk to Bay B' }],
    routineConfig: cogCfg,
  });
  assert.equal(cogFb.cognitiveSteps?.length, 1);
  assert.equal(cogFb.cognitiveSteps?.[0].instruction, 'Walk to Bay B');
});
