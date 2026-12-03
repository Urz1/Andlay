import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateConcessionFare,
  CONCESSION_CONFIG,
  SimulatedProvider,
} from '../index.js';

test('calculateConcessionFare applies tier discounts accurately', () => {
  const pwd = calculateConcessionFare({
    baseFareEtb: 10,
    tier: 'person_with_disability',
    subsidyUsedThisMonthEtb: 0,
  });
  assert.equal(pwd.subsidyEtb, 7.5);
  assert.equal(pwd.riderPaysEtb, 2.5);
  assert.equal(pwd.capped, false);

  const student = calculateConcessionFare({
    baseFareEtb: 20,
    tier: 'student',
    subsidyUsedThisMonthEtb: 0,
  });
  assert.equal(student.subsidyEtb, 10);
  assert.equal(student.riderPaysEtb, 10);

  const caregiver = calculateConcessionFare({
    baseFareEtb: 15,
    tier: 'caregiver_companion',
    subsidyUsedThisMonthEtb: 0,
  });
  assert.equal(caregiver.subsidyEtb, 15);
  assert.equal(caregiver.riderPaysEtb, 0);
});

test('calculateConcessionFare enforces monthly subsidy cap', () => {
  const cap = CONCESSION_CONFIG.student.monthlyCapEtb;
  const nearCap = calculateConcessionFare({
    baseFareEtb: 20,
    tier: 'student',
    subsidyUsedThisMonthEtb: cap - 4,
  });
  assert.equal(nearCap.subsidyEtb, 4);
  assert.equal(nearCap.riderPaysEtb, 16);
  assert.equal(nearCap.capRemainingEtb, 0);
  assert.equal(nearCap.capped, true);
});

test('SimulatedProvider marks all operations as simulated', async () => {
  const provider = new SimulatedProvider();
  assert.equal(provider.isSimulated, true);
  assert.ok(provider.name.includes('Simulated payments'));

  const issued = await provider.issueCredit({ riderId: 'r1', amountEtb: 100 });
  assert.equal(issued.ok, true);
  assert.ok(issued.referenceId.startsWith('SIM-ISSUE-'));

  const settled = await provider.settleFare({ riderId: 'r1', amountEtb: 2.5 });
  assert.equal(settled.ok, true);
  assert.ok(settled.referenceId.startsWith('SIM-SETTLE-'));
});
