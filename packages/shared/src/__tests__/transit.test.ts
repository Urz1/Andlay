import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildApproachingBusSummary,
  buildEtaEstimate,
  filterRoutesForProfiles,
  findApproachingBusesForStop,
  findNearbyStops,
  formatEtaSourceLabel,
  haversineMeters,
  parseTransitIntent,
  planAccessibleTrip,
  SAMPLE_CITY_PACKS,
  SUPPORTED_LANGUAGES,
  TRANSIT_I18N,
  type CityPack,
} from '../index.js';

test('parseTransitIntent detects route query and step-free constraint', () => {
  const parsed = parseTransitIntent(
    'Which wheelchair accessible bus goes from Central Hub to University',
  );
  assert.equal(parsed.intent, 'FIND_ROUTE');
  assert.equal(parsed.requireStepFree, true);
  assert.equal(parsed.originQuery, 'central hub');
  assert.equal(parsed.destinationQuery, 'university');
});

test('parseTransitIntent detects ETA and onboard alert intents', () => {
  assert.equal(parseTransitIntent('When is the next bus arriving?').intent, 'NEXT_BUS_ETA');
  assert.equal(parseTransitIntent('Alert me 2 stops before my stop').intent, 'ONBOARD_ALERTS');
});

test('filterRoutesForProfiles excludes high-step buses when step_free is active', () => {
  const pack = SAMPLE_CITY_PACKS['metro-corridor'];
  const stopsById = new Map(pack.stops.map((s) => [s.id, s]));
  const filtered = filterRoutesForProfiles(pack.routes, stopsById, ['step_free']);

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, 'route-ev-101');
});

test('buildEtaEstimate respects 3-tier fallback confidence', () => {
  const route = SAMPLE_CITY_PACKS['metro-corridor'].routes[0];
  assert.equal(
    buildEtaEstimate({ route, stopId: 'stop-central-hub', liveMinutes: 3 }).confidence,
    'live_agency',
  );
  assert.equal(
    buildEtaEstimate({ route, stopId: 'stop-central-hub', crowdMinutes: 6 }).confidence,
    'crowd_beacon',
  );
  const scheduled = buildEtaEstimate({ route, stopId: 'stop-central-hub' });
  assert.equal(scheduled.confidence, 'scheduled_estimate');
  assert.equal(scheduled.minutesAway, 5);
});

test('parseTransitIntent detects Amharic ETA and wheelchair accessibility queries', () => {
  const eta = parseTransitIntent('ቀጣዩ አውቶቡስ መቼ ይደርሳል?');
  assert.equal(eta.intent, 'NEXT_BUS_ETA');

  const wav = parseTransitIntent('ለዊልቼር ምቹ የሆነ አውቶቡስ የቱ ነው?');
  assert.equal(wav.intent, 'ACCESSIBILITY_CHECK');
  assert.equal(wav.requireStepFree, true);
});

test('planAccessibleTrip returns accessible route or multimodal fallback', () => {
  const pack = SAMPLE_CITY_PACKS['metro-corridor'];
  const evPlan = planAccessibleTrip({
    pack,
    profiles: ['step_free'],
    originQuery: 'Central Hub',
    destinationQuery: 'University',
  });
  assert.equal(evPlan.kind, 'transit_route');
  assert.equal(evPlan.route?.id, 'route-ev-101');
  assert.equal(evPlan.guidanceSteps.length, 3);

  const fallbackPlan = planAccessibleTrip({
    pack,
    profiles: ['step_free'],
    originQuery: 'Central Hub',
    destinationQuery: 'Market Feeder',
  });
  assert.equal(fallbackPlan.kind, 'multimodal_fallback');
  assert.ok(fallbackPlan.fallbackModes.includes('wav_ride'));
});

