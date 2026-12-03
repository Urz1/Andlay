import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEtaEstimate,
  filterRoutesForProfiles,
  formatEtaSourceLabel,
  haversineMeters,
  parseTransitIntent,
  planAccessibleTrip,
  SAMPLE_CITY_PACKS,
  SUPPORTED_LANGUAGES,
  TRANSIT_I18N,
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
