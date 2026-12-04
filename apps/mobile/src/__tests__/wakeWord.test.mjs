import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matchWakeWord,
  parseVoiceLaunchUrl,
} from '../../.test-dist/wakeWord.js';
import {
  detectSpokenLanguage,
  parseTransitIntent,
} from '@inclusive-mobility/shared';

test('matchWakeWord matches default, prefixed, and custom wake phrases and extracts trailing commands', () => {
  const exact = matchWakeWord('Inclusive!', 'Inclusive');
  assert.equal(exact.matched, true);
  assert.equal(exact.command, '');

  const prefixed = matchWakeWord('Hey Inclusive, take me to Bole.', 'Inclusive');
  assert.equal(prefixed.matched, true);
  assert.equal(prefixed.command, 'take me to bole');

  const fullApp = matchWakeWord('OK Inclusive Mobility next bus to Piazza', 'Inclusive');
  assert.equal(fullApp.matched, true);
  assert.equal(fullApp.command, 'next bus to piazza');

  const custom = matchWakeWord('Hey Guide, find step-free route', 'Guide');
  assert.equal(custom.matched, true);
  assert.equal(custom.command, 'find step-free route');

  const unrelated = matchWakeWord('What is the weather today?', 'Inclusive');
  assert.equal(unrelated.matched, false);
  assert.equal(unrelated.command, '');
});

test('parseVoiceLaunchUrl handles native deep links and web voice launch params', () => {
  const nativeOnly = parseVoiceLaunchUrl('inclusivemobility://voice');
  assert.deepEqual(nativeOnly, { shouldOpenVoice: true, query: undefined });

  const nativeWithQuery = parseVoiceLaunchUrl(
    'inclusivemobility://voice?query=next+bus+to+Stadium',
  );
  assert.deepEqual(nativeWithQuery, {
    shouldOpenVoice: true,
    query: 'next bus to Stadium',
  });

  const webVoice = parseVoiceLaunchUrl('http://localhost:8081/?voice=1&q=Bole');
  assert.deepEqual(webVoice, { shouldOpenVoice: true, query: 'Bole' });

  const regularWeb = parseVoiceLaunchUrl('http://localhost:8081/');
  assert.deepEqual(regularWeb, { shouldOpenVoice: false });
});

test('end-to-end: wake word extracts multilingual command -> detectSpokenLanguage -> parseTransitIntent', () => {
  const wake = matchWakeWord('Hey Inclusive, ቀጣዩ አውቶቡስ መቼ ይደርሳል?', 'Inclusive');
  assert.equal(wake.matched, true);
  assert.equal(wake.command, 'ቀጣዩ አውቶቡስ መቼ ይደርሳል');

  const detected = detectSpokenLanguage(wake.command, 'en');
  assert.equal(detected.language, 'am');
  assert.equal(detected.confidence, 'high');

  const intent = parseTransitIntent(wake.command);
  assert.equal(intent.intent, 'NEXT_BUS_ETA');
});
