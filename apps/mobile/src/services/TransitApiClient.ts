import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  buildEtaEstimate,
  filterRoutesForProfiles,
  findNearbyStops,
  getRoutePatterns,
  planAccessibleTrip,
  SAMPLE_CITY_PACKS,
  type AccessibilityProfile,
  type CityConfig,
  type CityPack,
  type EtaEstimate,
  type HazardReport,
  type JourneyPreference,
  type NearbyStopResult,
  type PlannedTrip,
} from '@inclusive-mobility/shared';

import {
  fetchCityPackOfflineFirstWithStorage,
  PACK_LRU_KEY,
  PACK_STORAGE_PREFIX,
  readJsonFromStorage,
  SELECTED_CITY_KEY,
  writeJsonToStorage,
} from './packCache';

const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000';

const HAZARD_QUEUE_KEY = 'im_queued_hazards_v1';

export async function getSavedCityId(): Promise<string | null> {
  return readJson<string>(SELECTED_CITY_KEY);
}

export async function saveSelectedCityId(cityId: string): Promise<void> {
  await writeJson(SELECTED_CITY_KEY, cityId);
}

type PendingHazard = Omit<HazardReport, 'id' | 'status' | 'createdAtIso'>;

async function readJson<T>(key: string): Promise<T | null> {
  return readJsonFromStorage<T>(AsyncStorage, key);
}

async function writeJson(key: string, value: unknown): Promise<void> {
  await writeJsonToStorage(AsyncStorage, key, value);
}

export { PACK_LRU_KEY, PACK_STORAGE_PREFIX };

/**
 * Flushes any offline-queued barrier reports once the API is reachable.
 */
export async function flushQueuedHazards(): Promise<void> {
  const queue = (await readJson<PendingHazard[]>(HAZARD_QUEUE_KEY)) ?? [];
  if (queue.length === 0) return;

  const remaining: PendingHazard[] = [];
  for (const item of queue) {
    try {
      const res = await fetch(`${API_BASE_URL}/v1/hazards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item),
      });
      if (!res.ok) remaining.push(item);
    } catch {
      remaining.push(item);
    }
  }
  await writeJson(HAZARD_QUEUE_KEY, remaining);
}

export async function fetchCityRegistryOfflineSafe(): Promise<CityConfig[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${API_BASE_URL}/v1/cities`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      return (await res.json()) as CityConfig[];
    }
  } catch {
    // Offline fallback
  }
  return Object.values(SAMPLE_CITY_PACKS).map((p) => p.city);
}

/**
 * Offline-first API client: attempts live fetch with short timeout,
 * persists packs in AsyncStorage, and falls back to cached/bundled data.
 */
export async function fetchCityPackOfflineFirst(
  cityId: string,
): Promise<{ pack: CityPack | null; source: 'live' | 'offline_cache' | 'unavailable'; error?: string }> {
  return fetchCityPackOfflineFirstWithStorage({
    cityId,
    apiBaseUrl: API_BASE_URL,
    storage: AsyncStorage,
    onLiveSuccess: () => {
      void flushQueuedHazards();
    },
  });
}

export async function fetchLiveEtasOfflineFirst(params: {
  pack: CityPack;
  profiles: AccessibilityProfile[];
}): Promise<EtaEstimate[]> {
  const { pack, profiles } = params;
  const profileQuery = profiles.includes('step_free') ? '?profile=step_free' : '';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(
      `${API_BASE_URL}/v1/cities/${pack.city.id}/eta${profileQuery}`,
      { signal: controller.signal },
    );
    clearTimeout(timer);
    if (res.ok) {
      const body = (await res.json()) as { etas: EtaEstimate[] };
      return body.etas;
    }
  } catch {
    // Offline fallback below
  }

  const stopsById = new Map(pack.stops.map((s) => [s.id, s]));
  const routes = filterRoutesForProfiles(pack.routes, stopsById, profiles);
  const isDemo = Boolean((pack.city as { demo?: boolean }).demo);
  return routes.map((route) => {
    const primaryStopId = getRoutePatterns(route)[0]?.stopIds[0] ?? route.stopIds[0];
    return buildEtaEstimate({ route, stopId: primaryStopId, isDemo });
  });
}

