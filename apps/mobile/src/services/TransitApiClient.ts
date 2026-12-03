import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  buildEtaEstimate,
  filterRoutesForProfiles,
  SAMPLE_CITY_PACKS,
  type AccessibilityProfile,
  type CityPack,
  type EtaEstimate,
  type HazardReport,
} from '@inclusive-mobility/shared';

const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000';

const PACK_STORAGE_PREFIX = 'im_city_pack_v1:';
const HAZARD_QUEUE_KEY = 'im_queued_hazards_v1';

type PendingHazard = Omit<HazardReport, 'id' | 'status' | 'createdAtIso'>;

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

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

/**
 * Offline-first API client: attempts live fetch with short timeout,
 * persists packs in AsyncStorage, and falls back to cached/bundled data.
 */
export async function fetchCityPackOfflineFirst(
  cityId: string,
): Promise<{ pack: CityPack; source: 'live' | 'offline_cache' }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${API_BASE_URL}/v1/cities/${cityId}/pack`, {
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const pack = (await res.json()) as CityPack;
      await writeJson(`${PACK_STORAGE_PREFIX}${cityId}`, pack);
      void flushQueuedHazards();
      return { pack, source: 'live' };
    }
  } catch {
    // Offline or API unreachable; fall back cleanly
  }

  const cached = await readJson<CityPack>(`${PACK_STORAGE_PREFIX}${cityId}`);
  if (cached) {
    return { pack: cached, source: 'offline_cache' };
  }

  return {
    pack: SAMPLE_CITY_PACKS[cityId] ?? SAMPLE_CITY_PACKS['addis-piassa-corridor'],
    source: 'offline_cache',
  };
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
  return routes.map((route) =>
    buildEtaEstimate({ route, stopId: route.stopIds[0], isDemo }),
  );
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
