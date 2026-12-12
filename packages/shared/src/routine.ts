import type {
  AccessibilityProfile,
  AgentActionResponse,
  CityConfig,
  CityPack,
  EtaEstimate,
  JourneyPreference,
  LiveBusMarker,
} from './schemas.js';
import {
  buildEtaEstimate,
  getRoutePatterns,
  planAccessibleTrip,
  type PlannedTrip,
} from './transit.js';
import { detectUssdEncoding, paginateUssdPayload } from './ussd.js';

export type DistanceUnit = 'km' | 'miles';

export type DisabilityRoutineId =
  | 'blind_voice_first'
  | 'deaf_visual_haptic'
  | 'wheelchair_barrier_free'
  | 'cognitive_step_by_step'
  | 'elderly_simplified';

export interface AccessibilityRoutineConfig {
  modeId: DisabilityRoutineId;
  primaryProfile: AccessibilityProfile;
  inputMethod:
    | 'hands_free_voice'
    | 'visual_tap'
    | 'motor_large_target'
    | 'progressive_single_card'
    | 'oversized_icon_ussd';
  routingPreference: JourneyPreference;
  alertChannel:
    | 'voice_and_haptic'
    | 'visual_caption_and_haptic'
    | 'extended_boarding_alert'
    | 'calm_plain_audio'
    | 'high_contrast_tts';
  suppressMapClutter: boolean;
  minTouchTargetDp: number;
  boardingLeadTimeMultiplier: number;
  reducedMotion: boolean;
  highContrast: boolean;
  distanceUnit: DistanceUnit;
}

const MILES_COUNTRIES = new Set(['US', 'GB', 'UK', 'LR', 'MM']);

export function resolveCityDistanceUnit(city?: Partial<CityConfig>): DistanceUnit {
  if (city?.distanceUnit === 'miles' || city?.distanceUnit === 'km') {
    return city.distanceUnit;
  }
  const cc = (city?.countryCode ?? '').toUpperCase();
  return MILES_COUNTRIES.has(cc) ? 'miles' : 'km';
}

export function formatDistanceForUnit(
  meters: number,
  unit: DistanceUnit = 'km',
): string {
  const safeMeters = Math.max(0, Math.round(meters));
  if (unit === 'miles') {
    const miles = safeMeters / 1609.344;
    if (miles < 0.1) {
      const feet = Math.round(safeMeters * 3.28084);
      return `${feet} ft`;
    }
    return `${miles.toFixed(1)} miles`;
  }
  if (safeMeters >= 1000) {
    return `${(safeMeters / 1000).toFixed(1)} km`;
  }
  return `${safeMeters} m`;
}

/**
 * Resolves the active AccessibilityProfile[] + CityConfig into a unified
 * AccessibilityRoutineConfig controlling input, routing, layout, and alert channels.
 */
export function getAccessibilityRoutineConfig(
  profiles: AccessibilityProfile[],
  city?: Partial<CityConfig>,
): AccessibilityRoutineConfig {
  const config = getBaseRoutineConfig(profiles, city);
  // Step-free is a hard safety requirement, not an interaction style: when a rider combines it
  // with another profile (e.g. blind + wheelchair), keep that profile's input/alert style but
  // never lose step-free routing, boarding lead time or large touch targets.
  if (profiles.includes('step_free') && config.primaryProfile !== 'step_free') {
    return {
      ...config,
      routingPreference: 'accessibility',
      boardingLeadTimeMultiplier: Math.max(config.boardingLeadTimeMultiplier, 1.5),
      minTouchTargetDp: Math.max(config.minTouchTargetDp, 56),
    };
  }
  return config;
}

/**
 * The profile that decides how the app talks to the rider. Step-free never takes this role
 * when it is combined with another profile; it is applied as an overlay instead.
 */
export function resolvePrimaryProfile(profiles: AccessibilityProfile[]): AccessibilityProfile {
  return profiles.find((p) => p !== 'step_free') ?? profiles[0] ?? 'voice_first';
}

/**
 * The single profile to hand to tools that take one profile (routing, fleet filtering).
 * Step-free wins whenever it is active so a wheelchair rider is never shown an unusable bus.
 */