test('50+ languages are registered with complete fluent translations', () => {
  assert.ok(SUPPORTED_LANGUAGES.length >= 50);
  for (const lang of SUPPORTED_LANGUAGES) {
    const pack = TRANSIT_I18N[lang.code];
    assert.ok(pack, `Missing translation pack for ${lang.code}`);
    assert.ok(pack.voiceHeading.length > 0);
    assert.ok(pack.askButton.length > 0);
    assert.equal(pack.quickPrompts.length, 4);
    assert.ok(pack.approachingStop('Central Hub', 150).includes('Central Hub'));
  }

  assert.equal(parseTransitIntent('¿Cuándo llega el próximo autobús?').intent, 'NEXT_BUS_ETA');
  assert.equal(parseTransitIntent('متى تصل الحافلة القادمة؟').intent, 'NEXT_BUS_ETA');
  assert.equal(parseTransitIntent('下一班公交车什么时候到？').intent, 'NEXT_BUS_ETA');
  assert.equal(parseTransitIntent('Ni basi lipi linalofaa kiti cha magurudumu?').requireStepFree, true);
});

test('simulated ETA can never be labelled live even if liveMinutes is passed', () => {
  const route = SAMPLE_CITY_PACKS['metro-corridor'].routes[0];
  const simulated = buildEtaEstimate({
    route,
    stopId: 'stop-central-hub',
    liveMinutes: 4,
    isDemo: true,
  });
  assert.equal(simulated.dataSource, 'simulated');
  assert.equal(simulated.confidence, 'simulated');
  assert.notEqual(simulated.dataSource, 'live_agency');
  assert.equal(formatEtaSourceLabel(simulated.dataSource), 'Simulated demo data');
  assert.notEqual(formatEtaSourceLabel(simulated.dataSource), 'Live');
  assert.ok(simulated.dataQuality.length > 0);
});

test('haversineMeters computes realistic distance between stops', () => {
  const pack = SAMPLE_CITY_PACKS['metro-corridor'];
  const [a, b] = pack.stops;
  assert.ok(a.lat !== null && a.lon !== null && b.lat !== null && b.lon !== null);
  const dist = haversineMeters(a.lat, a.lon, b.lat, b.lon);
  assert.ok(dist > 1500 && dist < 2500);
});

