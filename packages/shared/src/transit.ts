import type {
  AccessibilityProfile,
  CityPack,
  DataSource,
  EtaEstimate,
  TransitMode,
  TransitRoute,
  TransitStop,
} from './schemas.js';

export type VoiceIntentType =
  | 'FIND_ROUTE'
  | 'NEXT_BUS_ETA'
  | 'ACCESSIBILITY_CHECK'
  | 'ONBOARD_ALERTS'
  | 'REPORT_BARRIER'
  | 'SOS_SHARE'
  | 'UNKNOWN';

export interface ParsedVoiceIntent {
  intent: VoiceIntentType;
  originQuery?: string;
  destinationQuery?: string;
  requireStepFree: boolean;
  rawText: string;
}

function hasAny(text: string, terms: string[]): boolean {
  return terms.some((t) => text.includes(t));
}

/**
 * Lightweight deterministic intent parser usable offline on-device
 * across 50+ languages, and as a fast pre-filter before optional cloud NLU.
 */
export function parseTransitIntent(input: string): ParsedVoiceIntent {
  const normalized = input.trim().toLowerCase();
  const requireStepFree = hasAny(normalized, [
    'wheelchair',
    'step-free',
    'step free',
    'ramp',
    'low floor',
    'low-floor',
    'ዊልቼር',
    'ደረጃ የሌለው',
    'ደረጃ ዘይብሉ',
    'wiilcheer',
    'riqicha',
    'kortoo hin qabne',
    'kursiga curyaanka',
    'jaranjaro la',
    'kiti cha magurudumu',
    'كراسي متحركة',
    'كراس',
    'fauteuil',
    'silla de ruedas',
    'cadeira de rodas',
    '轮椅',
    '无障碍',
    'व्हीलचेयर',
    '車椅子',
    '휠체어',
    'rollstuhl',
  ]);

  if (
    hasAny(normalized, [
      'sos',
      'emergency',
      'share my trip',
      'share trip',
      'caregiver',
      'አደጋ',
      'ጉዞዬን አጋራ',
      'ሓደጋ',
      'ጉዕዞይ ኣካፍል',
      'balaa',
      'imala koo qoodi',
      'degdeg',
      'la wadaag safarka',
      'urgencia',
      'urgence',
      'طوارئ',
    ])
  ) {
    return { intent: 'SOS_SHARE', requireStepFree, rawText: input };
  }

  if (
    hasAny(normalized, [
      'report',
      'blocked',
      'broken ramp',
      'hazard',
      'ሪፖርት',
      'የተዘጋ',
      'የተበላሸ',
      'ሓብር',
      'ዝተዓጽወ',
      'gabaasi',
      'cufame',
      'warbixi',
      'xiran',
      'ripoti',
      'أبلغ',
      'signaler',
      'reportar',
      'relatar',
      '报告',
      'रिपोर्ट',
      '報告',
      '신고',
      'melden',
    ])
  ) {
    return { intent: 'REPORT_BARRIER', requireStepFree, rawText: input };
  }

  if (
    hasAny(normalized, [
      'alert me',
      'next stop',
      'wake me',
      'onboard',
      'አሳውቀኝ',
      'ማቆሚያ',
      'ኣፍልጠኒ',
      'ማቆም',
      'beeksisi',
      'akeekkachiisi',
      'ogeysii',
      'digniin',
      'niarifu',
      'نبّهني',
      'alertez',
      'avísame',
      'avise-me',
      '提醒',
      'अलर्ट',
      '通知',
      '알려',
      'warne',
    ])
  ) {
    return { intent: 'ONBOARD_ALERTS', requireStepFree, rawText: input };
  }

  if (
    hasAny(normalized, [
      'when is',
      'eta',
      'arriving',
      'how long',
      'next bus',
      'መቼ',
      'ይደርሳል',
      'መዓስ',
      'ይበጽሕ',
      'yoom',
      'goorma',
      'baska xiga',
      'lini',
      'متى',
      'quand',
      'cuándo',
      'quando',
      '什么时候',
      'कब',
      'いつ',
      '언제',
      'wann',
      'когда',
    ])
  ) {
    return { intent: 'NEXT_BUS_ETA', requireStepFree, rawText: input };
  }

  // Match "from X to Y"
  const fromToMatch = normalized.match(/from\s+([a-z0-9\s-]+?)\s+to\s+([a-z0-9\s-]+)/i);
  if (
    fromToMatch ||
    hasAny(normalized, [
      'which bus',
      'route to',
      'bus to',
      'መስመር',
      'ወደ',
      'ናብ',
      'sarara',
      'gara ',
      'ilaa ',
      'bas kee',
      'aadaya',
      'ruta',
      'itinéraire',
    ])
  ) {
    const toMatch = !fromToMatch ? normalized.match(/to\s+([a-z0-9\s-]+)/i) : null;
    return {
      intent: 'FIND_ROUTE',
      originQuery: fromToMatch?.[1]?.trim(),
      destinationQuery: fromToMatch?.[2]?.trim() ?? toMatch?.[1]?.trim(),
      requireStepFree,
      rawText: input,
    };
  }

  if (
    requireStepFree ||
    hasAny(normalized, ['accessible', 'ተደራሽ', 'accesible', 'acessível', 'مجهز'])
  ) {
    return { intent: 'ACCESSIBILITY_CHECK', requireStepFree: true, rawText: input };
  }

  return { intent: 'UNKNOWN', requireStepFree, rawText: input };
}