export function resolveToolProfile(profiles: AccessibilityProfile[]): AccessibilityProfile {
  return profiles.includes('step_free') ? 'step_free' : resolvePrimaryProfile(profiles);
}

function getBaseRoutineConfig(
  profiles: AccessibilityProfile[],
  city?: Partial<CityConfig>,
): AccessibilityRoutineConfig {
  const distanceUnit = resolveCityDistanceUnit(city);
  const primary = resolvePrimaryProfile(profiles);

  if (primary === 'visual_haptic') {
    return {
      modeId: 'deaf_visual_haptic',
      primaryProfile: 'visual_haptic',
      inputMethod: 'visual_tap',
      routingPreference: profiles.includes('step_free') ? 'accessibility' : 'balanced',
      alertChannel: 'visual_caption_and_haptic',
      suppressMapClutter: false,
      minTouchTargetDp: 48,
      boardingLeadTimeMultiplier: 1.0,
      reducedMotion: false,
      highContrast: true,
      distanceUnit,
    };
  }

  if (primary === 'step_free') {
    return {
      modeId: 'wheelchair_barrier_free',
      primaryProfile: 'step_free',
      inputMethod: 'motor_large_target',
      routingPreference: 'accessibility',
      alertChannel: 'extended_boarding_alert',
      suppressMapClutter: false,
      minTouchTargetDp: 56,
      boardingLeadTimeMultiplier: 1.5,
      reducedMotion: false,
      highContrast: false,
      distanceUnit,
    };
  }

  if (primary === 'cognitive') {
    return {
      modeId: 'cognitive_step_by_step',
      primaryProfile: 'cognitive',
      inputMethod: 'progressive_single_card',
      routingPreference: 'min_transfers',
      alertChannel: 'calm_plain_audio',
      suppressMapClutter: true,
      minTouchTargetDp: 56,
      boardingLeadTimeMultiplier: 1.25,
      reducedMotion: true,
      highContrast: true,
      distanceUnit,
    };
  }

  if (primary === 'simplified') {
    return {
      modeId: 'elderly_simplified',
      primaryProfile: 'simplified',
      inputMethod: 'oversized_icon_ussd',
      routingPreference: 'min_transfers',
      alertChannel: 'high_contrast_tts',
      suppressMapClutter: true,
      minTouchTargetDp: 56,
      boardingLeadTimeMultiplier: 1.25,
      reducedMotion: true,
      highContrast: true,
      distanceUnit,
    };
  }

  return {
    modeId: 'blind_voice_first',
    primaryProfile: 'voice_first',
    inputMethod: 'hands_free_voice',
    routingPreference: profiles.includes('step_free') ? 'accessibility' : 'balanced',
    alertChannel: 'voice_and_haptic',
    suppressMapClutter: false,
    minTouchTargetDp: 56,
    boardingLeadTimeMultiplier: 1.0,
    reducedMotion: false,
    highContrast: true,
    distanceUnit,
  };
}

export interface CognitiveActionCard {
  stepNumber: number;
  title: string;
  instruction: string;
}

export interface FleetAssessmentResult {
  routine: AccessibilityRoutineConfig;
  plan: PlannedTrip;
  matchingRouteCodes: string[];
  approachingBuses: LiveBusMarker[];
  approachingCount: number;
  lowFloorVerifiedCount: number;
  nearestBus: LiveBusMarker | null;
  nearestDistanceText: string | null;
  nearestEtaMinutes: number | null;
  spokenSummary: string;
  cognitiveSteps: CognitiveActionCard[];
  ussdPages: string[];
}

/**
 * Assesses the accessible route and live approaching fleet for any disability routine,
 * honoring tenant distance units (km/miles), low-floor filtering, plain-language cards,
 * and 3GPP USSD pagination.
 */