function buildTestNetworkPack(): CityPack {
  const verifiedAcc = {
    wheelchairBoarding: 'full' as const,
    curbRampSlopeOk: true,
    tactilePavingStatus: 'intact' as const,
    hasShelter: true,
    hasSeating: true,
    hasLighting: true,
    safetyRating: 4.5,
    landmarkAudioCue: 'Main platform bay.',
    opdVerified: true,
  };
  const unauditedAcc = {
    wheelchairBoarding: 'unaudited' as const,
    curbRampSlopeOk: 'unaudited' as const,
    tactilePavingStatus: 'unaudited' as const,
    hasShelter: 'unaudited' as const,
    hasSeating: 'unaudited' as const,
    hasLighting: 'unaudited' as const,
    safetyRating: 'unaudited' as const,
    landmarkAudioCue: 'Unaudited stop.',
    opdVerified: false,
  };
  return {
    city: {
      id: 'test-city',
      name: 'Test City',
      country: 'Testland',
      languages: ['en'],
      enabledModes: ['bus', 'ev_bus', 'brt_lrt', 'wav_ride'],
      currency: 'TST',
      supportsLiveGtfsRt: false,
      demo: true,
    },
    stops: [
      { id: 's-alpha', cityId: 'test-city', name: 'Alpha North', lat: 0.0, lon: 0.0, accessibility: verifiedAcc },
      { id: 's-hub-a', cityId: 'test-city', name: 'Central Hub A', lat: 0.01, lon: 0.0, accessibility: verifiedAcc },
      { id: 's-hub-b', cityId: 'test-city', name: 'Central Hub B', lat: 0.0108, lon: 0.0, accessibility: unauditedAcc },
      { id: 's-beta', cityId: 'test-city', name: 'Beta East', lat: 0.02, lon: 0.01, accessibility: verifiedAcc },
      { id: 's-alpha-rev', cityId: 'test-city', name: 'Alpha South', lat: -0.0005, lon: 0.0, accessibility: verifiedAcc },
      { id: 's-null', cityId: 'test-city', name: 'Unmapped Stop', lat: null, lon: null, accessibility: unauditedAcc },
    ],
    routes: [
      {
        id: 'r-1',
        cityId: 'test-city',
        code: 'R1',
        name: 'Alpha — Hub Express',
        mode: 'ev_bus',
        operator: 'TestBus',
        colorHex: '#0F766E',
        stopIds: ['s-alpha', 's-hub-a'],
        patterns: [
          { id: 'r-1:dir0', directionId: '0', headsign: 'Hub', stopIds: ['s-alpha', 's-hub-a'] },
          { id: 'r-1:dir1', directionId: '1', headsign: 'Alpha', stopIds: ['s-hub-a', 's-alpha-rev'] },
        ],
        headwayMinutes: 10,
        vehicleAccessibility: { floorType: 'low_floor_kneeling', rampOrLift: true, audioStopAnnouncements: true, visualStopDisplays: true, crowdingLevel: 'low' },
        fareEstimateLocal: 20,
        fareSource: 'verified',
        currency: 'TST',
      },
      {
        id: 'r-2',
        cityId: 'test-city',
        code: 'R2',
        name: 'Hub — Beta Line',
        mode: 'brt_lrt',
        operator: 'TestRail',
        colorHex: '#1D4ED8',
        stopIds: ['s-hub-a', 's-beta'],
        headwayMinutes: 8,
        vehicleAccessibility: { floorType: 'low_floor_kneeling', rampOrLift: true, audioStopAnnouncements: true, visualStopDisplays: true, crowdingLevel: 'low' },
        fareEstimateLocal: 15,
        fareSource: 'verified',
        currency: 'TST',
      },
      {
        id: 'r-cheap',
        cityId: 'test-city',
        code: 'RC',
        name: 'Alpha — Beta Economy',
        mode: 'bus',
        operator: 'TestCoop',
        colorHex: '#B45309',
        stopIds: ['s-alpha', 's-hub-b', 's-beta'],
        headwayMinutes: 20,
        vehicleAccessibility: { floorType: 'low_floor_kneeling', rampOrLift: true, audioStopAnnouncements: false, visualStopDisplays: false, crowdingLevel: 'medium' },
        fareEstimateLocal: 5,
        fareSource: 'estimated',
        currency: 'TST',
      },
    ],
    hazards: [
      {
        id: 'haz-hub-b',
        cityId: 'test-city',
        stopId: 's-hub-b',
        severity: 'high',
        category: 'dangerous_crossing',
        description: 'Unmarked 4-lane crossing without signal.',
        status: 'opd_verified',
        createdAtIso: '2026-12-03T08:00:00Z',
      },
    ],
    transfers: [
      {
        id: 'tr-a-b',
        fromStopId: 's-hub-a',
        toStopId: 's-hub-b',
        type: 'walking_candidate',
        distanceMeters: 90,
        accessible: 'unaudited',
      },
    ],
    lastMileServices: [
      {
        id: 'lm-1',
        cityId: 'test-city',
        name: 'Peri-Urban Community Shuttle',
        serviceType: 'community_shuttle',
        hubStopIds: ['s-beta'],
        coverageAreaName: 'Beta Outskirts',
        fareEstimate: 8,
        currency: 'TST',
        fareSource: 'estimated',
        wheelchairAccessible: 'unaudited',
        bookingMethod: 'ussd',
      },
    ],
    generatedAtIso: '2026-12-03T08:00:00Z',
  };
}

test('findNearbyStops filters null coords, sorts nearest-first, and lists serving routes', () => {
  const pack = buildTestNetworkPack();
  const nearby = findNearbyStops(pack, 0.0, 0.0, 200);
  assert.equal(nearby.length, 2);
  assert.equal(nearby[0].stop.id, 's-alpha');
  assert.equal(nearby[0].distanceMeters, 0);
  assert.ok(nearby[0].servingRouteIds.includes('r-1'));
  assert.equal(nearby[1].stop.id, 's-alpha-rev');
  assert.ok(!nearby.some((n) => n.stop.id === 's-null'));
});

test('planAccessibleTrip supports direction-aware RoutePattern matching', () => {
  const pack = buildTestNetworkPack();
  const reverse = planAccessibleTrip({
    pack,
    profiles: ['step_free'],
    originQuery: 'Central Hub A',
    destinationQuery: 'Alpha South',
  });
  assert.equal(reverse.kind, 'transit_route');
  assert.equal(reverse.route?.id, 'r-1');
  assert.equal(reverse.stops[0].id, 's-hub-a');
  assert.equal(reverse.stops[1].id, 's-alpha-rev');
});