/**
 * Filter routes based on the user's active accessibility profiles.
 */
export function filterRoutesForProfiles(
  routes: TransitRoute[],
  stopsById: Map<string, TransitStop>,
  profiles: AccessibilityProfile[],
): TransitRoute[] {
  const needsStepFree = profiles.includes('step_free');
  if (!needsStepFree) return routes;

  return routes.filter((route) => {
    const vehicleOk =
      route.vehicleAccessibility.floorType === 'low_floor_kneeling' ||
      route.vehicleAccessibility.rampOrLift;

    const accessibleStopsCount = route.stopIds.filter((id) => {
      const stop = stopsById.get(id);
      return (
        stop &&
        stop.accessibility.wheelchairBoarding !== 'none' &&
        stop.accessibility.wheelchairBoarding !== 'unaudited'
      );
    }).length;

    return vehicleOk && accessibleStopsCount >= 2;
  });
}

/**
 * Plain-language label for ETA data provenance, suitable for visual badges,
 * screen readers, and voice assistant responses.
 */
export function formatEtaSourceLabel(source: DataSource): string {
  switch (source) {
    case 'live_agency':
      return 'Live';
    case 'crowd_beacon':
      return 'Crowd beacon estimate';
    case 'scheduled_estimate':
      return 'Scheduled estimate';
    case 'simulated':
      return 'Simulated demo data';
  }
}

/**
 * 3-tier hybrid ETA estimator: prefers live agency telemetry (only when not demo),
 * falls back to crowd beacons, and finally scheduled headway or simulated estimates.
 */