export function assessRouteAndFleet(params: {
  pack: CityPack;
  profiles: AccessibilityProfile[];
  originQuery: string;
  destinationQuery: string;
  liveDrivers?: LiveBusMarker[];
  etas?: EtaEstimate[];
}): FleetAssessmentResult {
  const { pack, profiles, originQuery, destinationQuery, liveDrivers = [], etas = [] } = params;
  const routine = getAccessibilityRoutineConfig(profiles, pack.city);
  const plan = planAccessibleTrip({
    pack,
    profiles,
    originQuery,
    destinationQuery,
    preference: routine.routingPreference,
  });

  const matchingRouteIds = new Set<string>();
  const matchingCodes: string[] = [];
  for (const leg of plan.legs ?? []) {
    if (leg.route) {
      matchingRouteIds.add(leg.route.id);
      if (!matchingCodes.includes(leg.route.code)) {
        matchingCodes.push(leg.route.code);
      }
    }
  }
  if (plan.route && !matchingRouteIds.has(plan.route.id)) {
    matchingRouteIds.add(plan.route.id);
    if (!matchingCodes.includes(plan.route.code)) {
      matchingCodes.push(plan.route.code);
    }
  }

  const routesById = new Map(pack.routes.map((r) => [r.id, r]));
  const approaching = liveDrivers
    .filter((d) => {
      if (d.cityId !== pack.city.id) return false;
      if (!d.headingTowardRider) return false;
      if (matchingRouteIds.size > 0 && !matchingRouteIds.has(d.routeId)) return false;
      return true;
    })
    .sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0));

  const lowFloorVerifiedCount = approaching.filter((bus) => {
    const route = routesById.get(bus.routeId);
    return (
      route?.vehicleAccessibility.floorType === 'low_floor_kneeling' ||
      route?.vehicleAccessibility.rampOrLift === true
    );
  }).length;

  const nearestBus = approaching[0] ?? null;
  const nearestDistanceText =
    nearestBus && typeof nearestBus.distanceMeters === 'number'
      ? formatDistanceForUnit(nearestBus.distanceMeters, routine.distanceUnit)
      : null;

  let nearestEtaMinutes: number | null = nearestBus?.etaMinutes ?? null;
  if (nearestEtaMinutes === null && plan.route) {
    const scheduled =
      etas.find((e) => e.routeId === plan.route!.id) ??
      buildEtaEstimate({
        route: plan.route,
        stopId: getRoutePatterns(plan.route)[0]?.stopIds[0] ?? plan.route.stopIds[0],
        isDemo: Boolean(pack.city.demo),
      });
    nearestEtaMinutes = scheduled.minutesAway;
  }

  const routeListText =
    matchingCodes.length > 0 ? matchingCodes.join(', ') : 'no direct transit route';
  const originLabel = plan.stops[0]?.name.split('(')[0].trim() || originQuery || 'your stop';
  const destLabel =
    plan.stops[plan.stops.length - 1]?.name.split('(')[0].trim() ||
    destinationQuery ||
    'your destination';

  let spokenSummary: string;
  if (matchingCodes.length === 0) {
    spokenSummary = `No accessible transit route matched ${originLabel} to ${destLabel}. Fallback options: ${plan.fallbackModes.map((m) => m.replace(/_/g, ' ')).join(', ')}.`;
  } else if (nearestBus && nearestDistanceText && nearestEtaMinutes !== null) {
    const behind = approaching.length - 1;
    const behindText =
      behind > 0 ? ` ${behind} more bus${behind === 1 ? '' : 'es'} behind it.` : '';
    const lowFloorNote =
      routine.modeId === 'wheelchair_barrier_free'
        ? ` ${lowFloorVerifiedCount} low-floor or ramp-equipped.`
        : '';
    spokenSummary = `Route ${routeListText} goes to ${destLabel}. ${approaching.length} active bus${approaching.length === 1 ? '' : 'es'} heading your way. Nearest is Bus ${nearestBus.routeCode}, ${nearestDistanceText} away, arriving in ${nearestEtaMinutes} minute${nearestEtaMinutes === 1 ? '' : 's'}.${behindText}${lowFloorNote}`;
  } else {
    spokenSummary = `Take Route ${routeListText} from ${originLabel} to ${destLabel}. Next scheduled bus in about ${nearestEtaMinutes ?? 6} minutes.`;
  }

  const cognitiveSteps: CognitiveActionCard[] = [
    {
      stepNumber: 1,
      title: 'Go to your stop',
      instruction: `Walk to ${originLabel}.`,
    },
    {
      stepNumber: 2,
      title: `Wait for Bus ${matchingCodes[0] ?? 'Transit'}`,
      instruction:
        nearestDistanceText && nearestEtaMinutes !== null
          ? `Bus ${matchingCodes[0] ?? ''} is ${nearestDistanceText} away (${nearestEtaMinutes} min).`
          : `Wait for Route ${routeListText} (~${nearestEtaMinutes ?? 6} min).`,
    },
    {
      stepNumber: 3,
      title: 'Get off at destination',
      instruction: `Exit when the app alerts you for ${destLabel}.`,
    },
  ];

  const rawUssd =
    nearestBus && nearestDistanceText
      ? `END ${routeListText} -> ${destLabel}: ${approaching.length} heading your way. Nearest ${nearestBus.routeCode}: ${nearestDistanceText}, ${nearestEtaMinutes ?? 1}m.`
      : `END ${routeListText} -> ${destLabel}: Next in ~${nearestEtaMinutes ?? 6}m.`;
  const { pages: ussdPages } = paginateUssdPayload(rawUssd);

  return {
    routine,
    plan,
    matchingRouteCodes: matchingCodes,
    approachingBuses: approaching,
    approachingCount: approaching.length,
    lowFloorVerifiedCount,
    nearestBus,
    nearestDistanceText,
    nearestEtaMinutes,
    spokenSummary,
    cognitiveSteps,
    ussdPages,
  };
}