export async function findNearbyStopsOnlineFirst(params: {
  pack: CityPack;
  lat: number;
  lon: number;
  radiusMeters?: number;
}): Promise<{ stops: NearbyStopResult[]; source: 'live' | 'offline_cache' }> {
  const { pack, lat, lon, radiusMeters = 800 } = params;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(
      `${API_BASE_URL}/v1/cities/${pack.city.id}/nearby?lat=${lat}&lon=${lon}&radius=${radiusMeters}`,
      { signal: controller.signal },
    );
    clearTimeout(timer);
    if (res.ok) {
      const body = (await res.json()) as { stops: NearbyStopResult[] };
      return { stops: body.stops, source: 'live' };
    }
  } catch {
    // Offline fallback below
  }
  return {
    stops: findNearbyStops(pack, lat, lon, radiusMeters, 5),
    source: 'offline_cache',
  };
}

export async function planTripOnlineFirst(params: {
  pack: CityPack;
  profiles: AccessibilityProfile[];
  originQuery?: string;
  destinationQuery?: string;
  preference?: JourneyPreference;
}): Promise<{ plan: PlannedTrip; source: 'live' | 'offline_cache' }> {
  const { pack, profiles, originQuery, destinationQuery, preference = 'balanced' } = params;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${API_BASE_URL}/v1/cities/${pack.city.id}/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profiles, originQuery, destinationQuery, preference }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const body = (await res.json()) as { plan: PlannedTrip };
      return { plan: body.plan, source: 'live' };
    }
  } catch {
    // Offline fallback below
  }
  return {
    plan: planAccessibleTrip({ pack, profiles, originQuery, destinationQuery, preference }),
    source: 'offline_cache',
  };
}

export async function queryUssdOfflineSafe(params: {
  cityId: string;
  action: 'menu' | 'balance' | 'fare';
  riderId?: string;
  tier?: 'student' | 'person_with_disability' | 'caregiver_companion';
  baseFare?: number;
  baseFareEtb?: number;
}): Promise<string> {
  try {
    const res = await fetch(`${API_BASE_URL}/v1/ussd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (res.ok) {
      const body = (await res.json()) as { ussdResponse: string };
      return body.ussdResponse;
    }
  } catch {
    // Offline fallback
  }
  return 'Offline: USSD gateway unreachable. Start API server to test simulated USSD.';
}

export async function submitCrowdBeacon(params: {
  cityId: string;
  routeId: string;
  minutesAway: number;
}): Promise<boolean> {
  try {
    const res = await fetch(
      `${API_BASE_URL}/v1/cities/${params.cityId}/beacon`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          routeId: params.routeId,
          minutesAway: params.minutesAway,
        }),
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function recordCompletedAccessibleTrip(): Promise<number | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/v1/sdg/trips`, {
      method: 'POST',
    });
    if (res.ok) {
      const body = (await res.json()) as { sdg11AccessibleTripsCompleted: number };
      return body.sdg11AccessibleTripsCompleted;
    }
  } catch {
    // Offline mode
  }
  return null;
}

export async function submitHazardReport(
  payload: PendingHazard,
): Promise<HazardReport> {
  try {
    const res = await fetch(`${API_BASE_URL}/v1/hazards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      return (await res.json()) as HazardReport;
    }
  } catch {
    // Queue locally for background sync when back online
  }

  const existing = (await readJson<PendingHazard[]>(HAZARD_QUEUE_KEY)) ?? [];
  await writeJson(HAZARD_QUEUE_KEY, [...existing, payload]);

  return {
    ...payload,
    id: `haz-local-${Date.now()}`,
    status: 'reported',
    createdAtIso: new Date().toISOString(),
  };
}