export function buildEtaEstimate(params: {
  route: TransitRoute;
  stopId: string;
  liveMinutes?: number;
  crowdMinutes?: number;
  isDemo?: boolean;
  nowIso?: string;
}): EtaEstimate {
  const { route, stopId, liveMinutes, crowdMinutes, isDemo = false, nowIso } = params;
  let minutesAway: number;
  let dataSource: DataSource;
  let dataQuality: string;

  if (typeof liveMinutes === 'number' && !isDemo) {
    minutesAway = Math.max(0, Math.round(liveMinutes));
    dataSource = 'live_agency';
    dataQuality = 'Real-time agency telemetry feed.';
  } else if (typeof crowdMinutes === 'number') {
    minutesAway = Math.max(0, Math.round(crowdMinutes));
    dataSource = 'crowd_beacon';
    dataQuality = 'Recent rider or conductor crowd beacon (valid 15 min).';
  } else if (isDemo) {
    minutesAway = Math.max(1, Math.round(route.headwayMinutes / 2));
    dataSource = 'simulated';
    dataQuality = 'Simulated demo headway data; no live agency GPS feed.';
  } else {
    minutesAway = Math.max(1, Math.round(route.headwayMinutes / 2));
    dataSource = 'scheduled_estimate';
    dataQuality = 'Estimated from static headway schedule; no live GPS feed.';
  }

  return {
    routeId: route.id,
    stopId,
    minutesAway,
    confidence: dataSource,
    dataSource,
    dataQuality,
    vehicleAccessibility: route.vehicleAccessibility,
    updatedAtIso: nowIso ?? new Date().toISOString(),
  };
}

/**
 * Great-circle distance in meters for on-board stop-approach geofencing.
 */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface PlannedTrip {
  kind: 'transit_route' | 'multimodal_fallback';
  route?: TransitRoute;
  stops: TransitStop[];
  fallbackModes: TransitMode[];
  guidanceSteps: string[];
}

/**
 * Plans a door-to-door accessible trip between origin/destination queries.
 * If no step-free transit route serves the corridor, recommends city-enabled
 * accessible paratransit or ride-hailing fallback modes.
 */
export function planAccessibleTrip(params: {
  pack: CityPack;
  profiles: AccessibilityProfile[];
  originQuery?: string;
  destinationQuery?: string;
}): PlannedTrip {
  const { pack, profiles, originQuery, destinationQuery } = params;
  const stopsById = new Map(pack.stops.map((s) => [s.id, s]));
  const matchesStopQuery = (stop: TransitStop, q?: string) => {
    if (!q) return true;
    const stopName = stop.name.toLowerCase();
    return q
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .every((word) => stopName.includes(word));
  };

  const corridorRoutes = pack.routes.filter((route) => {
    const routeStops = route.stopIds
      .map((id) => stopsById.get(id))
      .filter((s): s is TransitStop => Boolean(s));
    const hasOrigin = routeStops.some((s) => matchesStopQuery(s, originQuery));
    const hasDest = routeStops.some((s) => matchesStopQuery(s, destinationQuery));
    return hasOrigin && hasDest;
  });

  const accessibleRoutes = filterRoutesForProfiles(
    corridorRoutes,
    stopsById,
    profiles,
  );

  if (accessibleRoutes.length > 0) {
    const best = accessibleRoutes[0];
    const orderedStops = best.stopIds
      .map((id) => stopsById.get(id))
      .filter((s): s is TransitStop => Boolean(s));
    const originStop = orderedStops[0];
    const destStop = orderedStops[orderedStops.length - 1];

    const guidanceSteps = [
      `Board ${best.code} (${best.name}) at ${originStop.name}. ${originStop.accessibility.landmarkAudioCue}`,
      best.vehicleAccessibility.rampOrLift
        ? 'Low-floor/ramp boarding available.'
        : 'Standard boarding; ask driver/assistant if needed.',
      `Ride ${orderedStops.length - 1} stop(s) and exit at ${destStop.name}. ${destStop.accessibility.landmarkAudioCue}`,
    ];

    return {
      kind: 'transit_route',
      route: best,
      stops: orderedStops,
      fallbackModes: [],
      guidanceSteps,
    };
  }

  const fallbackModes = pack.city.enabledModes.filter((m) =>
    m === 'wav_ride' || m === 'assist_ride' || m === 'e_bajaj',
  );

  return {
    kind: 'multimodal_fallback',
    stops: [],
    fallbackModes,
    guidanceSteps: [
      'No step-free public bus route matches this corridor.',
      fallbackModes.length > 0
        ? `Recommended accessible fallback: ${fallbackModes.join(', ')}.`
        : 'Contact local transit support for accessible dispatch.',
    ],
  };
}
