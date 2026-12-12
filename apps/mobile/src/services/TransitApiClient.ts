import { fetch as streamFetch } from 'expo/fetch';
import { ensureLocationPermission } from './permissions';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { Platform } from 'react-native';
import {
  buildEtaEstimate,
  computeSseReconnectDelayMs,
  createOutboxMutation,
  detectCountryFromCoords,
  enqueueOutboxMutation,
  filterRoutesForProfiles,
  findNearbyStops,
  flushOutboxQueue,
  getRoutePatterns,
  planAccessibleTrip,
  resolveCityOrGlobalPack,
  SAMPLE_CITY_PACKS,
  searchWorldCityDirectory,
  type AccessibilityProfile,
  type ApproachingBusNotice,
  type CityConfig,
  type CityPack,
  type DetectedCountryInfo,
  type DriverBoardingRequest,
  type DriverPositionUpdate,
  type EtaEstimate,
  type HazardReport,
  type JourneyPreference,
  type LiveBusMarker,
  type NearbyStopResult,
  type OutboxMutation,
  type PlannedTrip,
  type RegisteredDriver,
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
  process.env.EXPO_PUBLIC_API_URL ?? process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:4061';

const HAZARD_QUEUE_KEY = 'im_queued_hazards_v1';
const OUTBOX_VECTOR_CLOCK_KEY = 'im_outbox_vector_clock_v1';
const MOBILE_NODE_ID = 'mobile-rider';

async function nextOutboxVectorClock(): Promise<Record<string, number>> {
  const current = (await readJson<Record<string, number>>(OUTBOX_VECTOR_CLOCK_KEY)) ?? {};
  const next: Record<string, number> = {
    ...current,
    [MOBILE_NODE_ID]: (current[MOBILE_NODE_ID] ?? 0) + 1,
  };
  await writeJson(OUTBOX_VECTOR_CLOCK_KEY, next);
  return next;
}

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
let activeHazardFlush: Promise<void> | null = null;

export async function getPendingOutboxCount(): Promise<number> {
  const queue = (await readJson<OutboxMutation[]>(HAZARD_QUEUE_KEY)) ?? [];
  return queue.filter((m) => m.status === 'pending').length;
}

export async function flushQueuedHazards(): Promise<void> {
  if (activeHazardFlush) {
    return activeHazardFlush;
  }
  activeHazardFlush = (async () => {
    const queue = (await readJson<OutboxMutation[]>(HAZARD_QUEUE_KEY)) ?? [];
    if (queue.length === 0) return;

    const result = await flushOutboxQueue(queue, async (item) => {
      const res = await fetch(`${API_BASE_URL}/v1/hazards`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': item.idempotencyKey,
        },
        body: JSON.stringify({
          ...item.payload,
          idempotencyKey: item.idempotencyKey,
        }),
      });
      // 200/201 OK or 409 Conflict (already synced) both resolve cleanly without duplicating
      if (!res.ok && res.status !== 409) {
        throw new Error(`HTTP ${res.status}`);
      }
    });

    await writeJson(HAZARD_QUEUE_KEY, result.queue);
  })().finally(() => {
    activeHazardFlush = null;
  });
  return activeHazardFlush;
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
  const versionVector = await nextOutboxVectorClock();
  const mutation = createOutboxMutation({
    type: 'hazard_report',
    cityId: payload.cityId,
    payload: payload as unknown as Record<string, unknown>,
    versionVector,
  });

  try {
    const res = await fetch(`${API_BASE_URL}/v1/hazards`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': mutation.idempotencyKey,
      },
      body: JSON.stringify({
        ...payload,
        idempotencyKey: mutation.idempotencyKey,
        versionVector: mutation.versionVector,
      }),
    });
    if (res.ok) {
      return (await res.json()) as HazardReport;
    }
  } catch {
    // Queue locally in store-and-forward outbox for background sync when back online
  }

  const existing = (await readJson<OutboxMutation[]>(HAZARD_QUEUE_KEY)) ?? [];
  await writeJson(HAZARD_QUEUE_KEY, enqueueOutboxMutation(existing, mutation));

  return {
    ...payload,
    id: `haz-pending-${mutation.id.slice(0, 8)}`,
    status: 'reported',
    createdAtIso: mutation.createdAtIso,
  };
}

