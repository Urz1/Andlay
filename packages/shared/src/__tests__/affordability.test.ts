import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateConcessionFare,
  CONCESSION_CONFIG,
  formatFareDisplay,
  fromMinorUnits,
  getCurrencyMinorScale,
  SimulatedProvider,
  toMinorUnits,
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

test('calculateConcessionFare supports multi-currency configs (ETB, RWF, KES, UGX)', () => {
  const cases = [
    { currency: 'ETB', baseFare: 10, tier: 'person_with_disability' as const, cap: 600, discount: 75, expectedSub: 7.5 },
    { currency: 'RWF', baseFare: 341, tier: 'student' as const, cap: 8000, discount: 50, expectedSub: 170.5 },
    { currency: 'KES', baseFare: 80, tier: 'person_with_disability' as const, cap: 3000, discount: 75, expectedSub: 60 },
    { currency: 'UGX', baseFare: 2000, tier: 'caregiver_companion' as const, cap: 50000, discount: 100, expectedSub: 2000 },
  ];
  for (const c of cases) {
    const res = calculateConcessionFare({
      baseFare: c.baseFare,
      currency: c.currency,
      tier: c.tier,
      subsidyUsedThisMonth: 0,
      monthlyCapOverride: c.cap,
      discountPctOverride: c.discount,
    });
    assert.equal(res.currency, c.currency);
    assert.equal(res.subsidy, c.expectedSub);
    assert.equal(res.riderPays, Math.round((c.baseFare - c.expectedSub) * 100) / 100);
    assert.equal(res.capRemaining, c.cap - c.expectedSub);
  }
});

test('formatFareDisplay avoids misleading 0 fare when fareSource is unavailable', () => {
  assert.equal(formatFareDisplay(0, 'RWF', 'unavailable'), 'Fare unavailable');
  assert.equal(formatFareDisplay(undefined, 'ETB', 'estimated'), 'Fare unavailable');
  assert.equal(formatFareDisplay(341, 'RWF', 'verified'), '341 RWF (verified)');
  assert.equal(formatFareDisplay(10, 'ETB', 'estimated'), '10 ETB (estimated)');
});

test('calculateConcessionFare supports uncapped city policies (monthlyCapOverride: null)', () => {
  const res = calculateConcessionFare({
    baseFare: 80,
    currency: 'KES',
    tier: 'person_with_disability',
    subsidyUsedThisMonth: 5000,
    monthlyCapOverride: null,
    discountPctOverride: 50,
  });
  assert.equal(res.currency, 'KES');
  assert.equal(res.hasMonthlyCap, false);
  assert.equal(res.capped, false);
  assert.equal(res.subsidy, 40);
  assert.equal(res.riderPays, 40);
});

test('ISO 4217 minor-unit helpers handle 2-decimal (ETB/KES) and 0-decimal (RWF) currencies', () => {
  assert.equal(getCurrencyMinorScale('ETB'), 100);
  assert.equal(getCurrencyMinorScale('KES'), 100);
  assert.equal(getCurrencyMinorScale('RWF'), 1);

  assert.equal(toMinorUnits(12.5, 'ETB'), 1250);
  assert.equal(fromMinorUnits(1250, 'ETB'), 12.5);
  assert.equal(toMinorUnits(341, 'RWF'), 341);

  const calc = calculateConcessionFare({
    baseFare: 10,
    currency: 'ETB',
    tier: 'person_with_disability',
    subsidyUsedThisMonth: 0,
  });
  assert.equal(calc.baseFareMinor, 1000);
  assert.equal(calc.subsidyMinor, 750);
  assert.equal(calc.riderPaysMinor, 250);
});