test('planAccessibleTrip plans 1-transfer journeys, respects safety vs affordability, and surfaces last-mile', () => {
  const pack = buildTestNetworkPack();

  // Safety preference should pick 1-transfer R1 -> R2 (avoiding hazard at s-hub-b on RC)
  const safePlan = planAccessibleTrip({
    pack,
    profiles: ['step_free'],
    originQuery: 'Alpha North',
    destinationQuery: 'Beta East',
    preference: 'safety',
  });
  assert.equal(safePlan.kind, 'transit_route');
  assert.equal(safePlan.legs?.length, 2);
  assert.equal(safePlan.legs?.[0].route?.id, 'r-1');
  assert.equal(safePlan.legs?.[1].route?.id, 'r-2');
  assert.equal(safePlan.totalFare, 35);
  assert.equal(safePlan.fareSource, 'verified');
  assert.ok(safePlan.recommendationReason?.includes('safety'));
  assert.ok((safePlan.lastMileOptions?.length ?? 0) === 1);

  // Affordability preference should rank RC (5 TST) #1 while flagging the hazard warning
  const cheapPlan = planAccessibleTrip({
    pack,
    profiles: ['step_free'],
    originQuery: 'Alpha North',
    destinationQuery: 'Beta East',
    preference: 'affordability',
  });
  assert.equal(cheapPlan.kind, 'transit_route');
  assert.equal(cheapPlan.route?.id, 'r-cheap');
  assert.equal(cheapPlan.totalFare, 5);
  assert.equal(cheapPlan.fareSource, 'estimated');
  assert.ok((cheapPlan.safetyWarnings?.length ?? 0) >= 1);
});

test('preference accessibility never treats unaudited stops as verified step-free', () => {
  const pack = SAMPLE_CITY_PACKS['addis-central-spine'];
  const plan = planAccessibleTrip({
    pack,
    profiles: ['voice_first'],
    originQuery: 'Piassa',
    destinationQuery: 'Megenagna',
    preference: 'accessibility',
  });
  assert.equal(plan.kind, 'multimodal_fallback');
  assert.ok(
    plan.accessibilityStatus === 'unaudited' ||
      plan.accessibilityStatus === 'inaccessible',
  );
  assert.ok(plan.guidanceSteps[0].includes('No verified step-free'));
});

test('underserved origin coordinates compute nearestStopDistanceMeters and connectivityGapNote', () => {
  const pack = buildTestNetworkPack();
  const plan = planAccessibleTrip({
    pack,
    profiles: [],
    originCoords: { lat: 0.05, lon: 0.05 },
    destinationQuery: 'Beta East',
    maxWalkingMeters: 400,
  });
  assert.equal(plan.kind, 'multimodal_fallback');
  assert.ok((plan.nearestStopDistanceMeters ?? 0) > 1000);
  assert.ok(plan.connectivityGapNote?.includes('Underserved area'));
});

test('addis-central-spine supports offline multi-alternative planning for Piassa to Megenagna', () => {
  const pack = SAMPLE_CITY_PACKS['addis-central-spine'];
  const plan = planAccessibleTrip({
    pack,
    profiles: [],
    originQuery: 'Piassa',
    destinationQuery: 'Megenagna',
    preference: 'balanced',
  });
  assert.equal(plan.kind, 'transit_route');
  assert.ok((plan.alternatives?.length ?? 0) >= 2);
  assert.ok((plan.stops.length ?? 0) >= 2);
});

test('parseTransitIntent extracts origin and destination in am, om, ti, and so queries', () => {
  const addisAliases = SAMPLE_CITY_PACKS['addis-central-spine'].city.stopAliases;
  const am = parseTransitIntent(TRANSIT_I18N.am.quickPrompts[1], addisAliases);
  assert.equal(am.originQuery, 'piassa');
  assert.equal(am.destinationQuery, 'jemo');

  const om = parseTransitIntent(TRANSIT_I18N.om.quickPrompts[1]);
  assert.equal(om.originQuery, 'piassa');
  assert.equal(om.destinationQuery, 'jemo');

  const ti = parseTransitIntent(TRANSIT_I18N.ti.quickPrompts[1], addisAliases);
  assert.equal(ti.originQuery, 'piassa');
  assert.equal(ti.destinationQuery, 'jemo');

  const so = parseTransitIntent(TRANSIT_I18N.so.quickPrompts[1]);
  assert.equal(so.originQuery, 'piassa');
  assert.equal(so.destinationQuery, 'jemo');
});