/** The registered vehicle a driver signs in with; its accessibility comes from the registry. */
export interface DriverVehicleInfo {
  vehicleId: string;
  plate: string;
  accessibilitySource: 'verified' | 'operator_declared' | 'unknown';
}

// Driver session token from the last sign-in; sent as a bearer token on driver-only calls.
let driverSessionToken: string | null = null;

export function clearDriverSession(): void {
  const token = driverSessionToken;
  driverSessionToken = null;
  // Tell the server so the token stops working immediately (best effort).
  if (token) {
    void fetch(`${API_BASE_URL}/v1/drivers/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: '{}',
    }).catch(() => undefined);
  }
}

function driverHeaders(): Record<string, string> {
  return driverSessionToken
    ? { 'Content-Type': 'application/json', Authorization: `Bearer ${driverSessionToken}` }
    : { 'Content-Type': 'application/json' };
}

export async function loginBusDriver(
  driverId: string,
  pin: string,
): Promise<{ driver?: RegisteredDriver; vehicle?: DriverVehicleInfo | null; error?: string }> {
  try {
    const res = await fetch(`${API_BASE_URL}/v1/drivers/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ driverId: driverId.trim(), pin: pin.trim() }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      driver?: RegisteredDriver;
      vehicle?: DriverVehicleInfo | null;
      sessionToken?: string;
      error?: string;
    };
    if (res.ok && body.driver) {
      driverSessionToken = body.sessionToken ?? null;
      return { driver: body.driver, vehicle: body.vehicle ?? null };
    }
    return { error: body.error ?? 'Invalid Driver ID or PIN' };
  } catch {
    return { error: 'Cannot reach transit server. Check connection.' };
  }
}

export async function changeDriverPin(
  currentPin: string,
  newPin: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${API_BASE_URL}/v1/drivers/change-pin`, {
      method: 'POST',
      headers: driverHeaders(),
      body: JSON.stringify({ currentPin, newPin }),
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: body.error ?? 'Could not change the PIN.' };
  } catch {
    return { ok: false, error: 'No connection. Try again when you are online.' };
  }
}

export async function postDriverPosition(
  update: DriverPositionUpdate,
): Promise<LiveBusMarker | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/v1/drivers/position`, {
      method: 'POST',
      headers: driverHeaders(),
      body: JSON.stringify(update),
    });
    if (res.ok) {
      const body = (await res.json()) as { driver?: LiveBusMarker };
      return body.driver ?? null;
    }
  } catch {
    // Offline or API unreachable
  }
  return null;
}

export async function sendDriverBoardingRequest(params: {
  cityId: string;
  driverId?: string;
  routeId?: string;
  stopId: string;
  stopName: string;
  profiles: AccessibilityProfile[];
  note?: string;
}): Promise<DriverBoardingRequest | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/v1/drivers/boarding-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (res.ok) {
      const body = (await res.json()) as { request?: DriverBoardingRequest; cancelToken?: string };
      if (!body.request) return null;
      return body.cancelToken ? { ...body.request, cancelToken: body.cancelToken } : body.request;
    }
  } catch {
    // Offline or API unreachable
  }
  return null;
}

export async function fetchDriverBoardingRequests(
  cityId: string,
  driverId?: string,
): Promise<DriverBoardingRequest[]> {
  try {
    const qs = new URLSearchParams({ cityId });
    if (driverId) qs.set('driverId', driverId);
    const res = await fetch(`${API_BASE_URL}/v1/drivers/boarding-requests?${qs.toString()}`);
    if (res.ok) {
      const body = (await res.json()) as { requests?: DriverBoardingRequest[] };
      return body.requests ?? [];
    }
  } catch {
    // Offline or API unreachable
  }
  return [];
}

