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
  monthlyCapEtb: number;
  assumptionNote: string;
}

/**
 * TODO: Replace ASSUMPTION concession rates and monthly caps with verified
 * Addis Ababa Transport Bureau / MoE / NGO voucher policy parameters.
 */
export const CONCESSION_CONFIG: Record<EligibilityTier, TierConcessionRule> = {
  student: {
    tier: 'student',
    discountPct: 50,
    monthlyCapEtb: 400,
    assumptionNote:
      'ASSUMPTION (TODO): 50% subsidy up to 400 ETB/month (~40 trips at 10 ETB subsidy); no universal Anbessa/Sheger student concession exists today.',
  },
  person_with_disability: {
    tier: 'person_with_disability',
    discountPct: 75,
    monthlyCapEtb: 600,
    assumptionNote:
      'ASSUMPTION (TODO): 75% subsidy up to 600 ETB/month; designed to offset 96% multidimensional poverty & 1.5% allowance coverage cited in 2024/25 survey.',
  },
  caregiver_companion: {
    tier: 'caregiver_companion',
    discountPct: 100,
    monthlyCapEtb: 400,
    assumptionNote:
      'ASSUMPTION (TODO): 100% companion fare waiver up to 400 ETB/month to counter informal double-tariff charging on minibuses.',
  },
};

export interface FareCalculationResult {
  baseFareEtb: number;
  riderPaysEtb: number;
  subsidyEtb: number;
  capRemainingEtb: number;
  capped: boolean;
}

/**
 * Calculates per-trip rider fare and subsidy while enforcing the tier's monthly cap.
 */
export function calculateConcessionFare(params: {
  baseFareEtb: number;
  tier: EligibilityTier;
  subsidyUsedThisMonthEtb: number;
  monthlyCapOverrideEtb?: number;
}): FareCalculationResult {
  const { baseFareEtb, tier, subsidyUsedThisMonthEtb, monthlyCapOverrideEtb } = params;
  const safeBase = Math.max(0, Math.round(baseFareEtb * 100) / 100);
  const rule = CONCESSION_CONFIG[tier];
  const cap = monthlyCapOverrideEtb ?? rule.monthlyCapEtb;
  const remaining = Math.max(0, Math.round((cap - subsidyUsedThisMonthEtb) * 100) / 100);

  const desiredSubsidy = Math.round(safeBase * (rule.discountPct / 100) * 100) / 100;
  const subsidyEtb = Math.min(desiredSubsidy, remaining);
  const riderPaysEtb = Math.round((safeBase - subsidyEtb) * 100) / 100;

  return {
    baseFareEtb: safeBase,
    riderPaysEtb,
    subsidyEtb,
    capRemainingEtb: Math.round((remaining - subsidyEtb) * 100) / 100,
    capped: subsidyEtb < desiredSubsidy,
  };
}

export const VoucherSchema = z.object({
  id: z.string(),
  riderId: z.string(),
  tier: EligibilityTierSchema,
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
  type: z.enum(['issue', 'redeem']),
  amountEtb: z.number().nonnegative(),
  subsidyEtb: z.number().nonnegative(),
  riderPaidEtb: z.number().nonnegative(),
  provider: z.string(),
  simulated: z.literal(true),
  createdAtIso: z.string(),
});
export type VoucherLedgerEntry = z.infer<typeof VoucherLedgerEntrySchema>;

/**
 * PaymentProvider abstraction for voucher funding & fare settlement.
 * Telebirr / E-Birr integration plugs in here by implementing `issueCredit`
 * and `settleFare` against the Ethio Telecom / Telebirr Merchant API
 * (and verifying rider eligibility via Fayda Digital ID).
 */
export interface PaymentProvider {
  readonly name: string;
  readonly isSimulated: boolean;
  issueCredit(params: {
    riderId: string;
    amountEtb: number;
  }): Promise<{ ok: boolean; referenceId: string }>;
  settleFare(params: {
    riderId: string;
    amountEtb: number;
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
    amountEtb: number;
  }): Promise<{ ok: boolean; referenceId: string }> {
    return {
      ok: params.amountEtb > 0,
      referenceId: `SIM-ISSUE-${params.riderId}-${Date.now()}`,
    };
  }

  async settleFare(params: {
    riderId: string;
    amountEtb: number;
  }): Promise<{ ok: boolean; referenceId: string }> {
    return {
      ok: params.amountEtb >= 0,
      referenceId: `SIM-SETTLE-${params.riderId}-${Date.now()}`,
    };
  }
}
