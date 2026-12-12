import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AGENT_PROFILE_MAX_CHARS,
  assessRouteAndFleet,
  evaluateApproachThreshold,
  formatDistanceForUnit,
  getAccessibilityRoutineConfig,
  parseVoiceInterrupt,
  sanitizeAgentOutputForProfile,
  stripMarkdownAndEmojis,
} from '../routine.js';
import { SAMPLE_CITY_PACKS } from '../samplePack.js';
import type { LiveBusMarker } from '../schemas.js';
import { validateUssdPayload } from '../ussd.js';

const PACK = SAMPLE_CITY_PACKS['addis-central-spine'];

function buildLiveFleet(): LiveBusMarker[] {
  const r0 = PACK.routes[0];
  return [
    {
      driverId: 'DRV-101',
      cityId: PACK.city.id,
      routeId: r0.id,
      routeCode: r0.code,
      directionId: '0',
      headsign: r0.name,
      lat: 9.033,
      lon: 38.75,
      headingDeg: 90,
      speedKmh: 24,
      distanceMeters: 480,
      etaMinutes: 2,
      headingTowardRider: true,
      updatedAtIso: new Date().toISOString(),
    },
    {
      driverId: 'DRV-102',
      cityId: PACK.city.id,
      routeId: r0.id,
      routeCode: r0.code,
      directionId: '0',
      headsign: r0.name,
      lat: 9.029,
      lon: 38.745,
      headingDeg: 90,
      speedKmh: 22,
      distanceMeters: 1450,
      etaMinutes: 5,
      headingTowardRider: true,
      updatedAtIso: new Date().toISOString(),
    },
  ];
}

test('End-to-end routines adapt input, routing, alerts, and units across all 5 disability profiles', () => {
  const fleet = buildLiveFleet();
  const profiles = ['voice_first', 'visual_haptic', 'step_free', 'cognitive', 'simplified'] as const;
  // Warm WeakMap network index (matches app city-pack load lifecycle)
  assessRouteAndFleet({
    pack: PACK,
    profiles: ['voice_first'],
    originQuery: 'Piassa',
    destinationQuery: 'Megenagna',
    liveDrivers: fleet,
  });

  for (const profile of profiles) {
    const activePack =
      profile === 'step_free' ? SAMPLE_CITY_PACKS['metro-corridor'] : PACK;
    const metroOrig = activePack.stops.find(
      (s) => s.id === activePack.routes[0].stopIds[0],
    )!.name;
    const metroDest = activePack.stops.find(
      (s) => s.id === activePack.routes[0].stopIds[activePack.routes[0].stopIds.length - 1],
    )!.name;
    const activeOrigin = profile === 'step_free' ? metroOrig : 'Piassa';
    const activeDest = profile === 'step_free' ? metroDest : 'Megenagna';
    const activeFleet =
      profile === 'step_free'
        ? [
            {
              ...fleet[0],
              cityId: activePack.city.id,
              routeId: activePack.routes[0].id,
              routeCode: activePack.routes[0].code,
            },
          ]
        : fleet;

    const t0 = performance.now();
    const res = assessRouteAndFleet({
      pack: activePack,
      profiles: [profile],
      originQuery: activeOrigin,
      destinationQuery: activeDest,
      liveDrivers: activeFleet,
    });
    const elapsedMs = performance.now() - t0;

    // Deterministic offline parity: generous bound so a loaded CI machine does not flake
    assert.ok(elapsedMs < 250, `${profile} took ${elapsedMs.toFixed(1)}ms (>250ms)`);
    assert.ok(res.matchingRouteCodes.length >= 1);
    assert.ok(res.spokenSummary.length > 10);
    assert.equal(res.cognitiveSteps.length, 3);
    assert.ok(res.ussdPages.length >= 1);
    for (const page of res.ussdPages) {
      assert.equal(validateUssdPayload(page).valid, true);
    }
  }

  // Verify tenant unit switching (km vs miles)
  const usConfig = getAccessibilityRoutineConfig(['voice_first'], {
    countryCode: 'US',
  });
  assert.equal(usConfig.distanceUnit, 'miles');
  assert.equal(formatDistanceForUnit(1609, 'miles'), '1.0 miles');
  assert.equal(formatDistanceForUnit(1600, 'km'), '1.6 km');
});

