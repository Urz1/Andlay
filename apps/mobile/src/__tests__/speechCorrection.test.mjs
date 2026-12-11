import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSpeechVocabulary, correctTranscript } from '../../.test-dist/speechCorrection.js';

const vocab = buildSpeechVocabulary(
  [{ name: 'Marathon Motor (Megenagna)' }, { name: 'Piassa Arada' }, { name: 'Kality' }, { name: 'Mexico Square' }],
  { gerji: 'x' },
);

test('vocabulary keeps the bracketed place name and the full name', () => {
  assert.ok(vocab.includes('Megenagna'));
  assert.ok(vocab.includes('Marathon Motor'));
  assert.ok(vocab.includes('gerji'));
});

test('close mishearings snap to the known stop', () => {
  assert.equal(correctTranscript(['next bus to Megenaga'], vocab), 'next bus to Megenagna');
  assert.equal(correctTranscript(['bus to Kality'], vocab), 'bus to Kality');
  assert.equal(correctTranscript(['Mexico square'], vocab), 'Mexico Square');
});

test('uses a later alternative when it fits a stop better', () => {
  assert.equal(correctTranscript(["next bus to McDonald's", 'next bus to Megenagna'], vocab), 'next bus to Megenagna');
});

test('unrelated speech is left alone', () => {
  assert.equal(correctTranscript(['what is the weather'], vocab), 'what is the weather');
});