test('getNetworkIndex uses city.maxTransferWalkMeters and never marks dynamic transfers accessible', () => {
  const basePack: CityPack = {
    city: {
      id: 'xfer-cfg-test',
      name: 'Transfer Config Test',
      country: 'Test',
      languages: ['en'],
      enabledModes: ['bus'],
      currency: 'USD',
      supportsLiveGtfsRt: false,
      maxTransferWalkMeters: 200,
    },
    stops: [
      {
        id: 's-a',
        cityId: 'xfer-cfg-test',
        name: 'Alpha',
        lat: 0.0,
        lon: 0.0,
        accessibility: {
          wheelchairBoarding: 'full',
          curbRampSlopeOk: true,
          tactilePavingStatus: 'intact',
          hasShelter: true,
          hasSeating: true,
          hasLighting: true,
          safetyRating: 5,
          landmarkAudioCue: 'Audited A',
          opdVerified: true,
        },
      },
      {
        id: 's-b',
        cityId: 'xfer-cfg-test',
        name: 'Bravo',
        lat: 0.0,
        lon: 0.01,
        accessibility: {
          wheelchairBoarding: 'full',
          curbRampSlopeOk: true,
          tactilePavingStatus: 'intact',
          hasShelter: true,
          hasSeating: true,
          hasLighting: true,
          safetyRating: 5,
          landmarkAudioCue: 'Audited B',
          opdVerified: true,
        },
      },
      {
        id: 's-c',
        cityId: 'xfer-cfg-test',
        name: 'Charlie',
        lat: 0.0027,
        lon: 0.01, // ~300m north of s-b
        accessibility: {
          wheelchairBoarding: 'full',
          curbRampSlopeOk: true,
          tactilePavingStatus: 'intact',
          hasShelter: true,
          hasSeating: true,
          hasLighting: true,
          safetyRating: 5,
          landmarkAudioCue: 'Audited C',
          opdVerified: true,
        },
      },
      {
        id: 's-d',
        cityId: 'xfer-cfg-test',
        name: 'Delta',
        lat: 0.0027,
        lon: 0.02,
        accessibility: {
          wheelchairBoarding: 'full',
          curbRampSlopeOk: true,
          tactilePavingStatus: 'intact',
          hasShelter: true,
          hasSeating: true,
          hasLighting: true,
          safetyRating: 5,
          landmarkAudioCue: 'Audited D',
          opdVerified: true,
        },
      },
    ],
    routes: [
      {
        id: 'r1',
        cityId: 'xfer-cfg-test',
        code: '1',
        name: 'Line 1',
        mode: 'bus',
        operator: 'Op',
        colorHex: '#0F766E',
        stopIds: ['s-a', 's-b'],
        headwayMinutes: 10,
        vehicleAccessibility: {
          floorType: 'low_floor_kneeling',
          rampOrLift: true,
          audioStopAnnouncements: true,
          visualStopDisplays: true,
          crowdingLevel: 'low',
        },
        fareEstimateLocal: 10,
        currency: 'USD',
      },
      {
        id: 'r2',
        cityId: 'xfer-cfg-test',
        code: '2',
        name: 'Line 2',
        mode: 'bus',
        operator: 'Op',
        colorHex: '#0369A1',
        stopIds: ['s-c', 's-d'],
        headwayMinutes: 10,
        vehicleAccessibility: {
          floorType: 'low_floor_kneeling',
          rampOrLift: true,
          audioStopAnnouncements: true,
          visualStopDisplays: true,
          crowdingLevel: 'low',
        },
        fareEstimateLocal: 10,
        currency: 'USD',
      },
    ],
    hazards: [],
    generatedAtIso: new Date().toISOString(),
  };

  // With 200m cap, 300m transfer s-b -> s-c is unreachable
  const capped200 = planAccessibleTrip({
    pack: basePack,
    profiles: [],
    originQuery: 'Alpha',
    destinationQuery: 'Delta',
    maxWalkingMeters: 500,
  });
  assert.notEqual(capped200.kind, 'transit_route');

  // With 350m city.maxTransferWalkMeters, 300m dynamic transfer succeeds and stays unaudited
  const expandedPack: CityPack = {
    ...basePack,
    city: { ...basePack.city, maxTransferWalkMeters: 350 },
  };
  const expanded = planAccessibleTrip({
    pack: expandedPack,
    profiles: [],
    originQuery: 'Alpha',
    destinationQuery: 'Delta',
    maxWalkingMeters: 500,
  });
  assert.equal(expanded.kind, 'transit_route');
  assert.notEqual(expanded.accessibilityStatus, 'verified');
  const walkLeg = expanded.legs?.find((l) => l.type === 'transfer_walk');
  assert.ok(walkLeg);
  assert.equal(walkLeg.accessibilityStatus, 'unaudited');
});

