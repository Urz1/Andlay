import {
  assessRouteAndFleet,
  buildEtaEstimate,
  evaluateApproachThreshold,
  getRoutePatterns,
  haversineMeters,
  parseTransitIntent,
  type AccessibilityProfile,
  type AccessibilityRoutineConfig,
  type ApproachingBusNotice,
  type CityPack,
  type CognitiveActionCard,
  type EtaEstimate,
  type LiveBusMarker,
  type PlannedTrip,
  type RoutineAlertStage,
  type RoutineThresholdAlert,
  type TransitStop,
} from '@inclusive-mobility/shared';

export const ACCESSIBILITY_PROFILES_STORAGE_KEY = '@im_accessibility_profiles_v1';

export interface SimpleAsyncStorage {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
}

export async function saveAccessibilityProfiles(
  storage: SimpleAsyncStorage,
  profiles: AccessibilityProfile[],
): Promise<void> {
  const safe: AccessibilityProfile[] = profiles.length > 0 ? profiles : ['voice_first'];
  await storage.setItem(ACCESSIBILITY_PROFILES_STORAGE_KEY, JSON.stringify(safe));
}

export async function loadAccessibilityProfiles(
  storage: SimpleAsyncStorage,
): Promise<AccessibilityProfile[]> {
  try {
    const raw = await storage.getItem(ACCESSIBILITY_PROFILES_STORAGE_KEY);
    if (!raw) return ['voice_first'];
    const parsed = JSON.parse(raw) as AccessibilityProfile[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : ['voice_first'];
  } catch {
    return ['voice_first'];
  }
}

export interface OnlineAssistantResult {
  source: 'ollama' | 'deterministic_fallback';
  reply: string;
  model?: string;
  plan?: PlannedTrip | null;
  approachingBuses?: ApproachingBusNotice[];
  liveBuses?: LiveBusMarker[];
}

export interface VoiceTripExecutionResult {
  reply: string;
  plan: PlannedTrip | null;
  liveBuses: LiveBusMarker[];
  approachingBuses: ApproachingBusNotice[];
  cognitiveSteps: CognitiveActionCard[];
  fallbackTriggered: boolean;
  aiModelLabel?: string;
  elapsedMs: number;
}

/**
 * Executes a rider destination query with online-first LLM reasoning
 * and <50ms deterministic offline fallback using the active CityPack.
 */
export async function executeVoiceTripQuery(params: {
  cityPack: CityPack;
  profiles: AccessibilityProfile[];
  etas: EtaEstimate[];
  text: string;
  language: string;
  askOnline: () => Promise<OnlineAssistantResult | null>;
  fetchDrivers: (coords?: { lat: number; lon: number }) => Promise<LiveBusMarker[]>;
}): Promise<VoiceTripExecutionResult> {
  const { cityPack, profiles, etas, text, askOnline, fetchDrivers } = params;
  const onlineRes = await askOnline().catch(() => null);

  if (onlineRes?.source === 'ollama' && onlineRes.reply) {
    return {
      reply: onlineRes.reply,
      plan: onlineRes.plan ?? null,
      liveBuses: onlineRes.liveBuses ?? [],
      approachingBuses: onlineRes.approachingBuses ?? [],
      cognitiveSteps: [],
      fallbackTriggered: false,
      aiModelLabel: onlineRes.model ? `AI · ${onlineRes.model}` : 'AI',
      elapsedMs: 0,
    };
  }

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const parsed = parseTransitIntent(text, cityPack.city.stopAliases);
  const refStop = cityPack.stops.find((s) => s.lat !== null && s.lon !== null);
  const liveBuses = await fetchDrivers(
    refStop && refStop.lat !== null && refStop.lon !== null
      ? { lat: refStop.lat, lon: refStop.lon }
      : undefined,
  ).catch(() => []);

  const assessment = assessRouteAndFleet({
    pack: cityPack,
    profiles,
    originQuery: parsed.originQuery ?? '',
    destinationQuery: parsed.destinationQuery ?? '',
    liveDrivers: liveBuses,
    etas,
  });
  const elapsedMs =
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

  return {
    reply: assessment.spokenSummary,
    plan: assessment.plan,
    liveBuses: assessment.approachingBuses,
    approachingBuses: [],
    cognitiveSteps: assessment.cognitiveSteps,
    fallbackTriggered: true,
    elapsedMs,
  };
}

/**
 * Evaluates a live SSE driver_position event against the rider's boarding stop
 * and returns a proactive alert if the threshold stage transitioned.
 */
export function processLiveApproachEvent(params: {
  marker: LiveBusMarker;
  targetStop: TransitStop;
  destinationName: string;
  routineConfig: AccessibilityRoutineConfig;
  lastAlertStage: RoutineAlertStage | null;
  routeStops?: TransitStop[];
  stopsRemaining?: number;
  behindCount?: number;
}): RoutineThresholdAlert | null {
  const {
    marker,
    targetStop,
    destinationName,
    routineConfig,
    lastAlertStage,
    routeStops,
    stopsRemaining: explicitStopsRemaining,
    behindCount = 0,
  } = params;

  if (targetStop.lat === null || targetStop.lon === null) return null;
  const distanceMeters = Math.round(
    haversineMeters(marker.lat, marker.lon, targetStop.lat, targetStop.lon),
  );

  let stopsRemaining = explicitStopsRemaining;
  if (stopsRemaining === undefined && routeStops && routeStops.length >= 2) {
    let bestIdx = 0;
    let bestDist = Infinity;
    routeStops.forEach((s, idx) => {
      if (s.lat !== null && s.lon !== null) {
        const d = haversineMeters(marker.lat, marker.lon, s.lat, s.lon);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      }
    });
    const remaining = routeStops.length - 1 - bestIdx;
    if (remaining >= 1 && remaining <= 2 && bestIdx > 0) {
      stopsRemaining = remaining;
    }
  }

  const alert = evaluateApproachThreshold({
    distanceMeters,
    stopsRemaining,
    routeCode: marker.routeCode,
    destinationName,
    unit: routineConfig.distanceUnit,
    boardingLeadTimeMultiplier: routineConfig.boardingLeadTimeMultiplier,
    behindCount,
  });

  if (alert.stage === lastAlertStage) {
    return null;
  }
  return alert;
}

/**
 * <50ms deterministic schedule interpolation fallback when SSE drops or times out (>5s).
 */
export function interpolateScheduleFallbackAlert(params: {
  pack: CityPack;
  plan: PlannedTrip;
  routineConfig: AccessibilityRoutineConfig;
}): { alert: RoutineThresholdAlert; elapsedMs: number } {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const route = params.plan.route ?? params.pack.routes[0];
  const stopId = route
    ? (getRoutePatterns(route)[0]?.stopIds[0] ?? route.stopIds[0])
    : (params.plan.stops[0]?.id ?? '');
  const eta = route
    ? buildEtaEstimate({ route, stopId, isDemo: Boolean(params.pack.city.demo) })
    : { minutesAway: 5 };
  const estimatedMeters = Math.max(200, eta.minutesAway * 350);
  const destName =
    params.plan.stops[params.plan.stops.length - 1]?.name.split('(')[0].trim() ??
    'your destination';
  const alert = evaluateApproachThreshold({
    distanceMeters: estimatedMeters,
    routeCode: route?.code ?? 'Transit',
    destinationName: destName,
    unit: params.routineConfig.distanceUnit,
    boardingLeadTimeMultiplier: params.routineConfig.boardingLeadTimeMultiplier,
  });
  const elapsedMs =
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  return { alert, elapsedMs };
}

/**
 * Formats proactive_reroute and missed_bus_recovery SSE events for critical
 * multimodal preemption across blind_voice_first, visual_haptic, and cognitive_step_by_step.
 */
export function buildProactiveAlertFeedback(params: {
  kind: 'proactive_reroute' | 'missed_bus_recovery';
  message: string;
  cognitiveSteps?: CognitiveActionCard[];
  routineConfig: AccessibilityRoutineConfig;
}): {
  priority: 'critical';
  hapticPattern: 'hazard_alert';
  suppressTts: boolean;
  cognitiveSteps?: CognitiveActionCard[];
  message: string;
} {
  const { message, cognitiveSteps, routineConfig } = params;
  return {
    priority: 'critical',
    hapticPattern: 'hazard_alert',
    suppressTts: routineConfig.modeId === 'deaf_visual_haptic',
    cognitiveSteps:
      routineConfig.modeId === 'cognitive_step_by_step' && cognitiveSteps && cognitiveSteps.length > 0
        ? cognitiveSteps
        : undefined,
    message,
  };
}