export interface AssistantChatResponse {
  reply: string;
  source: 'ollama' | 'deterministic_fallback';
  /** Present when the server answered without the model (e.g. 'budget_exceeded', 'skip_llm'). */
  fallbackReason?: string;
  model?: string;
  toolNames?: string[];
  /** Structured answer: spokenSummary is empty for the deaf/hard-of-hearing profile. */
  agent?: {
    spokenSummary: string;
    visualCard: { title: string; subtitle: string; routeCode?: string; accessibilityStatus?: string };
    cognitiveSteps?: Array<{ stepNumber: number; title: string; instruction: string }>;
    activeAlerts: string[];
  };
  plan?: PlannedTrip | null;
  approachingBuses?: ApproachingBusNotice[];
  liveBuses?: LiveBusMarker[];
}

export async function askAssistantOnlineFirst(params: {
  cityId: string;
  message: string;
  profiles: AccessibilityProfile[];
  language: string;
  lat?: number;
  lon?: number;
  /** Ephemeral conversation id (no personal data) so follow-ups like "repeat" keep context. */
  sessionId?: string;
  /** Give up sooner than the default 30 s so route questions fall back to the local planner. */
  timeoutMs?: number;
}): Promise<AssistantChatResponse | null> {
  const { timeoutMs, ...body } = params;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs ?? 30_000);
  try {
    const res = await fetch(`${API_BASE_URL}/v1/assistant/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(body),
    });
    if (res.ok) {
      return (await res.json()) as AssistantChatResponse;
    }
  } catch {
    // Offline or timeout -> caller falls back to local deterministic planner
  } finally {
    clearTimeout(timer);
  }
  return null;
}

export interface ProactiveRerouteEvent {
  type: 'proactive_reroute';
  hazardId: string;
  category: string;
  stopId?: string;
  routeId?: string;
  response: {
    spokenSummary: string;
    visualCard: { title: string; subtitle: string; routeCode?: string };
    cognitiveSteps?: Array<{ stepNumber: number; title: string; instruction: string }>;
    activeAlerts: string[];
  };
  latencyMs: number;
}

export interface MissedBusRecoveryEvent {
  type: 'missed_bus_recovery';
  missedDriverId: string;
  routeCode: string;
  stopId: string;
  spokenSummary: string;
}

export function subscribeRiderApproachStream(params: {
  cityId: string;
  routeId?: string;
  stopId?: string;
  destination?: string;
  profile?: string;
  connectTimeoutMs?: number;
  onConnected?: () => void;
  onDriverPosition: (marker: LiveBusMarker) => void;
  onDriverOffline?: (payload: { driverId: string; cityId: string; routeId?: string }) => void;
  onCorridorHazard?: (hazard: HazardReport) => void;
  onProactiveReroute?: (event: ProactiveRerouteEvent) => void;
  onMissedBusRecovery?: (event: MissedBusRecoveryEvent) => void;
  onDisconnectFallback?: () => void;
}): () => void {
  const {
    cityId,
    routeId,
    stopId,
    destination,
    profile,
    connectTimeoutMs = 5000,
    onConnected,
    onDriverPosition,
    onDriverOffline,
    onCorridorHazard,
    onProactiveReroute,
    onMissedBusRecovery,
    onDisconnectFallback,
  } = params;
  let active = true;
  let attempt = 0;
  let lastEventId = '';
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = async () => {
    if (!active) return;
    controller = new AbortController();
    const connectTimer = setTimeout(() => {
      controller?.abort();
    }, connectTimeoutMs);
    try {
      const qs = new URLSearchParams({ cityId });
      if (routeId) qs.set('routeId', routeId);
      if (stopId) qs.set('stopId', stopId);
      if (destination) qs.set('destination', destination);
      if (profile) qs.set('profile', profile);
      // React Native's own fetch cannot stream; expo/fetch can, which the live stream needs.
      const res = await streamFetch(`${API_BASE_URL}/v1/rider/events?${qs.toString()}`, {
        headers: lastEventId ? { 'Last-Event-ID': lastEventId } : {},
        signal: controller.signal,
      });
      clearTimeout(connectTimer);
      if (!res.ok || !res.body) {
        throw new Error(`Rider SSE HTTP ${res.status}`);
      }
      attempt = 0;
      onConnected?.();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (active) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          let evtId = '';
          let evtName = '';
          let evtData = '';
          for (const line of frame.split('\n')) {
            if (line.startsWith('id:')) evtId = line.slice(3).trim();
            else if (line.startsWith('event:')) evtName = line.slice(6).trim();
            else if (line.startsWith('data:')) evtData = line.slice(5).trim();
          }
          if (evtId) lastEventId = evtId;
          if (!evtData) continue;
          try {
            if (evtName === 'driver_position') {
              onDriverPosition(JSON.parse(evtData) as LiveBusMarker);
            } else if (evtName === 'driver_offline') {
              onDriverOffline?.(
                JSON.parse(evtData) as { driverId: string; cityId: string; routeId?: string },
              );
            } else if (evtName === 'corridor_hazard') {
              onCorridorHazard?.(JSON.parse(evtData) as HazardReport);
            } else if (evtName === 'proactive_reroute') {
              onProactiveReroute?.(JSON.parse(evtData) as ProactiveRerouteEvent);
            } else if (evtName === 'missed_bus_recovery') {
              onMissedBusRecovery?.(JSON.parse(evtData) as MissedBusRecoveryEvent);
            }
          } catch {
            // ignore malformed frame
          }
        }
      }
    } catch {
      clearTimeout(connectTimer);
      // Disconnected or 5s timeout -> trigger local schedule interpolation fallback
    }

    if (!active) return;
    onDisconnectFallback?.();
    const delayMs = computeSseReconnectDelayMs(attempt++);
    retryTimer = setTimeout(() => {
      void connect();
    }, delayMs);
  };

  void connect();
  return () => {
    active = false;
    controller?.abort();
    if (retryTimer) clearTimeout(retryTimer);
  };
}

export async function fetchLiveDrivers(
  cityId: string,
  coords?: { lat: number; lon: number },
): Promise<LiveBusMarker[]> {
  try {
    const params = new URLSearchParams();
    if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lon)) {
      params.set('lat', String(coords.lat));
      params.set('lon', String(coords.lon));
    }
    const qs = params.toString();
    const res = await fetch(
      `${API_BASE_URL}/v1/cities/${encodeURIComponent(cityId)}/drivers${qs ? `?${qs}` : ''}`,
    );
    if (res.ok) {
      const body = (await res.json()) as { drivers?: LiveBusMarker[] };
      return body.drivers ?? [];
    }
  } catch {
    // Offline or API unreachable
  }
  return [];
}

export interface CaregiverShareBeaconResult {
  token: string;
  shareUrl: string;
  expiresAtIso: string;
  source: 'live' | 'offline_token';
}

export async function createCaregiverShareBeacon(params: {
  cityId: string;
  routeCode?: string;
  currentStopName: string;
  destinationName?: string;
  etaMinutes?: number;
  ttlMinutes?: number;
}): Promise<CaregiverShareBeaconResult> {
  try {
    const res = await fetch(`${API_BASE_URL}/v1/trips/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (res.ok) {
      const body = (await res.json()) as {
        token: string;
        sharePath: string;
        expiresAtIso: string;
      };
      return {
        token: body.token,
        shareUrl: `${API_BASE_URL}${body.sharePath}`,
        expiresAtIso: body.expiresAtIso,
        source: 'live',
      };
    }
  } catch {
    // Offline fallback: time-bounded local token without PII
  }
  const fallbackToken = `offline-${Date.now().toString(36)}`;
  return {
    token: fallbackToken,
    shareUrl: `${API_BASE_URL}/v1/trips/share/${fallbackToken}`,
    expiresAtIso: new Date(Date.now() + (params.ttlMinutes ?? 60) * 60_000).toISOString(),
    source: 'offline_token',
  };
}

