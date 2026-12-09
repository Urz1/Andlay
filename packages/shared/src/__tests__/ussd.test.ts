import assert from 'node:assert/strict';
import test from 'node:test';
import {
  paginateUssdPayload,
  USSD_GSM7_MAX_CHARS,
  USSD_MAX_OCTETS,
  USSD_UCS2_MAX_CHARS,
  validateUssdDialCode,
  validateUssdPayload,
} from '../ussd.js';

test('validateUssdPayload enforces 160-char GSM-7 limit and strict 80-char (160-octet) UCS-2 limit for Geez', () => {
  const ascii80 = 'A'.repeat(80);
  const resAscii80 = validateUssdPayload(ascii80);
  assert.equal(resAscii80.valid, true);
  assert.equal(resAscii80.encoding, 'GSM-7');
  assert.equal(resAscii80.maxChars, USSD_GSM7_MAX_CHARS);

  const geez80 = 'ሀ'.repeat(80);
  const resGeez80 = validateUssdPayload(geez80);
  assert.equal(resGeez80.valid, true);
  assert.equal(resGeez80.encoding, 'UCS-2');
  assert.equal(resGeez80.containsGeez, true);
  assert.equal(resGeez80.charCount, 80);
  assert.equal(resGeez80.byteCount, 160);
  assert.equal(resGeez80.maxChars, USSD_UCS2_MAX_CHARS);
  assert.equal(resGeez80.maxBytes, USSD_MAX_OCTETS);
  assert.equal(resGeez80.requiresPagination, false);

  const geez81 = 'ሀ'.repeat(81);
  const resGeez81 = validateUssdPayload(geez81);
  assert.equal(resGeez81.valid, false);
  assert.equal(resGeez81.encoding, 'UCS-2');
  assert.equal(resGeez81.byteCount, 162);
  assert.equal(resGeez81.requiresPagination, true);
});

test('paginateUssdPayload splits UCS-2 Geez strings cleanly at the 80-character / 160-octet boundary', () => {
  const longAmharic =
    'አዲስ አበባ ትራንዚት፡ ቀጣዩ ተደራሽ አውቶቡስ SH016 ከፒያሳ ወደ መገናኛ በ3 ደቂቃ ውስጥ ይደርሳል። ዋጋ 10 ብር ነው። እባክዎ ይጠብቁ። ቀጣይ መውረጃ አራት ኪሎ ነው።';
  assert.ok(longAmharic.length > USSD_UCS2_MAX_CHARS);

  const paginated = paginateUssdPayload(longAmharic);
  assert.equal(paginated.encoding, 'UCS-2');
  assert.equal(paginated.maxCharsPerPage, 80);
  assert.ok(paginated.pages.length >= 2);

  for (const page of paginated.pages) {
    const check = validateUssdPayload(page);
    assert.equal(check.valid, true, `Page exceeded UCS-2 budget: ${page.length} chars`);
    assert.ok(check.charCount <= 80);
    assert.ok(check.byteCount <= 160);
  }
});

test('validateUssdDialCode accepts valid 3GPP USSD service codes and rejects malformed strings', () => {
  assert.equal(validateUssdDialCode('*889#'), true);
  assert.equal(validateUssdDialCode('*889*1*2#'), true);
  assert.equal(validateUssdDialCode('889#'), false);
  assert.equal(validateUssdDialCode('*889'), false);
});
