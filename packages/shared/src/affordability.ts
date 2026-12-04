import { z } from 'zod';

export const EligibilityTierSchema = z.enum([
  'student',
  'person_with_disability',
  'caregiver_companion',
]);
export type EligibilityTier = z.infer<typeof EligibilityTierSchema>;

export interface TierConcessionRule {
  tier: EligibilityTier;
  discountPct: number;
  monthlyCap?: number | null;
  /** @deprecated Use monthlyCap */
  monthlyCapEtb: number;
  assumptionNote: string;
}

/**
 * Default percentage-based concession guidelines when a city has not supplied
 * its own `city.concessionRules`. Cities may override discountPct and monthlyCap
 * (including `monthlyCap: null` for uncapped concessions).
 */
export const DEFAULT_CONCESSION_POLICIES: Record<
  EligibilityTier,
  { tier: EligibilityTier; discountPct: number; assumptionNote: string }
> = {
  student: {
    tier: 'student',
    discountPct: 50,
    assumptionNote: 'Default 50% student concession template; configure city.concessionRules for local policy.',
  },
  person_with_disability: {
    tier: 'person_with_disability',
    discountPct: 75,
    assumptionNote: 'Default 75% disability concession template; configure city.concessionRules for local policy.',
  },
  caregiver_companion: {
    tier: 'caregiver_companion',
    discountPct: 100,
    assumptionNote: 'Default 100% companion waiver template; configure city.concessionRules for local policy.',
  },
};

/**
 * @deprecated Legacy Ethiopia-specific defaults retained for backward compatibility.
 * Prefer `city.concessionRules` + `DEFAULT_CONCESSION_POLICIES`.
 */
export const CONCESSION_CONFIG: Record<EligibilityTier, TierConcessionRule> = {
  student: {
    tier: 'student',
    discountPct: 50,
    monthlyCap: 400,
    monthlyCapEtb: 400,
    assumptionNote:
      'ASSUMPTION (TODO): 50% subsidy up to 400 ETB/month (~40 trips at 10 ETB subsidy); no universal Anbessa/Sheger student concession exists today.',
  },
  person_with_disability: {
    tier: 'person_with_disability',
    discountPct: 75,
    monthlyCap: 600,
    monthlyCapEtb: 600,
    assumptionNote:
      'ASSUMPTION (TODO): 75% subsidy up to 600 ETB/month; designed to offset 96% multidimensional poverty & 1.5% allowance coverage cited in 2024/25 survey.',
  },
  caregiver_companion: {
    tier: 'caregiver_companion',
    discountPct: 100,
    monthlyCap: 400,
    monthlyCapEtb: 400,
    assumptionNote:
      'ASSUMPTION (TODO): 100% companion fare waiver up to 400 ETB/month to counter informal double-tariff charging on minibuses.',
  },
};

export interface FareCalculationResult {
  currency: string;
  baseFare: number;
  riderPays: number;
  subsidy: number;
  capRemaining: number;
  baseFareMinor: number;
  riderPaysMinor: number;
  subsidyMinor: number;
  hasMonthlyCap: boolean;
  baseFareEtb: number;
  riderPaysEtb: number;
  subsidyEtb: number;
  capRemainingEtb: number;
  capped: boolean;
}

const ZERO_DECIMAL_CURRENCIES = new Set(['RWF', 'UGX', 'JPY', 'KRW', 'BIF', 'DJF']);

/**
 * Returns the ISO 4217 minor-unit multiplier for a currency (1 for zero-decimal
 * currencies like RWF/UGX, 100 for 2-decimal currencies like ETB/KES/EUR/USD).
 */
export function getCurrencyMinorScale(currency: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(currency.trim().toUpperCase()) ? 1 : 100;
}

/** Converts a major-unit monetary value into integer minor units. */
export function toMinorUnits(amount: number, currency: string): number {
  const scale = getCurrencyMinorScale(currency);
  return Math.round(amount * scale);
}

/** Converts integer minor units back into major-unit currency value. */
export function fromMinorUnits(minorUnits: number, currency: string): number {
  const scale = getCurrencyMinorScale(currency);
  return minorUnits / scale;
}

/**
 * Formats a fare estimate honestly without displaying "0" when fare data is unavailable.
 */
export function formatFareDisplay(
  amount: number | undefined,
  currency: string,
  fareSource: 'verified' | 'estimated' | 'unavailable' = 'estimated',
): string {
  if (fareSource === 'unavailable' || typeof amount !== 'number' || !Number.isFinite(amount)) {
    return 'Fare unavailable';
  }
  return `${amount} ${currency} (${fareSource})`;
}

/**
 * Calculates per-trip rider fare and subsidy while enforcing optional monthly caps.
 * Supports any ISO 4217 currency and city-specific concession overrides (including uncapped `monthlyCapOverride: null`).
 */