test('Proactive threshold alerts scale boarding lead time for wheelchair riders and preempt on alighting', () => {
  const approaching = evaluateApproachThreshold({
    distanceMeters: 480,
    routeCode: '42',
    destinationName: 'Megenagna',
    unit: 'miles',
    behindCount: 2,
  });
  assert.equal(approaching.stage, 'approaching');
  assert.equal(approaching.priority, 'high');
  assert.ok(approaching.message.includes('0.3 miles'));
  assert.ok(approaching.message.includes('2 more buses behind it'));

  // Wheelchair 1.5x multiplier expands arrival geofence from 80m to 120m
  const wheelchairArrival = evaluateApproachThreshold({
    distanceMeters: 110,
    routeCode: '42',
    destinationName: 'Megenagna',
    boardingLeadTimeMultiplier: 1.5,
  });
  assert.equal(wheelchairArrival.stage, 'arrival_boarding');
  assert.equal(wheelchairArrival.hapticPattern, 'bus_arrived');
  assert.equal(wheelchairArrival.priority, 'critical');

  const twoStops = evaluateApproachThreshold({
    distanceMeters: 900,
    stopsRemaining: 2,
    routeCode: '42',
    destinationName: 'Megenagna',
  });
  assert.equal(twoStops.stage, 'two_stops_remaining');

  const alight = evaluateApproachThreshold({
    distanceMeters: 150,
    stopsRemaining: 1,
    routeCode: '42',
    destinationName: 'Megenagna',
  });
  assert.equal(alight.stage, 'next_stop_alight');
  assert.equal(alight.hapticPattern, 'prepare_to_alight');
  assert.equal(alight.priority, 'critical');
});

test('parseVoiceInterrupt handles zero-touch spoken interrupts deterministically', () => {
  assert.deepEqual(parseVoiceInterrupt('Repeat that please'), { type: 'repeat' });
  assert.deepEqual(parseVoiceInterrupt('How far is the bus?'), { type: 'distance_check' });
  assert.deepEqual(parseVoiceInterrupt('Cancel trip'), { type: 'cancel_trip' });
  assert.deepEqual(parseVoiceInterrupt('Where am I?'), { type: 'where_am_i' });
});

test('Certainty-first routing: cognitive and simplified profiles prefer 0-transfer routes over faster multi-transfer routes', () => {
  const cogConfig = getAccessibilityRoutineConfig(['cognitive'], PACK.city);
  const eldConfig = getAccessibilityRoutineConfig(['simplified'], PACK.city);
  assert.equal(cogConfig.routingPreference, 'min_transfers');
  assert.equal(eldConfig.routingPreference, 'min_transfers');

  const metroPack = SAMPLE_CITY_PACKS['metro-corridor'];
  const sOrig = metroPack.stops.find((s) => s.id === metroPack.routes[0].stopIds[0])!.name;
  const sDest = metroPack.stops.find(
    (s) => s.id === metroPack.routes[0].stopIds[metroPack.routes[0].stopIds.length - 1],
  )!.name;

  const cogAssess = assessRouteAndFleet({
    pack: metroPack,
    profiles: ['cognitive'],
    originQuery: sOrig,
    destinationQuery: sDest,
  });
  const eldAssess = assessRouteAndFleet({
    pack: metroPack,
    profiles: ['simplified'],
    originQuery: sOrig,
    destinationQuery: sDest,
  });
  assert.equal(cogAssess.plan.legs?.[0]?.type, 'transit');
  assert.equal(
    (cogAssess.plan.legs ?? []).filter((l) => l.type === 'transfer_walk').length,
    0,
  );
  assert.equal(
    (eldAssess.plan.legs ?? []).filter((l) => l.type === 'transfer_walk').length,
    0,
  );
});

