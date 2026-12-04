import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectSpokenLanguage,
  parseTransitIntent,
  TRANSIT_I18N,
} from '../index.js';

test('detectSpokenLanguage accurately detects core Horn of Africa languages and English', () => {
  assert.equal(detectSpokenLanguage('ቀጣዩ አውቶቡስ መቼ ይደርሳል?').language, 'am');
  assert.equal(detectSpokenLanguage('ቀጻሊ ኣውቶቡስ መዓስ ክመጽእ እዩ?').language, 'ti');
  assert.equal(detectSpokenLanguage('Otoobisii itti aanu yoom dhufa?').language, 'om');
  assert.equal(detectSpokenLanguage('Baska xiga goorma ayuu imaanayaa?').language, 'so');
  assert.equal(detectSpokenLanguage('When is the next wheelchair accessible bus arriving?').language, 'en');
});

test('detectSpokenLanguage detects non-Latin and Latin international languages from TRANSIT_I18N', () => {
  const cases: Array<[string, string]> = [
    ['ar', 'متى تصل الحافلة القادمة؟'],
    ['zh', '下一班公交车什么时候到？'],
    ['ja', '次のバスはいつ来ますか？'],
    ['ko', '다음 버스는 언제 오나요?'],
    ['hi', 'अगली बस कब आएगी?'],
    ['ru', 'Когда придет следующий автобус?'],
    ['fr', 'Quand arrive le prochain bus accessible en fauteuil roulant ?'],
    ['es', '¿Cuándo llega el próximo autobús accesible?'],
    ['pt', 'Quando chega o próximo ônibus acessível?'],
    ['de', 'Wann kommt der nächste barrierefreie Bus?'],
    ['sw', 'Basi linalofuata linafika lini?'],
  ];

  for (const [expectedLang, sample] of cases) {
    const res = detectSpokenLanguage(sample);
    assert.equal(res.language, expectedLang, `Expected ${expectedLang} for "${sample}", got ${res.language}`);
    assert.notEqual(res.confidence, 'low');
  }
});

test('detectSpokenLanguage preserves fallbackLanguage on empty or ambiguous proper nouns and feeds parseTransitIntent', () => {
  const empty = detectSpokenLanguage('   ', 'am');
  assert.equal(empty.language, 'am');
  assert.equal(empty.confidence, 'low');

  const properNoun = detectSpokenLanguage('Bole', 'om');
  assert.equal(properNoun.language, 'om');
  assert.equal(properNoun.confidence, 'low');

  const amPrompt = TRANSIT_I18N.am.quickPrompts[0];
  const det = detectSpokenLanguage(amPrompt, 'en');
  assert.equal(det.language, 'am');
  const parsed = parseTransitIntent(amPrompt);
  assert.equal(parsed.intent, 'NEXT_BUS_ETA');
});