test('new city configured with stopAliases and KES currency routes without core routing changes', () => {
  const nairobiFixture: CityPack = {
    city: {
      id: 'nairobi-test-fixture',
      name: 'Nairobi Test',
      country: 'Kenya',
      countryCode: 'KE',
      timezone: 'Africa/Nairobi',
      defaultLanguage: 'sw',
      languages: ['sw', 'en'],
      enabledModes: ['bus'],
      currency: 'KES',
      supportsLiveGtfsRt: false,
      demo: true,
      stopAliases: { 'mjini': 'cbd' },
      demoRoutePresets: [['CBD', 'Westlands']],
    },
    stops: [
      {
        id: 'nbo-cbd',
        cityId: 'nairobi-test-fixture',
        name: 'CBD Kencom',
        lat: -1.2856,
        lon: 36.8249,
        accessibility: {
          wheelchairBoarding: 'unaudited',
          curbRampSlopeOk: 'unaudited',
          tactilePavingStatus: 'unaudited',
          hasShelter: 'unaudited',
          hasSeating: 'unaudited',
          hasLighting: 'unaudited',
          safetyRating: 'unaudited',
          landmarkAudioCue: 'Unaudited',
          opdVerified: false,
        },
      },
      {
        id: 'nbo-west',
        cityId: 'nairobi-test-fixture',
        name: 'Westlands Stage',
        lat: -1.2647,
        lon: 36.8019,
        accessibility: {
          wheelchairBoarding: 'unaudited',
          curbRampSlopeOk: 'unaudited',
          tactilePavingStatus: 'unaudited',
          hasShelter: 'unaudited',
          hasSeating: 'unaudited',
          hasLighting: 'unaudited',
          safetyRating: 'unaudited',
          landmarkAudioCue: 'Unaudited',
          opdVerified: false,
        },
      },
    ],
    routes: [
      {
        id: 'nbo-r1',
        cityId: 'nairobi-test-fixture',
        code: '23',
        name: 'CBD - Westlands',
        mode: 'bus',
        operator: 'Test Operator',
        colorHex: '#0F766E',
        stopIds: ['nbo-cbd', 'nbo-west'],
        headwayMinutes: 10,
        vehicleAccessibility: {
          floorType: 'standard_step',
          rampOrLift: false,
          audioStopAnnouncements: false,
          visualStopDisplays: false,
          crowdingLevel: 'high',
        },
        fareEstimateLocal: 50,
        fareSource: 'estimated',
        currency: 'KES',
      },
    ],
    hazards: [],
    generatedAtIso: new Date().toISOString(),
  };

  const intent = parseTransitIntent(
    'Which bus goes from mjini to westlands',
    nairobiFixture.city.stopAliases,
  );
  assert.equal(intent.originQuery, 'cbd');
  assert.equal(intent.destinationQuery, 'westlands');

  const plan = planAccessibleTrip({
    pack: nairobiFixture,
    profiles: [],
    originQuery: intent.originQuery,
    destinationQuery: intent.destinationQuery,
  });
  assert.equal(plan.kind, 'transit_route');
  assert.equal(plan.currency, 'KES');
  assert.equal(plan.totalFare, 50);
});

