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
  gtfsStopId: z.string().optional(),
  cityId: z.string(),
  name: z.string(),
  nameStatus: z.enum(['named', 'unknown']).optional(),
  nameSource: z.enum(['gtfs_stop', 'parent_station', 'unknown']).optional(),
  parentStationId: z.string().optional(),
  locationType: z
    .enum(['stop_platform', 'station', 'entrance_exit', 'generic_node', 'boarding_area'])
    .optional(),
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

export const RoutePatternSchema = z.object({
  id: z.string(),
  directionId: z.enum(['0', '1']),
  headsign: z.string().optional(),
  serviceId: z.string().optional(),
  serviceClass: z.enum(['weekday', 'weekend', 'daily', 'custom', 'unknown']).optional(),
  calendarStatus: z.enum(['active', 'historical', 'unknown']).optional(),
  stopIds: z.array(z.string()).min(2),
  polyline: z.array(z.tuple([z.number(), z.number()])).optional(),
  shapeQuality: z.enum(['ok', 'marginal', 'broken', 'none']).optional(),
  tripCount: z.number().int().positive().optional(),
});
export type RoutePattern = z.infer<typeof RoutePatternSchema>;

export const FareSourceSchema = z.enum(['verified', 'estimated', 'unavailable']);
export type FareSource = z.infer<typeof FareSourceSchema>;

export const FareProductSchema = z.object({
  fareId: z.string(),
  price: z.number().nonnegative(),
  currency: z.string(),
  paymentMethod: z.number().int().optional(),
  transfers: z.number().int().optional(),
  agencyId: z.string().optional(),
  fareSource: FareSourceSchema,
  provenance: FieldProvenanceSchema.optional(),
});
export type FareProduct = z.infer<typeof FareProductSchema>;

export const TransitRouteSchema = z.object({
  id: z.string(),
  gtfsRouteId: z.string().optional(),
  cityId: z.string(),
  code: z.string(),
  name: z.string(),
  mode: TransitModeSchema,
  operator: z.string(),
  agencyId: z.string().optional(),
  agencyUrl: z.string().optional(),
  agencyTimezone: z.string().optional(),
  colorHex: z.string(),
  stopIds: z.array(z.string()).min(2),
  patterns: z.array(RoutePatternSchema).min(1).optional(),
  headwayMinutes: z.number().positive(),
  vehicleAccessibility: VehicleAccessibilitySchema,
  fareEstimateLocal: z.number().nonnegative(),
  fareSource: FareSourceSchema.optional(),
  fareProducts: z.array(FareProductSchema).optional(),
  fareProvenance: FieldProvenanceSchema.optional(),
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
  lat: z.number().optional(),
  lon: z.number().optional(),
  severity: z.enum(['low', 'medium', 'high']).optional(),
  category: z.enum([
    'blocked_sidewalk',
    'broken_ramp',
    'degraded_tactile',
    'missing_lighting',
    'overcrowding',
    'driver_refusal',
    'dangerous_crossing',
    'missing_sidewalk',
    'accident_hotspot',
    'unsafe_transfer',
  ]),
  description: z.string(),
  status: z.enum(['reported', 'opd_verified', 'resolved']),
  createdAtIso: z.string(),
});
export type HazardReport = z.infer<typeof HazardReportSchema>;

export const TransferEdgeSchema = z.object({
  id: z.string(),
  fromStopId: z.string(),
  toStopId: z.string(),
  type: z.enum([
    'shared_stop',
    'walking_candidate',
    'verified_accessible',
    'pedestrian_segment',
  ]),
  distanceMeters: z.number().nonnegative(),
  estimatedWalkMinutes: z.number().nonnegative().optional(),
  accessible: z.union([z.boolean(), z.literal('unaudited')]),
  maxGradePct: z.number().nonnegative().optional(),
  hasStairs: z.union([z.boolean(), z.literal('unaudited')]).optional(),
  elevationGainMeters: z.number().optional(),
  hasSidewalk: z.union([z.boolean(), z.literal('unaudited')]).optional(),
  hasSafeCrossing: z.union([z.boolean(), z.literal('unaudited')]).optional(),
  lighting: z.union([z.enum(['good', 'poor', 'none']), z.literal('unaudited')]).optional(),
  safetyRating: z.union([z.number().min(1).max(5), z.literal('unaudited')]).optional(),
  safetyHazardNote: z.string().optional(),
  provenance: FieldProvenanceSchema.optional(),
});
export type TransferEdge = z.infer<typeof TransferEdgeSchema>;

export const FareRuleSchema = z.object({
  id: z.string(),
  mode: TransitModeSchema,
  operator: z.string().optional(),
  baseFare: z.number().nonnegative(),
  perKmFare: z.number().nonnegative().optional(),
  currency: z.string(),
  fareSource: FareSourceSchema,
  concessionEligible: z.boolean().optional(),
  provenance: FieldProvenanceSchema.optional(),
});
export type FareRule = z.infer<typeof FareRuleSchema>;