export let lastLocationIssue = '';
export const getLocationIssue = (): string => lastLocationIssue;
export async function getDeviceCoordinates(): Promise<{ lat: number; lon: number } | null> {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: 4000, maximumAge: 60_000 },
      );
    });
  }
  try {
    const granted = await ensureLocationPermission();
    if (!granted) {
      lastLocationIssue = 'location permission is off';
      return null;
    }
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    lastLocationIssue = '';
    return { lat: pos.coords.latitude, lon: pos.coords.longitude };
  } catch (e) {
    lastLocationIssue = e instanceof Error ? e.message.slice(0, 80) : 'location failed';
    return null;
  }
}

export async function detectLocationAndCountryOfflineFirst(
  existingPacks: Record<string, CityPack> = SAMPLE_CITY_PACKS,
): Promise<{
  coords: { lat: number; lon: number };
  country: DetectedCountryInfo;
  pack: CityPack;
  matchedPreloaded: boolean;
} | null> {
  const coords = await getDeviceCoordinates();
  if (!coords) return null;

  let cityName: string | undefined;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${coords.lat}&lon=${coords.lon}`,
      { signal: ctrl.signal, headers: { Accept: 'application/json' } },
    );
    if (res.ok) {
      const geo = (await res.json()) as {
        address?: { city?: string; town?: string; village?: string; state?: string; country?: string };
      };
      cityName =
        geo.address?.city ?? geo.address?.town ?? geo.address?.village ?? geo.address?.state;
    }
  } catch {
    // Offline or reverse geocode timeout -> deterministic coordinate detection
  } finally {
    clearTimeout(timer);
  }

  const resolved = resolveCityOrGlobalPack({
    lat: coords.lat,
    lon: coords.lon,
    packs: existingPacks,
    cityName,
  });
  return {
    coords,
    country: resolved.country ?? detectCountryFromCoords(coords.lat, coords.lon),
    pack: resolved.pack,
    matchedPreloaded: resolved.matchedPreloaded,
  };
}

export async function searchAndResolveGlobalCity(
  query: string,
  existingPacks: Record<string, CityPack> = SAMPLE_CITY_PACKS,
): Promise<{
  coords: { lat: number; lon: number };
  country: DetectedCountryInfo;
  pack: CityPack;
} | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(trimmed)}`,
      { signal: ctrl.signal, headers: { Accept: 'application/json' } },
    );
    if (res.ok) {
      const items = (await res.json()) as Array<{ lat: string; lon: string; name?: string; display_name?: string }>;
      if (items[0]) {
        const lat = Number.parseFloat(items[0].lat);
        const lon = Number.parseFloat(items[0].lon);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          const label = items[0].name ?? items[0].display_name?.split(',')[0] ?? trimmed;
          const resolved = resolveCityOrGlobalPack({ lat, lon, packs: existingPacks, cityName: label });
          return { coords: { lat, lon }, country: resolved.country, pack: resolved.pack };
        }
      }
    }
  } catch {
    // Offline -> fall back to bundled world city directory
  } finally {
    clearTimeout(timer);
  }

  const localMatch = searchWorldCityDirectory(trimmed)[0];
  if (!localMatch) return null;
  const resolved = resolveCityOrGlobalPack({
    lat: localMatch.lat,
    lon: localMatch.lon,
    packs: existingPacks,
    cityName: localMatch.name,
  });
  return {
    coords: { lat: localMatch.lat, lon: localMatch.lon },
    country: resolved.country,
    pack: resolved.pack,
  };
}