test('findApproachingBusesForStop & buildApproachingBusSummary distinguish destination pass-through buses from other approaching buses with early-departure guidance', () => {
  const addis = SAMPLE_CITY_PACKS['addis-central-spine'];
  const originStop = addis.stops.find((s) => s.name.toLowerCase().includes('piassa')) ?? addis.stops[0];
  const destStop = addis.stops.find((s) => s.name.toLowerCase().includes('megenagna')) ?? addis.stops[addis.stops.length - 1];

  const notices = findApproachingBusesForStop({
    pack: addis,
    originStopId: originStop.id,
    destinationQuery: destStop.name.split('(')[0].trim(),
    etas: addis.routes.map((r, i) => ({
      routeId: r.id,
      stopId: originStop.id,
      minutesAway: i === 0 ? 8 : 3,
      dataSource: 'live_agency',
      confidence: 'live_agency',
      dataQuality: 'ok',
      vehicleAccessibility: r.vehicleAccessibility,
      updatedAtIso: new Date().toISOString(),
    })),
    limit: 6,
  });

  assert.ok(notices.length >= 1);
  assert.ok(notices[0].onwardStopNames.length >= 1);
  assert.ok(notices[0].departureGuidance.length > 0);
  const summary = buildApproachingBusSummary(notices);
  assert.ok(summary.includes('approaching'));
});

test('planAccessibleTrip finds pass-through corridor when destCoords is near a passing bus stop', () => {
  const baseStopAcc = SAMPLE_CITY_PACKS['addis-central-spine'].stops[0].accessibility;
  const passPack: CityPack = {
    city: {
      id: 'pass-test',
      name: 'Pass Test City',
      country: 'ET',
      languages: ['en'],
      enabledModes: ['bus'],
      currency: 'ETB',
      supportsLiveGtfsRt: false,
      packVersion: 'v1',
      maxTransferWalkMeters: 300,
    },
    stops: [
      {
        id: 's1',
        cityId: 'pass-test',
        name: 'Origin Stop',
        lat: 9.0,
        lon: 38.75,
        accessibility: baseStopAcc,
      },
      {
        id: 's2',
        cityId: 'pass-test',
        name: 'Pass By Stop',
        lat: 9.02,
        lon: 38.75,
        accessibility: baseStopAcc,
      },
    ],
    routes: [
      {
        id: 'r1',
        cityId: 'pass-test',
        code: 'B10',
        name: 'North Corridor',
        mode: 'bus',
        operator: 'Test Operator',
        colorHex: '#0D9488',
        stopIds: ['s1', 's2'],
        headwayMinutes: 10,
        fareEstimateLocal: 15,
        currency: 'ETB',
        vehicleAccessibility: {
          floorType: 'low_floor_kneeling',
          rampOrLift: true,
          audioStopAnnouncements: true,
          visualStopDisplays: true,
          crowdingLevel: 'low',
        },
      },
    ],
    hazards: [],
    generatedAtIso: new Date().toISOString(),
  };

  // ~667m north of s2 (beyond 400m maxWalkingMeters, within 1200m pass-through)
  const plan = planAccessibleTrip({
    pack: passPack,
    profiles: [],
    originCoords: { lat: 9.0, lon: 38.75 },
    destCoords: { lat: 9.026, lon: 38.75 },
    maxWalkingMeters: 400,
  });

  assert.equal(plan.kind, 'transit_route');
  assert.ok(plan.recommendationReason?.includes('Pass-through corridor'));
});

