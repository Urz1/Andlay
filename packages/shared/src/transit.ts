import type {
  AccessibilityProfile,
  CityPack,
  DataSource,
  EtaEstimate,
  FareSource,
  HazardReport,
  JourneyPreference,
  LastMileService,
  RoutePattern,
  TransferEdge,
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
 * City-specific stop aliases (e.g. non-Latin scripts) are supplied via `CityConfig.stopAliases`.
 */
/** The place after the last "to" ("I want to go to Megenagna" gives "megenagna"). */
function lastToPhrase(normalized: string): RegExpMatchArray | null {
  const text = normalized.replace(/[?.,!]+\s*$/, '');
  return text.match(/\bto\s+((?:(?!to\b)[a-z0-9-]+\s*)+)$/i);
}

export function parseTransitIntent(
  input: string,
  stopAliases?: Record<string, string>,
): ParsedVoiceIntent {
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
    /\b(tell|send|show|text|message|let)\b.*\b(sister|brother|mother|mum|mom|dad|father|family|friend|wife|husband|son|daughter)\b/.test(
      normalized,
    )
  ) {
    return { intent: 'SOS_SHARE', requireStepFree, rawText: input };
  }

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
      'notify me',
      'let me know',
      'get close',
      'start the trip',
      'start trip',
      'start live trip',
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

  // Match "from X to Y" across English, Amharic, Tigrinya, Afaan Oromo, and Somali
  const normalizeStopToken = (raw?: string): string | undefined => {
    if (!raw) return undefined;
    const trimmed = raw
      .trim()
      .replace(/[?.,!]+$/, '')
      .replace(/\s+(please|thanks|thank you|now|today|quickly|right now)$/i, '')
      .trim();
    return stopAliases?.[trimmed] ?? trimmed;
  };

  const fromToMatch =
    normalized.match(/from\s+([a-z0-9\s-]+?)\s+to\s+([a-z0-9\s-]+)/i) ??
    normalized.match(/ከ([^\s]+)\s+ወደ\s+([^\s?]+)/) ??
    normalized.match(/ካብ\s+([^\s]+)\s+ናብ\s+([^\s?]+)/) ??
    normalized.match(/([a-z0-9-]+)\s+irraa\s+gara\s+([a-z0-9-]+)/i) ??
    normalized.match(/([a-z0-9-]+)\s+ilaa\s+([a-z0-9-]+)/i);
  if (
    fromToMatch ||
    hasAny(normalized, [
      'which bus',
      'route to',
      'bus to',
      'take me to',
      'go to',
      'get to',
      'going to',
      'directions to',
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
    const toMatch = !fromToMatch ? lastToPhrase(normalized) : null;
    return {
      intent: 'FIND_ROUTE',
      originQuery: normalizeStopToken(fromToMatch?.[1]),
      destinationQuery: normalizeStopToken(fromToMatch?.[2] ?? toMatch?.[1]),
      requireStepFree,
      rawText: input,
    };
  }

  if (
    requireStepFree ||
    hasAny(normalized, ['accessible', 'ተደራሽ', 'accesible', 'acessível', 'مجهز'])
  ) {
    const dest = lastToPhrase(normalized);
    return {
      intent: 'ACCESSIBILITY_CHECK',
      destinationQuery: normalizeStopToken(dest?.[1]),
      requireStepFree: true,
      rawText: input,
    };
  }

  return { intent: 'UNKNOWN', requireStepFree, rawText: input };
}

/**
 * Returns a route's directional patterns, synthesizing a single direction-0
 * pattern from `route.stopIds` when `route.patterns` is not populated.
 */
export function getRoutePatterns(route: TransitRoute): RoutePattern[] {
  if (route.patterns && route.patterns.length > 0) {
    return route.patterns;
  }
  return [
    {
      id: `${route.id}:dir0`,
      directionId: '0',
      stopIds: route.stopIds,
    },
  ];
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

    if (!vehicleOk) return false;

    return getRoutePatterns(route).some((pattern) => {
      const accessibleStopsCount = pattern.stopIds.filter((id) => {
        const stop = stopsById.get(id);
        return (
          stop &&
          stop.accessibility.wheelchairBoarding !== 'none' &&
          stop.accessibility.wheelchairBoarding !== 'unaudited'
        );
      }).length;
      return accessibleStopsCount >= 2;
    });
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

/**
 * Computes compass bearing in degrees [0, 360) from (lat1, lon1) to (lat2, lon2).
 */
export function computeBearingDeg(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Returns true if a vehicle at (busLat, busLon) moving with headingDeg is
 * oriented toward (targetLat, targetLon) within +/- 75 degrees.
 */
export function isHeadingTowardTarget(
  busLat: number,
  busLon: number,
  headingDeg: number,
  targetLat: number,
  targetLon: number,
): boolean {
  const bearingToTarget = computeBearingDeg(busLat, busLon, targetLat, targetLon);
  const diff = Math.abs(((headingDeg - bearingToTarget + 540) % 360) - 180);
  return diff <= 75;
}

export interface NearbyStopResult {
  stop: TransitStop;
  distanceMeters: number;
  servingRouteIds: string[];
}

interface PatternEntry {
  route: TransitRoute;
  pattern: RoutePattern;
  stopIndex: Map<string, number>;
}

interface NetworkIndex {
  stopsById: Map<string, TransitStop>;
  allPatterns: PatternEntry[];
  patternsByStop: Map<string, PatternEntry[]>;
  routesByStop: Map<string, Set<string>>;
  explicitTransfersFrom: Map<string, TransferEdge[]>;
  spatialGrid: Map<string, TransitStop[]>;
  getTransferTargets: (
    fromStopId: string,
    maxWalkMeters: number,
  ) => { toStopId: string; edge?: TransferEdge }[];
}

const GRID_CELL_DEG = 0.002;
const networkIndexCache = new WeakMap<CityPack, NetworkIndex>();

function gridKey(lat: number, lon: number): string {
  return `${Math.floor(lat / GRID_CELL_DEG)},${Math.floor(lon / GRID_CELL_DEG)}`;
}

/**
 * Builds (and WeakMap-caches) O(N) stop, pattern, and spatial-grid indexes
 * for a CityPack so repeated nearby/routing queries avoid rebuilding graphs
 * and walking transfers can be computed dynamically without bloating JSON.
 */
export function getNetworkIndex(pack: CityPack): NetworkIndex {
  const cached = networkIndexCache.get(pack);
  if (cached) return cached;

  const stopsById = new Map<string, TransitStop>();
  const spatialGrid = new Map<string, TransitStop[]>();
  for (const s of pack.stops) {
    stopsById.set(s.id, s);
    if (s.lat !== null && s.lon !== null) {
      const k = gridKey(s.lat, s.lon);
      const bucket = spatialGrid.get(k);
      if (bucket) bucket.push(s);
      else spatialGrid.set(k, [s]);
    }
  }

  const allPatterns: PatternEntry[] = [];
  const patternsByStop = new Map<string, PatternEntry[]>();
  const routesByStop = new Map<string, Set<string>>();

  for (const route of pack.routes) {
    for (const pattern of getRoutePatterns(route)) {
      const stopIndex = new Map<string, number>();
      pattern.stopIds.forEach((sid, idx) => {
        if (!stopIndex.has(sid)) stopIndex.set(sid, idx);
      });
      const entry: PatternEntry = { route, pattern, stopIndex };
      allPatterns.push(entry);
      for (const sid of stopIndex.keys()) {
        const list = patternsByStop.get(sid);
        if (list) list.push(entry);
        else patternsByStop.set(sid, [entry]);

        let rset = routesByStop.get(sid);
        if (!rset) {
          rset = new Set();
          routesByStop.set(sid, rset);
        }
        rset.add(route.id);
      }
    }
  }

  const explicitTransfersFrom = new Map<string, TransferEdge[]>();
  for (const edge of pack.transfers ?? []) {
    const list = explicitTransfersFrom.get(edge.fromStopId);
    if (list) list.push(edge);
    else explicitTransfersFrom.set(edge.fromStopId, [edge]);
  }

  const walkingCache = new Map<string, TransferEdge[]>();

  const getTransferTargets = (
    fromStopId: string,
    maxWalkMeters: number,
  ): { toStopId: string; edge?: TransferEdge }[] => {
    const targets: { toStopId: string; edge?: TransferEdge }[] = [
      { toStopId: fromStopId },
    ];
    const seenTargets = new Set<string>([fromStopId]);

    for (const edge of explicitTransfersFrom.get(fromStopId) ?? []) {
      if (edge.distanceMeters <= maxWalkMeters && !seenTargets.has(edge.toStopId)) {
        seenTargets.add(edge.toStopId);
        targets.push({ toStopId: edge.toStopId, edge });
      }
    }

    const cityTransferCap = pack.city.maxTransferWalkMeters ?? 200;
    const walkCap = Math.min(maxWalkMeters, cityTransferCap);
    const cacheKey = `${fromStopId}:${walkCap}`;
    let dynamicEdges = walkingCache.get(cacheKey);
    if (!dynamicEdges) {
      dynamicEdges = [];
      const fromStop = stopsById.get(fromStopId);
      if (fromStop && fromStop.lat !== null && fromStop.lon !== null) {
        const cellSpan = Math.max(1, Math.ceil(walkCap / 111000 / GRID_CELL_DEG));
        const gx = Math.floor(fromStop.lat / GRID_CELL_DEG);
        const gy = Math.floor(fromStop.lon / GRID_CELL_DEG);
        for (let dx = -cellSpan; dx <= cellSpan; dx++) {
          for (let dy = -cellSpan; dy <= cellSpan; dy++) {
            const bucket = spatialGrid.get(`${gx + dx},${gy + dy}`);
            if (!bucket) continue;
            for (const cand of bucket) {
              if (cand.id === fromStopId || cand.lat === null || cand.lon === null) continue;
              if (!patternsByStop.has(cand.id)) continue;
              const dist = haversineMeters(fromStop.lat, fromStop.lon, cand.lat, cand.lon);
              if (dist > 0 && dist <= walkCap) {
                const rounded = Math.round(dist);
                dynamicEdges.push({
                  id: `dyn-${fromStopId}-${cand.id}`,
                  fromStopId,
                  toStopId: cand.id,
                  type: 'walking_candidate',
                  distanceMeters: rounded,
                  estimatedWalkMinutes: Math.max(1, Math.round(rounded / 60)),
                  accessible: 'unaudited',
                });
              }
            }
          }
        }
      }
      walkingCache.set(cacheKey, dynamicEdges);
    }

    for (const edge of dynamicEdges) {
      if (!seenTargets.has(edge.toStopId)) {
        seenTargets.add(edge.toStopId);
        targets.push({ toStopId: edge.toStopId, edge });
      }
    }

    return targets;
  };

  const index: NetworkIndex = {
    stopsById,
    allPatterns,
    patternsByStop,
    routesByStop,
    explicitTransfersFrom,
    spatialGrid,
    getTransferTargets,
  };
  networkIndexCache.set(pack, index);
  return index;
}

/**
 * Discovers stops with valid coordinates within `radiusMeters`, sorted nearest-first.
 */
export function findNearbyStops(
  pack: CityPack,
  lat: number,
  lon: number,
  radiusMeters = 600,
  limit = 10,
): NearbyStopResult[] {
  const { routesByStop, spatialGrid } = getNetworkIndex(pack);
  const results: NearbyStopResult[] = [];

  if (radiusMeters <= 1200) {
    const cellSpan = Math.ceil(radiusMeters / 111000 / GRID_CELL_DEG) + 1;
    const gx = Math.floor(lat / GRID_CELL_DEG);
    const gy = Math.floor(lon / GRID_CELL_DEG);
    for (let dx = -cellSpan; dx <= cellSpan; dx++) {
      for (let dy = -cellSpan; dy <= cellSpan; dy++) {
        const bucket = spatialGrid.get(`${gx + dx},${gy + dy}`);
        if (!bucket) continue;
        for (const stop of bucket) {
          if (stop.lat === null || stop.lon === null) continue;
          const distanceMeters = haversineMeters(lat, lon, stop.lat, stop.lon);
          if (distanceMeters <= radiusMeters) {
            results.push({
              stop,
              distanceMeters: Math.round(distanceMeters),
              servingRouteIds: Array.from(routesByStop.get(stop.id) ?? []),
            });
          }
        }
      }
    }
  } else {
    for (const stop of pack.stops) {
      if (stop.lat === null || stop.lon === null) continue;
      const distanceMeters = haversineMeters(lat, lon, stop.lat, stop.lon);
      if (distanceMeters <= radiusMeters) {
        results.push({
          stop,
          distanceMeters: Math.round(distanceMeters),
          servingRouteIds: Array.from(routesByStop.get(stop.id) ?? []),
        });
      }
    }
  }

  results.sort((a, b) => a.distanceMeters - b.distanceMeters);
  return results.slice(0, limit);
}

export interface ApproachingBusNotice {
  route: TransitRoute;
  patternId: string;
  directionLabel: string;
  boardingStop: TransitStop;
  alightingStop?: TransitStop;
  alightingDistanceMeters?: number;
  passesThroughDestination: boolean;
  onwardStopNames: string[];
  etaMinutes: number;
  etaSource: DataSource;
  wheelchairAccessible: boolean;
  audioStopAnnouncements: boolean;
  departureGuidance: string;
  notificationText: string;
}

/**
 * Finds buses currently serving or approaching a rider's location/stop,
 * lists the onward corridor each bus is taking, and highlights buses that
 * pass through or near the rider's desired destination.
 */
export function findApproachingBusesForStop(params: {
  pack: CityPack;
  originStopId?: string;
  originQuery?: string;
  originCoords?: { lat: number; lon: number };
  destinationQuery?: string;
  destCoords?: { lat: number; lon: number };
  etas?: EtaEstimate[];
  profiles?: AccessibilityProfile[];
  maxWalkingMeters?: number;
  maxPassThroughMeters?: number;
  limit?: number;
}): ApproachingBusNotice[] {
  const {
    pack,
    originStopId,
    originQuery,
    originCoords,
    destinationQuery,
    destCoords,
    etas = [],
    profiles = [],
    maxWalkingMeters = 600,
    maxPassThroughMeters = 1200,
    limit = 6,
  } = params;

  const { stopsById, allPatterns } = getNetworkIndex(pack);
  const etaByRouteId = new Map(etas.map((e) => [e.routeId, e]));
  const isDemo = Boolean((pack.city as { demo?: boolean }).demo);
  const needsStepFree = profiles.includes('step_free');

  const boardingStops: TransitStop[] = [];
  if (originStopId && stopsById.has(originStopId)) {
    boardingStops.push(stopsById.get(originStopId)!);
  } else if (originCoords) {
    for (const n of findNearbyStops(pack, originCoords.lat, originCoords.lon, maxWalkingMeters, 4)) {
      boardingStops.push(n.stop);
    }
  } else if (originQuery?.trim()) {
    const q = originQuery.trim().toLowerCase();
    for (const s of pack.stops) {
      if (s.name.toLowerCase().includes(q)) boardingStops.push(s);
    }
  }
  if (boardingStops.length === 0 && pack.stops.length > 0) {
    boardingStops.push(pack.stops[0]);
  }

  const destTargets: Array<{ stop?: TransitStop; lat: number | null; lon: number | null }> = [];
  if (destCoords) {
    destTargets.push({ lat: destCoords.lat, lon: destCoords.lon });
  }
  if (destinationQuery?.trim()) {
    const dq = destinationQuery.trim().toLowerCase();
    for (const s of pack.stops) {
      if (s.name.toLowerCase().includes(dq)) {
        destTargets.push({ stop: s, lat: s.lat, lon: s.lon });
      }
    }
  }

  const boardingStopIds = new Set(boardingStops.map((s) => s.id));
  const notices: ApproachingBusNotice[] = [];
  const seenKeys = new Set<string>();

  for (const { route, pattern } of allPatterns) {
    const isStepFreeBus =
      route.vehicleAccessibility.floorType === 'low_floor_kneeling' ||
      route.vehicleAccessibility.rampOrLift;
    if (needsStepFree && !isStepFreeBus) continue;

    const boardIdx = pattern.stopIds.findIndex((id) => boardingStopIds.has(id));
    if (boardIdx === -1 || boardIdx >= pattern.stopIds.length - 1) continue;

    const boardingStop = stopsById.get(pattern.stopIds[boardIdx]);
    if (!boardingStop) continue;

    const onwardIds = pattern.stopIds.slice(boardIdx + 1);
    const onwardStops = onwardIds
      .map((id) => stopsById.get(id))
      .filter((s): s is TransitStop => Boolean(s));
    if (onwardStops.length === 0) continue;

    const dedupeKey = `${route.id}:${pattern.id}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    let passesThroughDestination = false;
    let alightingStop: TransitStop | undefined;
    let alightingDistanceMeters: number | undefined;

    if (destTargets.length > 0) {
      for (const candidate of onwardStops) {
        for (const target of destTargets) {
          if (target.stop && target.stop.id === candidate.id) {
            passesThroughDestination = true;
            alightingStop = candidate;
            alightingDistanceMeters = 0;
            break;
          }
          if (
            candidate.lat !== null &&
            candidate.lon !== null &&
            target.lat !== null &&
            target.lon !== null
          ) {
            const dist = Math.round(
              haversineMeters(candidate.lat, candidate.lon, target.lat, target.lon),
            );
            if (
              dist <= maxPassThroughMeters &&
              (alightingDistanceMeters === undefined || dist < alightingDistanceMeters)
            ) {
              passesThroughDestination = true;
              alightingStop = candidate;
              alightingDistanceMeters = dist;
            }
          }
        }
        if (alightingDistanceMeters === 0) break;
      }
    }

    const eta =
      etaByRouteId.get(route.id) ??
      buildEtaEstimate({
        route,
        stopId: boardingStop.id,
        isDemo,
      });

    const onwardStopNames = onwardStops.map((s) => s.name.split('(')[0].trim());
    const corridorPreview = onwardStopNames.slice(0, 4).join(' → ');
    const passNote =
      passesThroughDestination && alightingStop
        ? alightingDistanceMeters === 0
          ? ` Goes directly to ${alightingStop.name.split('(')[0].trim()}.`
          : ` Passes near destination: alight at ${alightingStop.name.split('(')[0].trim()} (~${alightingDistanceMeters}m).`
        : '';

    const boardingShort = boardingStop.name.split('(')[0].trim();
    const departureGuidance =
      eta.minutesAway <= 5
        ? `Head out now to ${boardingShort} — ${route.code} arrives in ${eta.minutesAway} min.`
        : `Come out about 5 minutes before arrival (in ${Math.max(1, eta.minutesAway - 5)} min) to catch ${route.code} at ${boardingShort}.`;

    const directionLabel =
      pattern.headsign || (pattern.directionId === '0' ? 'Outbound' : 'Inbound');
    const notificationText = `${route.code} (${eta.minutesAway} min away) approaching ${boardingShort}, heading ${directionLabel} via ${corridorPreview}.${passNote}`;

    notices.push({
      route,
      patternId: pattern.id,
      directionLabel,
      boardingStop,
      alightingStop,
      alightingDistanceMeters,
      passesThroughDestination,
      onwardStopNames,
      etaMinutes: eta.minutesAway,
      etaSource: eta.dataSource,
      wheelchairAccessible: isStepFreeBus,
      audioStopAnnouncements: route.vehicleAccessibility.audioStopAnnouncements,
      departureGuidance,
      notificationText,
    });
  }

  notices.sort((a, b) => {
    if (a.passesThroughDestination !== b.passesThroughDestination) {
      return a.passesThroughDestination ? -1 : 1;
    }
    const distA = a.alightingDistanceMeters ?? Number.MAX_SAFE_INTEGER;
    const distB = b.alightingDistanceMeters ?? Number.MAX_SAFE_INTEGER;
    if (distA !== distB) return distA - distB;
    return a.etaMinutes - b.etaMinutes;
  });

  return notices.slice(0, limit);
}

/**
 * Formats a concise blind-friendly spoken summary distinguishing buses that
 * serve or pass through the rider's destination from other buses on the way.
 */
export function buildApproachingBusSummary(notices: ApproachingBusNotice[]): string {
  if (notices.length === 0) {
    return 'No approaching buses found near this stop right now.';
  }
  const matching = notices.filter((n) => n.passesThroughDestination);
  const others = notices.filter((n) => !n.passesThroughDestination);

  const parts: string[] = [];
  const primary = matching[0] ?? notices[0];
  parts.push(`${primary.notificationText} ${primary.departureGuidance}`);

  const remainingOthers =
    matching.length > 0 ? others : others.slice(1);
  if (remainingOthers.length > 0) {
    const otherText = remainingOthers
      .slice(0, 2)
      .map(
        (o) =>
          `${o.route.code} (${o.etaMinutes} min, toward ${o.onwardStopNames[o.onwardStopNames.length - 1] ?? o.directionLabel})`,
      )
      .join('; ');
    parts.push(`Other buses on the way: ${otherText}.`);
  }
  return parts.join(' ');
}

/**
 * Documented multi-criteria scoring weights for journey ranking.
 *
 * Limitations:
 * - Travel times use static `headwayMinutes / 2` wait + 2.5 min/stop estimate
 *   when no live GTFS-RT feed is connected.
 * - Safety penalties reflect reported/verified hazards and audited transfer
 *   attributes only; missing safety data is flagged as unaudited, not safe.
 */
export const JOURNEY_SCORING_WEIGHTS: Record<
  JourneyPreference,
  {
    inaccessible: number;
    unaudited: number;
    safety: number;
    fare: number;
    walkMeters: number;
    transfer: number;
    minutes: number;
  }
> = {
  balanced: {
    inaccessible: 1000,
    unaudited: 40,
    safety: 120,
    fare: 1.5,
    walkMeters: 0.08,
    transfer: 25,
    minutes: 1.0,
  },
  accessibility: {
    inaccessible: 2000,
    unaudited: 150,
    safety: 100,
    fare: 0.5,
    walkMeters: 0.15,
    transfer: 40,
    minutes: 0.5,
  },
  safety: {
    inaccessible: 1000,
    unaudited: 60,
    safety: 500,
    fare: 1.0,
    walkMeters: 0.1,
    transfer: 20,
    minutes: 0.8,
  },
  affordability: {
    inaccessible: 1000,
    unaudited: 30,
    safety: 100,
    fare: 12.0,
    walkMeters: 0.05,
    transfer: 15,
    minutes: 0.5,
  },
  min_walking: {
    inaccessible: 1000,
    unaudited: 40,
    safety: 100,
    fare: 1.0,
    walkMeters: 0.6,
    transfer: 30,
    minutes: 0.8,
  },
  min_transfers: {
    inaccessible: 1500,
    unaudited: 80,
    safety: 350,
    fare: 1.0,
    walkMeters: 0.08,
    transfer: 300,
    minutes: 0.4,
  },
  fastest: {
    inaccessible: 1000,
    unaudited: 20,
    safety: 80,
    fare: 0.5,
    walkMeters: 0.05,
    transfer: 20,
    minutes: 3.0,
  },
};

export interface JourneyLeg {
  type: 'transit' | 'transfer_walk' | 'last_mile';
  route?: TransitRoute;
  pattern?: RoutePattern;
  fromStop: TransitStop;
  toStop: TransitStop;
  stopCount?: number;
  distanceMeters?: number;
  estimatedMinutes: number;
  fareEstimate: number;
  currency: string;
  fareSource: FareSource;
  accessibilityStatus: 'verified' | 'unaudited' | 'inaccessible';
  safetyStatus: 'verified_safe' | 'hazard_warning' | 'unaudited';
}

export interface JourneyOption {
  legs: JourneyLeg[];
  stops: TransitStop[];
  totalFare: number;
  currency: string;
  fareSource: FareSource;
  totalMinutes: number;
  walkMeters: number;
  transferCount: number;
  accessibilityStatus: 'verified' | 'partial' | 'unaudited' | 'inaccessible';
  accessibilityWarnings: string[];
  safetyWarnings: string[];
  recommendationReason: string;
  score: number;
}

export interface PlannedTrip {
  kind: 'transit_route' | 'multimodal_fallback';
  route?: TransitRoute;
  stops: TransitStop[];
  fallbackModes: TransitMode[];
  guidanceSteps: string[];
  legs?: JourneyLeg[];
  alternatives?: JourneyOption[];
  totalFare?: number;
  currency?: string;
  fareSource?: FareSource;
  accessibilityStatus?: 'verified' | 'partial' | 'unaudited' | 'inaccessible';
  accessibilityWarnings?: string[];
  safetyWarnings?: string[];
  recommendationReason?: string;
  lastMileOptions?: LastMileService[];
  nearestStopDistanceMeters?: number;
  connectivityGapNote?: string;
}

function getStopAccessibilityStatus(
  stop: TransitStop,
  needsStepFree: boolean,
): 'verified' | 'unaudited' | 'inaccessible' {
  const wb = stop.accessibility.wheelchairBoarding;
  if (wb === 'unaudited' || !stop.accessibility.opdVerified) {
    return 'unaudited';
  }
  if (needsStepFree && wb === 'none') {
    return 'inaccessible';
  }
  return 'verified';
}

function getRouteFare(
  route: TransitRoute,
  pack: CityPack,
): { fare: number; fareSource: FareSource } {
  const rule = pack.fareRules?.find(
    (r) => r.mode === route.mode && (!r.operator || r.operator === route.operator),
  );
  if (rule) {
    return { fare: rule.baseFare, fareSource: rule.fareSource };
  }
  return {
    fare: route.fareEstimateLocal,
    fareSource: route.fareSource ?? 'estimated',
  };
}

function collectStopHazards(
  stopIds: string[],
  hazards: HazardReport[],
): HazardReport[] {
  const idSet = new Set(stopIds);
  return hazards.filter(
    (h) => h.status !== 'resolved' && h.stopId && idSet.has(h.stopId),
  );
}

/**
 * Plans a city-independent, preference-aware accessible journey supporting
 * directional route patterns, 1-transfer connections, safety warnings,
 * multimodal fare calculation, and underserved last-mile options.
 */
export function planAccessibleTrip(params: {
  pack: CityPack;
  profiles: AccessibilityProfile[];
  originQuery?: string;
  destinationQuery?: string;
  originCoords?: { lat: number; lon: number };
  destCoords?: { lat: number; lon: number };
  preference?: JourneyPreference;
  maxWalkingMeters?: number;
}): PlannedTrip {
  const {
    pack,
    profiles,
    originQuery,
    destinationQuery,
    originCoords,
    destCoords,
    preference = 'balanced',
    maxWalkingMeters = 400,
  } = params;

  const needsStepFree =
    profiles.includes('step_free') || preference === 'accessibility';
  const index = getNetworkIndex(pack);
  const { stopsById, allPatterns, patternsByStop, getTransferTargets } = index;

  const normalizeSpelling = (text: string) =>
    text
      .toLowerCase()
      .replace(/\bjemmo\b/g, 'jemo')
      .replace(/\bmegenegna\b/g, 'megenagna');

  const matchesStopQuery = (stop: TransitStop, q?: string): boolean => {
    if (!q) return true;
    const stopName = normalizeSpelling(stop.name);
    return normalizeSpelling(q)
      .split(/\s+/)
      .filter(Boolean)
      .every((word) => stopName.includes(word));
  };

  // Resolve origin and destination candidate stop IDs (by coords or query)
  const originStopIds = new Set<string>();
  const destStopIds = new Set<string>();

  if (originCoords) {
    for (const n of findNearbyStops(pack, originCoords.lat, originCoords.lon, maxWalkingMeters, 8)) {
      originStopIds.add(n.stop.id);
    }
  } else {
    for (const s of pack.stops) {
      if (matchesStopQuery(s, originQuery)) originStopIds.add(s.id);
    }
  }

  let usedPassThroughDest = false;
  if (destCoords) {
    for (const n of findNearbyStops(pack, destCoords.lat, destCoords.lon, maxWalkingMeters, 8)) {
      destStopIds.add(n.stop.id);
    }
    if (destStopIds.size === 0) {
      for (const n of findNearbyStops(pack, destCoords.lat, destCoords.lon, 1200, 4)) {
        destStopIds.add(n.stop.id);
        usedPassThroughDest = true;
      }
    }
  } else {
    for (const s of pack.stops) {
      if (matchesStopQuery(s, destinationQuery)) destStopIds.add(s.id);
    }
  }

  const effectivePreference: JourneyPreference =
    preference === 'balanced' &&
    (profiles.includes('cognitive') || profiles.includes('simplified'))
      ? 'min_transfers'
      : preference;
  const weights = JOURNEY_SCORING_WEIGHTS[effectivePreference];

  const evaluateOption = (
    legs: JourneyLeg[],
    stops: TransitStop[],
    walkMeters: number,
    transferCount: number,
  ): JourneyOption => {
    const accessibilityWarnings: string[] = [];
    const safetyWarnings: string[] = [];

    let inaccessibleCount = 0;
    let unauditedCount = 0;
    let safetyPenaltyUnits = 0;

    for (const leg of legs) {
      if (leg.accessibilityStatus === 'inaccessible') {
        inaccessibleCount += 1;
        accessibilityWarnings.push(
          `${leg.route ? leg.route.code : 'Transfer'} (${leg.fromStop.name} → ${leg.toStop.name}) is not step-free accessible.`,
        );
      } else if (leg.accessibilityStatus === 'unaudited') {
        unauditedCount += 1;
        accessibilityWarnings.push(
          `Accessibility at ${leg.fromStop.name} / ${leg.toStop.name} is unaudited.`,
        );
      }
      if (leg.safetyStatus === 'hazard_warning') {
        safetyPenaltyUnits += 1;
      }
    }

    const activeHazards = collectStopHazards(
      stops.map((s) => s.id),
      pack.hazards,
    );
    for (const h of activeHazards) {
      safetyPenaltyUnits += h.severity === 'high' ? 2 : 1;
      const stopName = h.stopId ? stopsById.get(h.stopId)?.name ?? h.stopId : 'corridor';
      safetyWarnings.push(`${h.category.replace(/_/g, ' ')} at ${stopName}: ${h.description}`);
    }

    // Check low safety ratings on stops
    for (const s of stops) {
      if (typeof s.accessibility.safetyRating === 'number' && s.accessibility.safetyRating < 3) {
        safetyPenaltyUnits += 1;
        safetyWarnings.push(`Low safety rating (${s.accessibility.safetyRating}/5) at ${s.name}.`);
      }
    }

    const totalFare = Math.round(legs.reduce((sum, l) => sum + l.fareEstimate, 0) * 100) / 100;
    const totalMinutes = Math.round(legs.reduce((sum, l) => sum + l.estimatedMinutes, 0));
    const fareSources = new Set(legs.filter((l) => l.type !== 'transfer_walk').map((l) => l.fareSource));
    const fareSource: FareSource = fareSources.has('unavailable')
      ? 'unavailable'
      : fareSources.has('estimated')
        ? 'estimated'
        : 'verified';

    const accessibilityStatus: JourneyOption['accessibilityStatus'] =
      inaccessibleCount > 0
        ? 'inaccessible'
        : unauditedCount === legs.length
          ? 'unaudited'
          : unauditedCount > 0
            ? 'partial'
            : 'verified';

    const score =
      inaccessibleCount * weights.inaccessible +
      unauditedCount * weights.unaudited +
      safetyPenaltyUnits * weights.safety +
      totalFare * weights.fare +
      walkMeters * weights.walkMeters +
      transferCount * weights.transfer +
      totalMinutes * weights.minutes;

    const reasons: string[] = [];
    if (transferCount === 0) reasons.push('direct route (0 transfers)');
    else reasons.push(`${transferCount} transfer`);
    if (accessibilityStatus === 'verified') reasons.push('verified accessible');
    else if (accessibilityStatus === 'unaudited') reasons.push('accessibility unaudited');
    if (safetyWarnings.length === 0) reasons.push('no active safety hazards');
    else reasons.push(`${safetyWarnings.length} safety warning(s)`);
    reasons.push(`${totalFare} ${pack.city.currency} (${fareSource})`);

    return {
      legs,
      stops,
      totalFare,
      currency: pack.city.currency,
      fareSource,
      totalMinutes,
      walkMeters,
      transferCount,
      accessibilityStatus,
      accessibilityWarnings: Array.from(new Set(accessibilityWarnings)),
      safetyWarnings: Array.from(new Set(safetyWarnings)),
      recommendationReason: `Ranked #1 for ${preference.replace(/_/g, ' ')}: ${reasons.join('; ')}.`,
      score,
    };
  };

  const buildTransitLeg = (
    entry: PatternEntry,
    fromIdx: number,
    toIdx: number,
  ): JourneyLeg => {
    const sliceIds = entry.pattern.stopIds.slice(fromIdx, toIdx + 1);
    const fromStop = stopsById.get(sliceIds[0])!;
    const toStop = stopsById.get(sliceIds[sliceIds.length - 1])!;
    const vehicleOk =
      entry.route.vehicleAccessibility.floorType === 'low_floor_kneeling' ||
      entry.route.vehicleAccessibility.rampOrLift;
    const fromAcc = getStopAccessibilityStatus(fromStop, needsStepFree);
    const toAcc = getStopAccessibilityStatus(toStop, needsStepFree);

    let accessibilityStatus: JourneyLeg['accessibilityStatus'] = 'verified';
    if (
      (needsStepFree && !vehicleOk) ||
      fromAcc === 'inaccessible' ||
      toAcc === 'inaccessible'
    ) {
      accessibilityStatus = 'inaccessible';
    } else if (fromAcc === 'unaudited' || toAcc === 'unaudited') {
      accessibilityStatus = 'unaudited';
    }

    const legHazards = collectStopHazards(sliceIds, pack.hazards);
    const safetyStatus: JourneyLeg['safetyStatus'] =
      legHazards.length > 0
        ? 'hazard_warning'
        : fromStop.accessibility.safetyRating === 'unaudited'
          ? 'unaudited'
          : 'verified_safe';

    const { fare, fareSource } = getRouteFare(entry.route, pack);
    const stopCount = sliceIds.length - 1;
    const estimatedMinutes = Math.round(entry.route.headwayMinutes / 2 + stopCount * 2.5);

    return {
      type: 'transit',
      route: entry.route,
      pattern: entry.pattern,
      fromStop,
      toStop,
      stopCount,
      estimatedMinutes,
      fareEstimate: fare,
      currency: entry.route.currency,
      fareSource,
      accessibilityStatus,
      safetyStatus,
    };
  };

  const candidates: JourneyOption[] = [];
  const seenKeys = new Set<string>();

  // 1. Direct (0-transfer) pattern matches where origin precedes destination
  for (const entry of allPatterns) {
    for (const oId of originStopIds) {
      const oIdx = entry.stopIndex.get(oId);
      if (oIdx === undefined) continue;
      for (const dId of destStopIds) {
        if (oId === dId) continue;
        const dIdx = entry.stopIndex.get(dId);
        if (dIdx === undefined || oIdx >= dIdx) continue;
        const key = `direct:${entry.pattern.id}:${oId}->${dId}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        const leg = buildTransitLeg(entry, oIdx, dIdx);
        const stops = entry.pattern.stopIds
          .slice(oIdx, dIdx + 1)
          .map((id) => stopsById.get(id))
          .filter((s): s is TransitStop => Boolean(s));
        candidates.push(evaluateOption([leg], stops, 0, 0));
      }
    }
  }

  // 2. 1-transfer matches (shared stop_id OR explicit TransferEdge) when < 3 direct options or comparing alternatives
  for (const entry1 of allPatterns) {
    let bestOIdx: number | undefined;
    for (const oId of originStopIds) {
      const idx = entry1.stopIndex.get(oId);
      if (idx !== undefined && (bestOIdx === undefined || idx < bestOIdx)) {
        bestOIdx = idx;
      }
    }
    if (bestOIdx === undefined) continue;

    for (let tIdx = bestOIdx + 1; tIdx < entry1.pattern.stopIds.length; tIdx++) {
      const midStopId = entry1.pattern.stopIds[tIdx];
      const midStop = stopsById.get(midStopId);
      if (!midStop) continue;

      // Candidate transfer targets: same stop (0m) + explicit + dynamic walking edges
      const transferTargets = getTransferTargets(midStopId, maxWalkingMeters);

      for (const target of transferTargets) {
        for (const entry2 of patternsByStop.get(target.toStopId) ?? []) {
          if (entry2.route.id === entry1.route.id) continue;
          const boardIdx2 = entry2.stopIndex.get(target.toStopId);
          if (boardIdx2 === undefined) continue;

          for (const dId of destStopIds) {
            const dIdx2 = entry2.stopIndex.get(dId);
            if (dIdx2 === undefined || boardIdx2 >= dIdx2) continue;

            const key = `xfer:${entry1.pattern.id}:${midStopId}->${target.toStopId}:${entry2.pattern.id}:${dId}`;
            if (seenKeys.has(key)) continue;
            seenKeys.add(key);

            const leg1 = buildTransitLeg(entry1, bestOIdx, tIdx);
            const leg2 = buildTransitLeg(entry2, boardIdx2, dIdx2);
            const legs: JourneyLeg[] = [leg1];
            let walkMeters = 0;

            if (target.edge && target.edge.toStopId !== midStopId) {
              const targetStop = stopsById.get(target.toStopId);
              if (!targetStop) continue;
              walkMeters = Math.round(target.edge.distanceMeters);
              const hasBarrier =
                target.edge.hasStairs === true ||
                (typeof target.edge.maxGradePct === 'number' && target.edge.maxGradePct > 8);
              const edgeAcc: JourneyLeg['accessibilityStatus'] =
                target.edge.accessible === false || hasBarrier
                  ? 'inaccessible'
                  : target.edge.accessible === true
                    ? 'verified'
                    : 'unaudited';
              const edgeSafe: JourneyLeg['safetyStatus'] =
                target.edge.hasSafeCrossing === false ||
                (typeof target.edge.safetyRating === 'number' && target.edge.safetyRating < 3)
                  ? 'hazard_warning'
                  : target.edge.safetyRating === 'unaudited' ||
                      target.edge.safetyRating === undefined
                    ? 'unaudited'
                    : 'verified_safe';

              legs.push({
                type: 'transfer_walk',
                fromStop: midStop,
                toStop: targetStop,
                distanceMeters: walkMeters,
                estimatedMinutes:
                  target.edge.estimatedWalkMinutes ?? Math.max(1, Math.round(walkMeters / 60)),
                fareEstimate: 0,
                currency: pack.city.currency,
                fareSource: 'verified',
                accessibilityStatus: edgeAcc,
                safetyStatus: edgeSafe,
              });
            }
            legs.push(leg2);

            const stops1 = entry1.pattern.stopIds
              .slice(bestOIdx, tIdx + 1)
              .map((id) => stopsById.get(id))
              .filter((s): s is TransitStop => Boolean(s));
            const stops2 = entry2.pattern.stopIds
              .slice(boardIdx2, dIdx2 + 1)
              .map((id) => stopsById.get(id))
              .filter((s): s is TransitStop => Boolean(s));

            candidates.push(
              evaluateOption(legs, [...stops1, ...stops2], walkMeters, 1),
            );
            if (candidates.length >= 300) break;
          }
          if (candidates.length >= 300) break;
        }
        if (candidates.length >= 300) break;
      }
      if (candidates.length >= 300) break;
    }
  }

  // 3. 2-transfer fallback if no direct or 1-transfer path was found
  if (candidates.length === 0 && originStopIds.size > 0 && destStopIds.size > 0) {
    const destPatterns: { entry: PatternEntry; destId: string; dIdx: number }[] = [];
    for (const entry3 of allPatterns) {
      for (const dId of destStopIds) {
        const dIdx = entry3.stopIndex.get(dId);
        if (dIdx !== undefined && dIdx > 0) {
          destPatterns.push({ entry: entry3, destId: dId, dIdx });
          break;
        }
      }
    }

    outer2: for (const entry1 of allPatterns) {
      let oIdx: number | undefined;
      for (const oId of originStopIds) {
        const idx = entry1.stopIndex.get(oId);
        if (idx !== undefined && (oIdx === undefined || idx < oIdx)) oIdx = idx;
      }
      if (oIdx === undefined) continue;

      for (let t1 = oIdx + 1; t1 < entry1.pattern.stopIds.length; t1++) {
        const mid1Id = entry1.pattern.stopIds[t1];
        for (const entry2 of patternsByStop.get(mid1Id) ?? []) {
          if (entry2.route.id === entry1.route.id) continue;
          const b2 = entry2.stopIndex.get(mid1Id);
          if (b2 === undefined) continue;

          for (let t2 = b2 + 1; t2 < entry2.pattern.stopIds.length; t2++) {
            const mid2Id = entry2.pattern.stopIds[t2];
            for (const dp of destPatterns) {
              if (dp.entry.route.id === entry2.route.id || dp.entry.route.id === entry1.route.id) continue;
              const b3 = dp.entry.stopIndex.get(mid2Id);
              if (b3 === undefined || b3 >= dp.dIdx) continue;

              const leg1 = buildTransitLeg(entry1, oIdx, t1);
              const leg2 = buildTransitLeg(entry2, b2, t2);
              const leg3 = buildTransitLeg(dp.entry, b3, dp.dIdx);
              const stops = [
                ...entry1.pattern.stopIds.slice(oIdx, t1 + 1),
                ...entry2.pattern.stopIds.slice(b2, t2 + 1),
                ...dp.entry.pattern.stopIds.slice(b3, dp.dIdx + 1),
              ]
                .map((id) => stopsById.get(id))
                .filter((s): s is TransitStop => Boolean(s));
              candidates.push(evaluateOption([leg1, leg2, leg3], stops, 0, 2));
              if (candidates.length >= 10) break outer2;
            }
          }
        }
      }
    }
  }

  candidates.sort((a, b) => a.score - b.score);
  const topAlternatives = candidates.slice(0, 3);

  // Match last-mile / underserved services near origin or destination
  const lastMileOptions = (pack.lastMileServices ?? []).filter((svc) => {
    const qMatch =
      (originQuery && svc.coverageAreaName.toLowerCase().includes(originQuery.toLowerCase())) ||
      (destinationQuery &&
        svc.coverageAreaName.toLowerCase().includes(destinationQuery.toLowerCase()));
    const hubMatch = svc.hubStopIds.some(
      (id) => originStopIds.has(id) || destStopIds.has(id),
    );
    const coordMatch =
      svc.centerLat !== undefined &&
      svc.centerLon !== undefined &&
      svc.radiusMeters !== undefined &&
      ((originCoords &&
        haversineMeters(originCoords.lat, originCoords.lon, svc.centerLat, svc.centerLon) <=
          svc.radiusMeters) ||
        (destCoords &&
          haversineMeters(destCoords.lat, destCoords.lon, svc.centerLat, svc.centerLon) <=
            svc.radiusMeters));
    return Boolean(qMatch || hubMatch || coordMatch);
  });

  const best = topAlternatives[0];
  const stepFreeBlocked =
    needsStepFree && (!best || best.accessibilityStatus === 'inaccessible' || best.accessibilityStatus === 'unaudited');

  if (best && !stepFreeBlocked) {
    const primaryTransitLeg = best.legs.find((l) => l.type === 'transit');
    const guidanceSteps: string[] = [];
    if (best.legs.length === 1 && primaryTransitLeg?.route) {
      const leg = primaryTransitLeg;
      guidanceSteps.push(
        `Board ${leg.route!.code} (${leg.route!.name}) at ${leg.fromStop.name}. ${leg.fromStop.accessibility.landmarkAudioCue}`,
        leg.route!.vehicleAccessibility.rampOrLift
          ? 'Low-floor/ramp boarding available.'
          : 'Standard boarding; ask driver/assistant if needed.',
        `Ride ${leg.stopCount} stop(s) and exit at ${leg.toStop.name}. ${leg.toStop.accessibility.landmarkAudioCue}`,
      );
    } else {
      for (const leg of best.legs) {
        if (leg.type === 'transfer_walk') {
          const note =
            leg.accessibilityStatus === 'unaudited'
              ? ' (unverified crossing — proceed with caution)'
              : '';
          guidanceSteps.push(
            `Walk ${leg.distanceMeters}m from ${leg.fromStop.name} to ${leg.toStop.name}${note}.`,
          );
        } else {
          guidanceSteps.push(
            `Board ${leg.route!.code} (${leg.route!.name}) at ${leg.fromStop.name}, ride ${leg.stopCount} stop(s) to ${leg.toStop.name}. ${leg.toStop.accessibility.landmarkAudioCue}`,
          );
        }
      }
    }
    if (best.safetyWarnings.length > 0) {
      guidanceSteps.push(`Safety notice: ${best.safetyWarnings[0]}`);
    }

    return {
      kind: 'transit_route',
      route: primaryTransitLeg?.route,
      stops: best.stops,
      fallbackModes: [],
      guidanceSteps,
      legs: best.legs,
      alternatives: topAlternatives,
      totalFare: best.totalFare,
      currency: best.currency,
      fareSource: best.fareSource,
      accessibilityStatus: best.accessibilityStatus,
      accessibilityWarnings: best.accessibilityWarnings,
      safetyWarnings: best.safetyWarnings,
      recommendationReason: usedPassThroughDest
        ? `Pass-through corridor: bus passes near your destination. ${best.recommendationReason}`
        : best.recommendationReason,
      lastMileOptions,
    };
  }

  const fallbackModes = pack.city.enabledModes.filter(
    (m) => m === 'wav_ride' || m === 'assist_ride' || m === 'e_bajaj',
  );

  let nearestStopDistanceMeters: number | undefined;
  let connectivityGapNote: string | undefined;
  if (originCoords && originStopIds.size === 0) {
    const nearest = findNearbyStops(pack, originCoords.lat, originCoords.lon, 50000, 1)[0];
    if (nearest) {
      nearestStopDistanceMeters = nearest.distanceMeters;
      connectivityGapNote = `Underserved area: nearest mapped transit stop (${nearest.stop.name}) is ${nearest.distanceMeters}m away (beyond ${maxWalkingMeters}m walking threshold).`;
    }
  } else if (!best && (originStopIds.size === 0 || destStopIds.size === 0)) {
    connectivityGapNote =
      'Underserved corridor: no mapped transit stops match this origin/destination in the current network.';
  }

  const fallbackGuidance = [
    connectivityGapNote
      ? connectivityGapNote
      : needsStepFree && best
        ? `No verified step-free transit route matches this corridor (${best.accessibilityStatus} accessibility).`
        : 'No matching public transit route found for this corridor.',
    fallbackModes.length > 0
      ? `Recommended accessible fallback: ${fallbackModes.join(', ')}.`
      : 'Contact local transit support for accessible dispatch.',
  ];
  if (lastMileOptions.length > 0) {
    fallbackGuidance.push(
      `Last-mile option available: ${lastMileOptions[0].name} (${lastMileOptions[0].coverageAreaName}, ${lastMileOptions[0].fareEstimate} ${lastMileOptions[0].currency}).`,
    );
  }

  return {
    kind: 'multimodal_fallback',
    stops: [],
    fallbackModes,
    guidanceSteps: fallbackGuidance,
    alternatives: topAlternatives,
    accessibilityStatus: best?.accessibilityStatus ?? 'unaudited',
    accessibilityWarnings: best?.accessibilityWarnings ?? [],
    safetyWarnings: best?.safetyWarnings ?? [],
    lastMileOptions,
    nearestStopDistanceMeters,
    connectivityGapNote,
  };
}