/** Rider polls this to learn whether the driver has acknowledged the boarding request. */
export async function fetchBoardingRequestStatus(id: string): Promise<DriverBoardingRequest | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/v1/drivers/boarding-requests/${encodeURIComponent(id)}`);
    if (res.ok) return ((await res.json()) as { request?: DriverBoardingRequest }).request ?? null;
  } catch {
    // Offline or API unreachable
  }
  return null;
}

export async function cancelBoardingRequest(id: string, cancelToken: string): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE_URL}/v1/drivers/boarding-requests/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cancelToken }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function acknowledgeBoardingRequest(
  id: string,
  driverId: string,
  pin: string,
): Promise<DriverBoardingRequest | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/v1/drivers/boarding-requests/${encodeURIComponent(id)}/ack`, {
      method: 'POST',
      headers: driverHeaders(),
      body: JSON.stringify({ driverId, pin }),
    });
    if (res.ok) return ((await res.json()) as { request?: DriverBoardingRequest }).request ?? null;
  } catch {
    // Offline or API unreachable
  }
  return null;
}

// ---- Rider accounts (optional) ----
export interface RiderAccountInfo {
  riderId: string;
  name: string;
  phone: string;
  countryCode: string;
  profiles: string[];
  createdAtIso: string;
}
const RIDER_SESSION_KEY = 'im_rider_session_v1';
let riderSessionToken: string | null = null;