test('planAccessibleTrip bypasses transfer edges with stairs or steep incline > 8% for step_free riders', () => {
  const baseStopAcc = SAMPLE_CITY_PACKS['addis-central-spine'].stops[0].accessibility;
  const verifiedAcc = {
    ...baseStopAcc,
    wheelchairBoarding: 'full' as const,
    curbRampSlopeOk: true,
    tactilePavingStatus: 'intact' as const,
    opdVerified: true,
  };
  const routeAcc = {
    floorType: 'low_floor_kneeling' as const,
    rampOrLift: true,
    audioStopAnnouncements: true,
    visualStopDisplays: true,
    crowdingLevel: 'low' as const,
  };

  const elevPack: CityPack = {
    city: {
      id: 'elev-test',
      name: 'Elevation Test City',
      country: 'ET',
      languages: ['en'],
      enabledModes: ['bus'],
      currency: 'ETB',
      supportsLiveGtfsRt: false,
      packVersion: 'v1',
      maxTransferWalkMeters: 250,
    },
    stops: [
      { id: 'e-orig', cityId: 'elev-test', name: 'Start', lat: 9.0, lon: 38.7, accessibility: verifiedAcc },
      { id: 'e-steep-a', cityId: 'elev-test', name: 'Steep Hub A', lat: 9.01, lon: 38.7, accessibility: verifiedAcc },
      { id: 'e-steep-b', cityId: 'elev-test', name: 'Steep Hub B', lat: 9.0105, lon: 38.7, accessibility: verifiedAcc },
      { id: 'e-flat-a', cityId: 'elev-test', name: 'Flat Hub A', lat: 9.02, lon: 38.7, accessibility: verifiedAcc },
      { id: 'e-flat-b', cityId: 'elev-test', name: 'Flat Hub B', lat: 9.0205, lon: 38.7, accessibility: verifiedAcc },
      { id: 'e-dest', cityId: 'elev-test', name: 'Goal', lat: 9.03, lon: 38.7, accessibility: verifiedAcc },
    ],
    routes: [
      {
        id: 'er-1',
        cityId: 'elev-test',
        code: 'E1',
        name: 'Feeder',
        mode: 'bus',
        operator: 'Op',
        colorHex: '#0D9488',
        stopIds: ['e-orig', 'e-steep-a', 'e-flat-a'],
        headwayMinutes: 5,
        fareEstimateLocal: 10,
        currency: 'ETB',
        vehicleAccessibility: routeAcc,
      },
      {
        id: 'er-2-steep',
        cityId: 'elev-test',
        code: 'E2S',
        name: 'Via Steep Transfer',
        mode: 'bus',
        operator: 'Op',
        colorHex: '#0284C7',
        stopIds: ['e-steep-b', 'e-dest'],
        headwayMinutes: 5,
        fareEstimateLocal: 10,
        currency: 'ETB',
        vehicleAccessibility: routeAcc,
      },
      {
        id: 'er-2-flat',
        cityId: 'elev-test',
        code: 'E2F',
        name: 'Via Flat Ramp',
        mode: 'bus',
        operator: 'Op',
        colorHex: '#16A34A',
        stopIds: ['e-flat-b', 'e-dest'],
        headwayMinutes: 5,
        fareEstimateLocal: 10,
        currency: 'ETB',
        vehicleAccessibility: routeAcc,
      },
    ],
    transfers: [
      {
        id: 'tx-steep',
        fromStopId: 'e-steep-a',
        toStopId: 'e-steep-b',
        type: 'pedestrian_segment',
        distanceMeters: 40,
        accessible: true,
        hasStairs: true,
        maxGradePct: 14,
      },
      {
        id: 'tx-flat',
        fromStopId: 'e-flat-a',
        toStopId: 'e-flat-b',
        type: 'verified_accessible',
        distanceMeters: 60,
        accessible: true,
        hasStairs: false,
        maxGradePct: 4.5,
      },
    ],
    hazards: [],
    generatedAtIso: new Date().toISOString(),
  };

  const plan = planAccessibleTrip({
    pack: elevPack,
    profiles: ['step_free'],
    originQuery: 'Start',
    destinationQuery: 'Goal',
    preference: 'accessibility',
  });

  assert.equal(plan.kind, 'transit_route');
  assert.equal(plan.accessibilityStatus, 'verified');
  assert.ok(plan.legs?.some((l) => l.route?.code === 'E2F'));
  assert.ok(!plan.legs?.some((l) => l.route?.code === 'E2S'));
});

test('spoken tasks map to the intent that acts on them', () => {
  const cases: [string, string, string | undefined][] = [
    ['I want to go to Megenagna', 'FIND_ROUTE', 'megenagna'],
    ['Which wheelchair accessible bus goes to Megenagna?', 'ACCESSIBILITY_CHECK', 'megenagna'],
    ['Notify me when we get close', 'ONBOARD_ALERTS', undefined],
    ['Start the trip', 'ONBOARD_ALERTS', undefined],
    ['Report a broken ramp at this stop', 'REPORT_BARRIER', undefined],
    ['Share my trip with my sister', 'SOS_SHARE', undefined],
  ];
  for (const [text, intent, dest] of cases) {
    const r = parseTransitIntent(text);
    assert.equal(r.intent, intent, text);
    if (dest) assert.equal(r.destinationQuery, dest, text);
  }
});

test('polite endings are not part of the place name', () => {
  assert.equal(parseTransitIntent('my aunt needs to get to Bole please').destinationQuery, 'bole');
  assert.equal(parseTransitIntent('take me to Megenagna now').destinationQuery, 'megenagna');
});
