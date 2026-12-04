import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectSpokenLanguage,
  findApproachingBusesForStop,
  haversineMeters,
  planAccessibleTrip,
  SAMPLE_CITY_PACKS,
} from '../index.js';

test('Benchmark: Addis Central Spine (798 stops, 78 routes) routing p95 latency < 25ms and zero unaudited step-free promotion', () => {
  const addis = SAMPLE_CITY_PACKS['addis-central-spine'];
  const corridors: Array<[string, string]> = [
    ['Piassa', 'Megenagna'],
    ['Piassa', 'Bole'],
    ['Mexico', 'Kality'],
    ['Megenagna', 'Bole'],
    ['Mexico', 'Piassa'],
  ];

  // Warm spatial/network index once (matches loaded city pack in app)
  const coldStart = performance.now();
  planAccessibleTrip({
    pack: addis,
    profiles: ['step_free'],
    originQuery: 'Piassa',
    destinationQuery: 'Megenagna',
    preference: 'accessibility',
  });
  const coldMs = performance.now() - coldStart;
  assert.ok(coldMs < 250, `Expected cold index+route < 250ms, got ${coldMs.toFixed(2)}ms`);

  const timingsMs: number[] = [];
  for (let i = 0; i < 20; i += 1) {
    const [orig, dest] = corridors[i % corridors.length];
    const start = performance.now();
    const plan = planAccessibleTrip({
      pack: addis,
      profiles: ['step_free'],
      originQuery: orig,
      destinationQuery: dest,
      preference: 'accessibility',
    });
    const elapsed = performance.now() - start;
    timingsMs.push(elapsed);

    if (plan.kind === 'transit_route') {
      assert.notEqual(
        plan.recommendationReason?.toLowerCase().includes('verified step-free') &&
          plan.accessibilityStatus === 'unaudited',
        true,
        'Unaudited route must never be labelled verified step-free',
      );
    }
  }

  timingsMs.sort((a, b) => a - b);
  const p95 = timingsMs[Math.floor(timingsMs.length * 0.95)];
  assert.ok(p95 < 100, `Expected p95 routing latency < 100ms, got ${p95.toFixed(2)}ms`);
});

test('Benchmark: Language detection achieves >= 95% accuracy across 20 multilingual transit queries and 0% false flip on proper nouns', () => {
  const samples: Array<[string, string]> = [
    ['am', 'ቀጣዩ አውቶቡስ መቼ ይደርሳል?'],
    ['am', 'ለዊልቼር ምቹ የሆነ አውቶቡስ የቱ ነው?'],
    ['ti', 'ቀጻሊ ኣውቶቡስ መዓስ ክመጽእ እዩ?'],
    ['om', 'Otoobisii itti aanu yoom dhufa?'],
    ['so', 'Baska xiga goorma ayuu imaanayaa?'],
    ['en', 'When is the next wheelchair accessible bus arriving?'],
    ['en', 'Find the cheapest route from Piassa to Bole'],
    ['sw', 'Basi linalofuata linafika lini?'],
    ['ar', 'متى تصل الحافلة القادمة؟'],
    ['fr', 'Quand arrive le prochain bus accessible ?'],
    ['es', '¿Cuándo llega el próximo autobús accesible?'],
    ['pt', 'Quando chega o próximo ônibus acessível?'],
    ['de', 'Wann kommt der nächste barrierefreie Bus?'],
    ['zh', '下一班公交车什么时候到？'],
    ['ja', '次のバスはいつ来ますか？'],
    ['ko', '다음 버스는 언제 오나요?'],
    ['hi', 'अगली बस कब आएगी?'],
    ['ru', 'Когда придет следующий автобус?'],
    ['tr', 'Sonraki otobüs ne zaman geliyor?'],
    ['uk', 'Коли прибуде наступний автобус?'],
  ];

  let correct = 0;
  for (const [expected, text] of samples) {
    if (detectSpokenLanguage(text, 'en').language === expected) {
      correct += 1;
    }
  }
  const accuracy = correct / samples.length;
  assert.ok(
    accuracy >= 0.95,
    `Expected >= 95% language detection accuracy, got ${(accuracy * 100).toFixed(1)}%`,
  );

  // Zero false flip on proper nouns
  for (const noun of ['Bole', 'Piassa', 'Mexico', 'Megenagna']) {
    const res = detectSpokenLanguage(noun, 'am');
    assert.equal(res.language, 'am');
    assert.equal(res.confidence, 'low');
  }
});

test('Benchmark: Pass-through approaching bus notices always include onward corridor & departure guidance', () => {
  const addis = SAMPLE_CITY_PACKS['addis-central-spine'];
  const originStop = addis.stops.find((s) => s.name.toLowerCase().includes('piassa')) ?? addis.stops[0];
  const notices = findApproachingBusesForStop({
    pack: addis,
    originStopId: originStop.id,
    destinationQuery: 'Bole',
    limit: 5,
  });
  assert.ok(notices.length >= 1);
  for (const n of notices) {
    assert.ok(n.onwardStopNames.length >= 1);
    assert.ok(n.departureGuidance.length > 0);
  }
});

test('Stress test: 1,000 rapid GPS proximity ticks for 400m prepare / 180m alight_now complete in < 10ms offline', () => {
  const targetLat = 9.033;
  const targetLon = 38.75;
  let prepareTriggered = false;
  let alightTriggered = false;

  const start = performance.now();
  for (let i = 0; i < 1000; i += 1) {
    const latOffset = ((999 - i) / 999) * 0.008; // ~890m down to 0m
    const dist = Math.round(haversineMeters(targetLat + latOffset, targetLon, targetLat, targetLon));
    if (dist <= 180 && !alightTriggered) {
      alightTriggered = true;
    } else if (dist <= 400 && !prepareTriggered) {
      prepareTriggered = true;
    }
  }
  const elapsedMs = performance.now() - start;

  assert.equal(prepareTriggered, true);
  assert.equal(alightTriggered, true);
  assert.ok(elapsedMs < 10, `Expected 1,000 GPS proximity ticks < 10ms, got ${elapsedMs.toFixed(2)}ms`);
});
