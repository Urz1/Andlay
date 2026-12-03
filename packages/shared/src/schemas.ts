import { z } from 'zod';

/**
 * Adaptive interaction profiles (no forced medical disclosure).
 * Users can combine multiple profiles to tailor audio, visual, haptic, and routing behavior.
 */
export const AccessibilityProfileSchema = z.enum([
  'voice_first',   // Blind & low-vision: TalkBack/VoiceOver, conversational AI, audio stop alerts
  'visual_haptic', // Deaf & hard-of-hearing: visual banners, vibration patterns, zero voice-call flows
  'step_free',     // Wheelchair & mobility-limited: low-floor vehicles, curb ramps, smooth paths
  'simplified',    // Cognitive, low-literacy, elderly, students: Easy Mode & landmark guidance
]);
export type AccessibilityProfile = z.infer<typeof AccessibilityProfileSchema>;

export const TransitModeSchema = z.enum([
  'bus',
  'ev_bus',
  'brt_lrt',
  'minibus',
  'e_bajaj',
  'assist_ride',
  'wav_ride',
]);
export type TransitMode = z.infer<typeof TransitModeSchema>;

export const DataSourceSchema = z.enum([
  'live_agency',
  'crowd_beacon',
  'scheduled_estimate',
  'simulated',
]);
export type DataSource = z.infer<typeof DataSourceSchema>;

export const FieldProvenanceSchema = z.object({
  source: z.string(),
  date: z.string(),
  confidence: z.enum(['high', 'medium', 'low', 'unaudited']),
  audited: z.boolean(),
});
export type FieldProvenance = z.infer<typeof FieldProvenanceSchema>;

export const StopAccessibilitySchema = z.object({
  wheelchairBoarding: z.enum(['none', 'partial', 'full', 'unaudited']),
  curbRampSlopeOk: z.union([z.boolean(), z.literal('unaudited')]),
  tactilePavingStatus: z.enum(['intact', 'degraded', 'absent', 'unaudited']),
  hasShelter: z.union([z.boolean(), z.literal('unaudited')]),
  hasSeating: z.union([z.boolean(), z.literal('unaudited')]),
  hasLighting: z.union([z.boolean(), z.literal('unaudited')]),
  safetyRating: z.union([z.number().min(1).max(5), z.literal('unaudited')]),
  announcements: z
    .enum(['audio_visual', 'audio_only', 'visual_only', 'none', 'unaudited'])
    .optional(),
  landmarkAudioCue: z.string(),
  opdVerified: z.boolean().default(false),
  provenance: z.record(z.string(), FieldProvenanceSchema).optional(),
});
export type StopAccessibility = z.infer<typeof StopAccessibilitySchema>;

export const TransitStopSchema = z.object({
  id: z.string(),
  cityId: z.string(),
  name: z.string(),
  lat: z.number().nullable(),
  lon: z.number().nullable(),
  accessibility: StopAccessibilitySchema,
  dataSource: DataSourceSchema.optional(),
  dataQuality: z.string().optional(),
});
export type TransitStop = z.infer<typeof TransitStopSchema>;

export const VehicleAccessibilitySchema = z.object({
  floorType: z.enum(['low_floor_kneeling', 'standard_step', 'high_step']),
  rampOrLift: z.boolean(),
  audioStopAnnouncements: z.boolean(),
  visualStopDisplays: z.boolean(),
  crowdingLevel: z.enum(['low', 'medium', 'high', 'full']),
});
export type VehicleAccessibility = z.infer<typeof VehicleAccessibilitySchema>;

export const TransitRouteSchema = z.object({
  id: z.string(),
  cityId: z.string(),
  code: z.string(),
  name: z.string(),
  mode: TransitModeSchema,
  operator: z.string(),
  colorHex: z.string(),
  stopIds: z.array(z.string()).min(2),
  headwayMinutes: z.number().positive(),
  vehicleAccessibility: VehicleAccessibilitySchema,
  fareEstimateLocal: z.number().nonnegative(),
  currency: z.string(),
  dataSource: DataSourceSchema.optional(),
  dataQuality: z.string().optional(),
});
export type TransitRoute = z.infer<typeof TransitRouteSchema>;

export const EtaConfidenceSchema = DataSourceSchema;
export type EtaConfidence = z.infer<typeof EtaConfidenceSchema>;

export const EtaEstimateSchema = z.object({
  routeId: z.string(),
  stopId: z.string(),
  minutesAway: z.number().nonnegative(),
  confidence: EtaConfidenceSchema,
  dataSource: DataSourceSchema,
  dataQuality: z.string(),
  vehicleAccessibility: VehicleAccessibilitySchema,
  updatedAtIso: z.string(),
});
export type EtaEstimate = z.infer<typeof EtaEstimateSchema>;

export const HazardReportSchema = z.object({
  id: z.string(),
  cityId: z.string(),
  stopId: z.string().optional(),
  category: z.enum([
    'blocked_sidewalk',
    'broken_ramp',
    'degraded_tactile',
    'missing_lighting',
    'overcrowding',
    'driver_refusal',
  ]),
  description: z.string(),
  status: z.enum(['reported', 'opd_verified', 'resolved']),
  createdAtIso: z.string(),
});
export type HazardReport = z.infer<typeof HazardReportSchema>;

export const CityConfigSchema = z.object({
  id: z.string(),
  name: z.string(),
  country: z.string(),
  languages: z.array(z.string()),
  enabledModes: z.array(TransitModeSchema),
  currency: z.string(),
  supportsLiveGtfsRt: z.boolean(),
  demo: z.boolean().optional(),
});
export type CityConfig = z.infer<typeof CityConfigSchema>;

export const CityPackSchema = z.object({
  city: CityConfigSchema,
  stops: z.array(TransitStopSchema),
  routes: z.array(TransitRouteSchema),
  hazards: z.array(HazardReportSchema),
  generatedAtIso: z.string(),
});
export type CityPack = z.infer<typeof CityPackSchema>;

export const SdgImpactMetricsSchema = z.object({
  sdg11VerifiedAccessibleStopsPct: z.number().min(0).max(100),
  sdg11AccessibleTripsCompleted: z.number().nonnegative(),
  sdg10ActiveUsersByProfile: z.record(AccessibilityProfileSchema, z.number().nonnegative()),
  sdg4StudentVoucherTrips: z.number().nonnegative(),
  sdg5SafetyRatedStopsPct: z.number().min(0).max(100),
  sdg9HazardsReported: z.number().nonnegative(),
  sdg9HazardsResolved: z.number().nonnegative(),
});
export type SdgImpactMetrics = z.infer<typeof SdgImpactMetricsSchema>;
