import { z } from 'zod';

export const GlobalPolicyBaselineSchema = z.object({
  maxRampInclinePct: z.literal(8),
  minTouchTargetDp: z.number().int().min(48),
  prepareRadiusMeters: z.number().positive(),
  alightRadiusMeters: z.number().positive(),
  zeroPiiTelemetry: z.literal(true),
  cognitiveZeroTransferPreferred: z.literal(true),
});
export type GlobalPolicyBaseline = z.infer<typeof GlobalPolicyBaselineSchema>;

export const RegionalOverrideSchema = z.object({
  cityId: z.string().min(1),
  countryCode: z.string().min(2).max(3),
  currency: z.string().min(3).max(4).optional(),
  distanceUnit: z.enum(['km', 'miles']).optional(),
  maxTransferWalkMeters: z.number().positive().optional(),
  languages: z.array(z.string().min(2)).optional(),
  updatedAtIso: z.string().min(1),
});
export type RegionalOverride = z.infer<typeof RegionalOverrideSchema>;

export const SignedPolicyManifestSchema = z.object({
  version: z.string().min(1),
  keyId: z.string().min(1),
  alg: z.enum(['Ed25519', 'RS256']),
  issuedAtIso: z.string().min(1),
  globalBaseline: GlobalPolicyBaselineSchema,
  regionalOverrides: z.record(z.string(), RegionalOverrideSchema),
  signature: z.string().min(1),
});
export type SignedPolicyManifest = z.infer<typeof SignedPolicyManifestSchema>;

export const DEFAULT_GLOBAL_POLICY_BASELINE: GlobalPolicyBaseline = {
  maxRampInclinePct: 8,
  minTouchTargetDp: 48,
  prepareRadiusMeters: 400,
  alightRadiusMeters: 180,
  zeroPiiTelemetry: true,
  cognitiveZeroTransferPreferred: true,
};
