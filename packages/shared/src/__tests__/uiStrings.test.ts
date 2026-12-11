import assert from 'node:assert/strict';
import test from 'node:test';
import { UI_TRANSLATED_LANGUAGES, uiString } from '../uiStrings.js';

test('uiString falls back to English', () => {
  assert.equal(uiString('account.title', 'en'), 'Your account');
  assert.equal(uiString('account.title', 'xx'), 'Your account');
});
test('uiString translates covered languages', () => {
  assert.equal(uiString('account.signIn', 'fr'), 'Se connecter');
  assert.notEqual(uiString('account.signIn', 'am'), 'Sign in');
});
test('core five languages are covered', () => {
  for (const l of ['en', 'am', 'om', 'ti', 'so']) assert.ok(UI_TRANSLATED_LANGUAGES.includes(l as never));
});