export type RoutineAlertStage =
  | 'approaching'
  | 'arrival_boarding'
  | 'two_stops_remaining'
  | 'next_stop_alight'
  | 'en_route';

export interface RoutineThresholdAlert {
  stage: RoutineAlertStage;
  message: string;
  hapticPattern: 'bus_approaching' | 'bus_arrived' | 'prepare_to_alight' | 'hazard_alert';
  priority: 'normal' | 'high' | 'critical';
}

/**
 * Evaluates proactive approach, boarding, and alighting thresholds.
 * Wheelchair routine scales boarding lead time by 1.5x for ramp deployment.
 */
export function evaluateApproachThreshold(params: {
  distanceMeters: number;
  stopsRemaining?: number;
  routeCode: string;
  destinationName: string;
  unit?: DistanceUnit;
  boardingLeadTimeMultiplier?: number;
  behindCount?: number;
}): RoutineThresholdAlert {
  const {
    distanceMeters,
    stopsRemaining,
    routeCode,
    destinationName,
    unit = 'km',
    boardingLeadTimeMultiplier = 1.0,
    behindCount = 0,
  } = params;

  if (stopsRemaining !== undefined && (stopsRemaining === 1 || distanceMeters <= 180)) {
    return {
      stage: 'next_stop_alight',
      message: `Next stop is ${destinationName} — prepare to exit.`,
      hapticPattern: 'prepare_to_alight',
      priority: 'critical',
    };
  }

  if (stopsRemaining === 2) {
    return {
      stage: 'two_stops_remaining',
      message: `2 stops remaining until ${destinationName}.`,
      hapticPattern: 'bus_approaching',
      priority: 'high',
    };
  }

  const arrivalGeofence = Math.round(80 * boardingLeadTimeMultiplier);
  if (distanceMeters <= arrivalGeofence) {
    return {
      stage: 'arrival_boarding',
      message: `Bus ${routeCode} has arrived at your stop for boarding.`,
      hapticPattern: 'bus_arrived',
      priority: 'critical',
    };
  }

  const distText = formatDistanceForUnit(distanceMeters, unit);
  const etaMins = Math.max(1, Math.round(distanceMeters / 350));
  const behindText =
    behindCount > 0 ? ` ${behindCount} more bus${behindCount === 1 ? '' : 'es'} behind it.` : '';

  return {
    stage: 'approaching',
    message: `Bus ${routeCode} is ${distText} away, arriving in ${etaMins} minute${etaMins === 1 ? '' : 's'}.${behindText}`,
    hapticPattern: 'bus_approaching',
    priority: 'high',
  };
}