test('Multi-tenant switcher dynamically flips km/miles, operators, and voice summaries across Portland and Kigali packs', () => {
  const pdx = SAMPLE_CITY_PACKS['portland-transit-mall'];
  const kgl = SAMPLE_CITY_PACKS['kigali-green-corridor'];
  assert.equal(pdx.city.distanceUnit, 'miles');
  assert.equal(kgl.city.distanceUnit, 'km');

  const pdxAssess = assessRouteAndFleet({
    pack: pdx,
    profiles: ['voice_first'],
    originQuery: 'Union Station',
    destinationQuery: 'OHSU',
    liveDrivers: [
      {
        driverId: 'drv-pdx-1',
        cityId: pdx.city.id,
        routeId: pdx.routes[0].id,
        routeCode: pdx.routes[0].code,
        directionId: '0',
        headsign: pdx.routes[0].name,
        lat: 45.52,
        lon: -122.678,
        headingDeg: 180,
        speedKmh: 28,
        distanceMeters: 1609,
        etaMinutes: 4,
        headingTowardRider: true,
        updatedAtIso: new Date().toISOString(),
      },
    ],
  });
  assert.equal(pdxAssess.routine.distanceUnit, 'miles');
  assert.ok(pdxAssess.nearestDistanceText?.includes('miles'));
  assert.ok(pdxAssess.spokenSummary.includes('MAX-G'));

  const kglAssess = assessRouteAndFleet({
    pack: kgl,
    profiles: ['voice_first'],
    originQuery: 'Nyabugogo',
    destinationQuery: 'Kimironko',
    liveDrivers: [
      {
        driverId: 'drv-kgl-1',
        cityId: kgl.city.id,
        routeId: kgl.routes[0].id,
        routeCode: kgl.routes[0].code,
        directionId: '0',
        headsign: kgl.routes[0].name,
        lat: -1.942,
        lon: 30.055,
        headingDeg: 90,
        speedKmh: 24,
        distanceMeters: 1500,
        etaMinutes: 4,
        headingTowardRider: true,
        updatedAtIso: new Date().toISOString(),
      },
    ],
  });
  assert.equal(kglAssess.routine.distanceUnit, 'km');
  assert.ok(kglAssess.nearestDistanceText?.includes('km'));
  assert.ok(kglAssess.spokenSummary.includes('KG-101'));
});

test('sanitizeAgentOutputForProfile strips markdown/emojis and enforces per-profile character limits', () => {
  assert.equal(
    stripMarkdownAndEmojis('**Bus 42** 🚌 is [arriving](https://x.y) now!'),
    'Bus 42 is arriving now!',
  );

  const baseResponse = {
    spokenSummary:
      '**Bus MAX-G** 🚊 is approaching in 2 min. Low-floor ramp verified. Walk to Platform A. Tap card to board. Enjoy your ride today!',
    visualCard: {
      title: '**Route MAX-G** 🚊',
      subtitle: 'Step-free platform',
      routeCode: 'MAX-G',
      distanceUnit: 'miles' as const,
    },
    cognitiveSteps: [
      { stepNumber: 1, title: '**Step 1**', instruction: 'Walk to Platform A 🚶' },
      { stepNumber: 2, title: 'Step 2', instruction: 'Board Train MAX-G' },
    ],
    activeAlerts: ['⚠️ Ramp check'],
    toolCallsExecuted: ['find_accessible_routes'],
    fallbackTriggered: false,
    latencyMs: 12,
  };

  const deaf = sanitizeAgentOutputForProfile({ response: baseResponse, profile: 'visual_haptic' });
  assert.equal(deaf.spokenSummary, '');
  assert.equal(deaf.visualCard.title, 'Route MAX-G');

  const voice = sanitizeAgentOutputForProfile({ response: baseResponse, profile: 'voice_first' });
  assert.ok(!voice.spokenSummary.includes('*') && !voice.spokenSummary.includes('🚊'));
  assert.ok(voice.spokenSummary.length <= AGENT_PROFILE_MAX_CHARS.voice_first);

  const cog = sanitizeAgentOutputForProfile({ response: baseResponse, profile: 'cognitive' });
  assert.ok(cog.spokenSummary.split(/(?<=[.!?])\s+/).length <= 4);

  const ussd = sanitizeAgentOutputForProfile({ response: baseResponse, profile: 'simplified' });
  assert.ok(ussd.spokenSummary.length <= AGENT_PROFILE_MAX_CHARS.simplified);
});

test('"help" inside a longer request is not a where-am-I interrupt', async () => {
  const { parseVoiceInterrupt } = await import('../routine.js');
  assert.equal(parseVoiceInterrupt('can someone help me get on'), null);
  assert.equal(parseVoiceInterrupt('help')?.type, 'where_am_i');
  assert.equal(parseVoiceInterrupt('where am I?')?.type, 'where_am_i');
});