export const LastMileServiceSchema = z.object({
  id: z.string(),
  cityId: z.string(),
  name: z.string(),
  serviceType: z.enum([
    'community_shuttle',
    'drt_zone',
    'e_bajaj',
    'assist_ride',
    'wav_ride',
    'cycling_feeder',
  ]),
  hubStopIds: z.array(z.string()),
  coverageAreaName: z.string(),
  centerLat: z.number().optional(),
  centerLon: z.number().optional(),
  radiusMeters: z.number().positive().optional(),
  fareEstimate: z.number().nonnegative(),
  currency: z.string(),
  fareSource: FareSourceSchema,
  wheelchairAccessible: z.union([z.boolean(), z.literal('unaudited')]),
  bookingMethod: z.enum(['hail', 'ussd', 'app', 'phone']),
  provenance: FieldProvenanceSchema.optional(),
});
export type LastMileService = z.infer<typeof LastMileServiceSchema>;

export const JourneyPreferenceSchema = z.enum([
  'balanced',
  'accessibility',
  'safety',
  'affordability',
  'min_walking',
  'min_transfers',
  'fastest',
]);
export type JourneyPreference = z.infer<typeof JourneyPreferenceSchema>;

export const AgencyInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string().optional(),
  timezone: z.string().optional(),
  lang: z.string().optional(),
});
export type AgencyInfo = z.infer<typeof AgencyInfoSchema>;

export const ServiceCalendarSchema = z.object({
  serviceId: z.string(),
  serviceClass: z.enum(['weekday', 'weekend', 'daily', 'custom', 'unknown']),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  addedDates: z.array(z.string()).optional(),
  removedDates: z.array(z.string()).optional(),
  isExpired: z.boolean(),
  seasonalLabel: z.string().optional(),
});
export type ServiceCalendar = z.infer<typeof ServiceCalendarSchema>;

export const ServiceValiditySchema = z.object({
  status: z.enum(['active', 'historical', 'partial', 'unknown']),
  importDate: z.string(),
  earliestStartDate: z.string().optional(),
  latestEndDate: z.string().optional(),
  activeServiceIds: z.array(z.string()).optional(),
  expiredServiceIds: z.array(z.string()).optional(),
});
export type ServiceValidity = z.infer<typeof ServiceValiditySchema>;

export const StopConsolidationCandidateSchema = z.object({
  candidateId: z.string(),
  stopIds: z.array(z.string()).min(2),
  gtfsStopIds: z.array(z.string()).min(2),
  distanceMeters: z.number().nonnegative(),
  reason: z.string(),
  confidence: z.enum(['high', 'medium', 'low']),
  status: z.enum(['candidate', 'kept_separate']),
  parentStationId: z.string().optional(),
  sharedRouteIds: z.array(z.string()).optional(),
});
export type StopConsolidationCandidate = z.infer<typeof StopConsolidationCandidateSchema>;

export const CityConfigSchema = z.object({
  id: z.string(),
  name: z.string(),
  country: z.string(),
  countryCode: z.string().optional(),
  timezone: z.string().optional(),
  defaultLanguage: z.string().optional(),
  languages: z.array(z.string()),
  enabledModes: z.array(TransitModeSchema),
  currency: z.string(),
  supportsLiveGtfsRt: z.boolean(),
  demo: z.boolean().optional(),
  packVersion: z.string().optional(),
  updatedAtIso: z.string().optional(),
  attribution: z.string().optional(),
  auditCoveragePct: z.number().min(0).max(100).optional(),
  maxTransferWalkMeters: z.number().positive().optional(),
  stopAliases: z.record(z.string(), z.string()).optional(),
  demoRoutePresets: z.array(z.tuple([z.string(), z.string()])).optional(),
  concessionRules: z
    .record(
      z.string(),
      z.object({
        discountPct: z.number().min(0).max(100),
        monthlyCap: z.number().nonnegative().nullable().optional(),
        assumptionNote: z.string().optional(),
      }),
    )
    .optional(),
  bounds: z
    .object({
      minLat: z.number(),
      maxLat: z.number(),
      minLon: z.number(),
      maxLon: z.number(),
    })
    .optional(),
});
export type CityConfig = z.infer<typeof CityConfigSchema>;

export const CityPackSchema = z.object({
  city: CityConfigSchema,
  stops: z.array(TransitStopSchema),
  routes: z.array(TransitRouteSchema),
  hazards: z.array(HazardReportSchema),
  transfers: z.array(TransferEdgeSchema).optional(),
  fareRules: z.array(FareRuleSchema).optional(),
  lastMileServices: z.array(LastMileServiceSchema).optional(),
  agencies: z.array(AgencyInfoSchema).optional(),
  serviceCalendars: z.array(ServiceCalendarSchema).optional(),
  serviceValidity: ServiceValiditySchema.optional(),
  stopConsolidationCandidates: z.array(StopConsolidationCandidateSchema).optional(),
  sourceProvenance: FieldProvenanceSchema.optional(),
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