export type VoiceInterruptAction =
  | { type: 'repeat' }
  | { type: 'distance_check' }
  | { type: 'cancel_trip' }
  | { type: 'where_am_i' };

/**
 * Zero-touch spoken interrupt parser (< 5ms) for blind/cognitive routines.
 */
export function parseVoiceInterrupt(utterance: string): VoiceInterruptAction | null {
  const q = utterance.toLowerCase().trim();
  if (!q) return null;
  if (/\b(repeat|say again|pardon)\b/.test(q)) {
    return { type: 'repeat' };
  }
  if (/\b(how far|where is the bus|bus distance|eta)\b/.test(q)) {
    return { type: 'distance_check' };
  }
  if (/\b(cancel|stop trip|end trip|abort)\b/.test(q)) {
    return { type: 'cancel_trip' };
  }
  // "help" alone means "where am I"; inside a longer request ("help me get on") it is not an interrupt.
  if (/\bwhere am i\b/.test(q) || (/\b(help|lost)\b/.test(q) && q.split(/\s+/).length <= 3)) {
    return { type: 'where_am_i' };
  }
  return null;
}

export const AGENT_PROFILE_MAX_CHARS: Record<AccessibilityProfile, number> = {
  voice_first: 220,
  visual_haptic: 0, // spokenSummary strictly suppressed for Deaf/HoH
  step_free: 260,
  cognitive: 240,
  simplified: 160, // capped to 80 when UCS-2
};

/**
 * Strips markdown formatting, links, and emojis/pictographs from spoken strings
 * so TTS engines and USSD screens never receive raw markup or symbols.
 */
export function stripMarkdownAndEmojis(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[`*_~#>]+/g, '')
    .replace(/^\s*[-+•]\s+/gm, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateCleanly(text: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  if (text.length <= maxChars) return text;
  const sliced = text.slice(0, maxChars - 1).trimEnd();
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxChars * 0.5 ? sliced.slice(0, lastSpace) : sliced).trimEnd()}…`;
}

/**
 * Deterministic post-generation guard applied before returning any AgentActionResponse
 * to Mobile/USSD clients: strips markdown/emojis and enforces per-profile limits.
 */
export function sanitizeAgentOutputForProfile(params: {
  response: AgentActionResponse;
  profile: AccessibilityProfile;
}): AgentActionResponse {
  const { response, profile } = params;
  const cleanedRaw = stripMarkdownAndEmojis(response.spokenSummary);

  let spokenSummary = '';
  if (profile === 'visual_haptic') {
    spokenSummary = '';
  } else if (profile === 'simplified') {
    const encoding = detectUssdEncoding(cleanedRaw);
    const maxBudget = encoding === 'UCS-2' ? 80 : AGENT_PROFILE_MAX_CHARS.simplified;
    spokenSummary = truncateCleanly(cleanedRaw, maxBudget);
  } else if (profile === 'cognitive') {
    // Max 4 short plain-language sentences
    const sentences = cleanedRaw
      .split(/(?<=[.!?])\s+/)
      .filter(Boolean)
      .slice(0, 4)
      .join(' ');
    spokenSummary = truncateCleanly(sentences, AGENT_PROFILE_MAX_CHARS.cognitive);
  } else {
    spokenSummary = truncateCleanly(cleanedRaw, AGENT_PROFILE_MAX_CHARS[profile]);
  }

  const cognitiveSteps =
    response.cognitiveSteps?.slice(0, 4).map((step, idx) => ({
      stepNumber: idx + 1,
      title: stripMarkdownAndEmojis(step.title),
      instruction: stripMarkdownAndEmojis(step.instruction),
    }));

  return {
    ...response,
    spokenSummary,
    visualCard: {
      ...response.visualCard,
      title: stripMarkdownAndEmojis(response.visualCard.title),
      subtitle: stripMarkdownAndEmojis(response.visualCard.subtitle),
    },
    cognitiveSteps,
    activeAlerts: response.activeAlerts.map((a) => stripMarkdownAndEmojis(a)).filter(Boolean),
  };
}