async function riderRequest(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ ok: boolean; rider?: RiderAccountInfo; error?: string; token?: string }> {
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(riderSessionToken ? { Authorization: `Bearer ${riderSessionToken}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as {
      rider?: RiderAccountInfo;
      error?: string;
      sessionToken?: string;
    };
    if (!res.ok) return { ok: false, error: data.error ?? 'Something went wrong.' };
    return { ok: true, rider: data.rider, token: data.sessionToken };
  } catch {
    return { ok: false, error: 'No connection. Try again when you are online.' };
  }
}

async function adoptRiderSession(r: { ok: boolean; rider?: RiderAccountInfo; token?: string }) {
  if (r.ok && r.token) {
    riderSessionToken = r.token;
    await writeJson(RIDER_SESSION_KEY, { token: r.token });
  }
}

export async function registerRider(name: string, phone: string, password: string, countryCode: string) {
  const r = await riderRequest('POST', '/v1/riders/register', { name, phone, password, countryCode });
  await adoptRiderSession(r);
  return r;
}

export async function loginRider(phone: string, password: string) {
  const r = await riderRequest('POST', '/v1/riders/login', { phone, password });
  await adoptRiderSession(r);
  return r;
}

/** Restores the saved session on app start; returns null when signed out or expired. */
export async function restoreRiderSession(): Promise<RiderAccountInfo | null> {
  const saved = await readJson<{ token: string }>(RIDER_SESSION_KEY);
  if (!saved?.token) return null;
  riderSessionToken = saved.token;
  const r = await riderRequest('GET', '/v1/riders/me');
  if (r.ok && r.rider) return r.rider;
  if (r.error === 'Sign in again.') await signOutRider();
  return null;
}

export async function saveRiderNeeds(profiles: string[]) {
  return riderRequest('PATCH', '/v1/riders/me', { profiles });
}

/** Permanently deletes the signed-in rider's account on the server. */
export async function deleteRiderAccount(password: string) {
  const r = await riderRequest('DELETE', '/v1/riders/me', { password });
  if (r.ok) await signOutRider();
  return r;
}

export async function signOutRider(): Promise<void> {
  riderSessionToken = null;
  await writeJson(RIDER_SESSION_KEY, null);
}

export interface InterpretedRequest {
  action:
    | 'plan_trip'
    | 'start_alerts'
    | 'request_ramp'
    | 'report_barrier'
    | 'share_trip'
    | 'switch_language'
    | 'cancel_trip'
    | 'where_am_i'
    | 'next_bus'
    | 'chat';
  destination?: string;
  origin?: string;
  language?: string;
  description?: string;
  say?: string;
}

/** Asks the language model what the rider meant when the rule-based parser did not understand. */
export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

/** Asks the voice agent to put verified facts into a natural reply that fits the conversation. */
export async function converseOnline(params: {
  message: string;
  facts: string;
  history?: ChatTurn[];
  context?: string;
  timeoutMs?: number;
}): Promise<string | null> {
  const { timeoutMs, ...body } = params;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs ?? 40_000);
  try {
    const res = await fetch(`${API_BASE_URL}/v1/assistant/converse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(body),
    });
    if (res.ok) return ((await res.json()) as { say?: string }).say ?? null;
  } catch {
    // Offline or slow: the caller speaks the plain facts instead.
  } finally {
    clearTimeout(timer);
  }
  return null;
}

export async function interpretRequestOnline(params: {
  cityId: string;
  message: string;
  hasPlan: boolean;
  history?: ChatTurn[];
  context?: string;
  timeoutMs?: number;
}): Promise<InterpretedRequest | null> {
  const { timeoutMs, ...body } = params;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs ?? 55_000);
  try {
    const res = await fetch(`${API_BASE_URL}/v1/assistant/interpret`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(body),
    });
    if (res.ok) return (await res.json()) as InterpretedRequest;
  } catch {
    // Offline or slow: the caller falls back to the plain help message.
  } finally {
    clearTimeout(timer);
  }
  return null;
}