export function calculateConcessionFare(params: {
  baseFare?: number;
  baseFareEtb?: number;
  currency?: string;
  tier: EligibilityTier;
  subsidyUsedThisMonth?: number;
  subsidyUsedThisMonthEtb?: number;
  monthlyCapOverride?: number | null;
  monthlyCapOverrideEtb?: number;
  discountPctOverride?: number;
}): FareCalculationResult {
  const {
    baseFare,
    baseFareEtb,
    currency = 'ETB',
    tier,
    subsidyUsedThisMonth,
    subsidyUsedThisMonthEtb,
    monthlyCapOverride,
    monthlyCapOverrideEtb,
    discountPctOverride,
  } = params;
  const rawBase = baseFare ?? baseFareEtb ?? 0;
  const rawUsed = subsidyUsedThisMonth ?? subsidyUsedThisMonthEtb ?? 0;
  const safeBase = Math.max(0, Math.round(rawBase * 100) / 100);
  const rule = CONCESSION_CONFIG[tier];
  const discountPct = discountPctOverride ?? rule.discountPct;
  const hasMonthlyCap = monthlyCapOverride !== null;
  const cap = hasMonthlyCap ? (monthlyCapOverride ?? monthlyCapOverrideEtb ?? rule.monthlyCapEtb) : Infinity;
  const remaining = hasMonthlyCap ? Math.max(0, Math.round((cap - rawUsed) * 100) / 100) : Infinity;

  const desiredSubsidy = Math.round(safeBase * (discountPct / 100) * 100) / 100;
  const subsidy = hasMonthlyCap ? Math.min(desiredSubsidy, remaining) : desiredSubsidy;
  const riderPays = Math.round((safeBase - subsidy) * 100) / 100;
  const capRemaining = hasMonthlyCap ? Math.round((remaining - subsidy) * 100) / 100 : 0;

  return {
    currency,
    baseFare: safeBase,
    riderPays,
    subsidy,
    capRemaining,
    baseFareMinor: toMinorUnits(safeBase, currency),
    riderPaysMinor: toMinorUnits(riderPays, currency),
    subsidyMinor: toMinorUnits(subsidy, currency),
    hasMonthlyCap,
    baseFareEtb: safeBase,
    riderPaysEtb: riderPays,
    subsidyEtb: subsidy,
    capRemainingEtb: capRemaining,
    capped: hasMonthlyCap && subsidy < desiredSubsidy,
  };
}

export const VoucherSchema = z.object({
  id: z.string(),
  riderId: z.string(),
  tier: EligibilityTierSchema,
  currency: z.string(),
  balance: z.number().nonnegative().optional(),
  monthlyCap: z.number().nonnegative().nullable().optional(),
  subsidyUsedThisMonth: z.number().nonnegative().optional(),
  balanceEtb: z.number().nonnegative(),
  monthlyCapEtb: z.number().nonnegative(),
  subsidyUsedThisMonthEtb: z.number().nonnegative(),
  simulated: z.literal(true),
  createdAtIso: z.string(),
});
export type Voucher = z.infer<typeof VoucherSchema>;

export const VoucherLedgerEntrySchema = z.object({
  id: z.string(),
  voucherId: z.string(),
  riderId: z.string(),
  tier: EligibilityTierSchema,
  currency: z.string(),
  type: z.enum(['issue', 'redeem']),
  amount: z.number().nonnegative().optional(),
  subsidy: z.number().nonnegative().optional(),
  riderPaid: z.number().nonnegative().optional(),
  amountEtb: z.number().nonnegative(),
  subsidyEtb: z.number().nonnegative(),
  riderPaidEtb: z.number().nonnegative(),
  provider: z.string(),
  idempotencyKey: z.string().optional(),
  simulated: z.literal(true),
  createdAtIso: z.string(),
});
export type VoucherLedgerEntry = z.infer<typeof VoucherLedgerEntrySchema>;

/**
 * PaymentProvider abstraction for voucher funding & fare settlement.
 * Mobile-money / digital-ID providers (Telebirr, MTN MoMo, M-Pesa, etc.) plug in here.
 */
export interface PaymentProvider {
  readonly name: string;
  readonly isSimulated: boolean;
  issueCredit(params: {
    riderId: string;
    amount?: number;
    amountEtb?: number;
    currency?: string;
  }): Promise<{ ok: boolean; referenceId: string }>;
  settleFare(params: {
    riderId: string;
    amount?: number;
    amountEtb?: number;
    currency?: string;
  }): Promise<{ ok: boolean; referenceId: string }>;
}

/**
 * Simulated payment provider for hackathon & offline testing.
 * Never executes real money transfers.
 */
export class SimulatedProvider implements PaymentProvider {
  readonly name = 'SimulatedProvider (Simulated payments)';
  readonly isSimulated = true;

  async issueCredit(params: {
    riderId: string;
    amount?: number;
    amountEtb?: number;
    currency?: string;
  }): Promise<{ ok: boolean; referenceId: string }> {
    const amt = params.amount ?? params.amountEtb ?? 0;
    return {
      ok: amt > 0,
      referenceId: `SIM-ISSUE-${params.riderId}-${Date.now()}`,
    };
  }

  async settleFare(params: {
    riderId: string;
    amount?: number;
    amountEtb?: number;
    currency?: string;
  }): Promise<{ ok: boolean; referenceId: string }> {
    const amt = params.amount ?? params.amountEtb ?? 0;
    return {
      ok: amt >= 0,
      referenceId: `SIM-SETTLE-${params.riderId}-${Date.now()}`,
    };
  }
}
