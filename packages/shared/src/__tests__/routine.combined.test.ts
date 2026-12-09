import assert from 'node:assert/strict';
import test from 'node:test';
import { getAccessibilityRoutineConfig, resolvePrimaryProfile, resolveToolProfile } from '../routine.js';

test('blind + wheelchair keeps voice-first interaction but never loses step-free safety', () => {
  const profiles = ['voice_first', 'step_free'] as const;
  const cfg = getAccessibilityRoutineConfig([...profiles]);
  assert.equal(cfg.primaryProfile, 'voice_first');
  assert.equal(cfg.inputMethod, 'hands_free_voice');
  assert.equal(cfg.routingPreference, 'accessibility');
  assert.ok(cfg.boardingLeadTimeMultiplier >= 1.5);
  assert.equal(resolveToolProfile([...profiles]), 'step_free');
});

test('step-free listed first does not hide a combined cognitive profile', () => {
  const cfg = getAccessibilityRoutineConfig(['step_free', 'cognitive']);
  assert.equal(cfg.primaryProfile, 'cognitive');
  assert.equal(cfg.routingPreference, 'accessibility');
  assert.equal(cfg.reducedMotion, true);
  assert.equal(resolvePrimaryProfile(['step_free']), 'step_free');
  assert.equal(resolvePrimaryProfile([]), 'voice_first');
});
