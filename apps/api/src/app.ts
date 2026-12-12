import { converse, interpretRequest, warmInterpreter } from './interpret.js';
import { translateStrings } from './i18nTranslate.js';
import { createVoiceProviderStore, synthesize } from './voiceProvider.js';
import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import {
  assessRouteAndFleet,
  buildEtaEstimate,
  calculateConcessionFare,
  CONCESSION_CONFIG,
  DriverLoginRequestSchema,
  DriverPositionUpdateSchema,
  EligibilityTierSchema,
  filterRoutesForProfiles,
  findNearbyStops,
  getRoutePatterns,
  findApproachingBusesForStop,
  GovernanceCountrySchema,
  GovernanceRoleSchema,
  HazardReportSchema,
  haversineMeters,
  INITIAL_SDG_METRICS,
  isHeadingTowardTarget,
  JourneyPreferenceSchema,
  paginateUssdPayload,
  parseTransitIntent,
  planAccessibleTrip,
  RegisterDriverRequestSchema,
  RegisterVehicleRequestSchema,
  resolveVehicleAccessibilitySource,
  SimulatedProvider,
  VehicleAccessibilityCapabilitiesSchema,
  StopAccessibilitySchema,
  TelemetryBatchRequestSchema,
  type AccessibilityProfile,
  type DriverBoardingRequest,
  type EligibilityTier,
  type GovernanceAdminUser,
  type GovernanceCountry,
  type HazardReport,
  type JourneyPreference,
  type LiveBusMarker,
  type RegisteredDriver,
  type RegisteredVehicle,
  resolveToolProfile,
} from '@inclusive-mobility/shared';
import {
  canPerformAdminAction,
  isCityAllowedForClaims,
  resolveAdminAuth,
  signAdminJwt,
  signDriverToken,
  verifyDriverToken,
  type AdminAction,
  type AdminAuthClaims,
} from './auth.js';
import {
  buildCountryOverviewList,
  buildRegionOverviewList,
  buildSubdivisionOverviewList,
  getCityScope,
  registerRegionPackIfMissing,
  rehydrateRegisteredCities,
  resolveNewCityCoordinates,
  searchPlacesWithinCountry,
} from './governance.js';
import { AutonomousAgentWatcher } from './agent/autonomousWatcher.js';
import { runOpenClawAgentLoop } from './agent/executor.js';
import type { OllamaPool } from './agent/ollamaPool.js';
import {
  AGENT_TOOL_DEFINITIONS,
  computeLiveBusesForRider,
  executeOpenClawTool,
  type ToolExecutionContext,
} from './agent/tools/index.js';
import { sanitizeAgentInput } from './agent/sanitizer.js';
import { CentralPolicyStore } from './policyStore.js';
import { getCityPack, loadApiState, saveApiState, type RiderAccount } from './store.js';
import {
  createTraceContext,
  getRecentTelemetrySpans,
  recordTelemetrySpan,
  summarizeTelemetryByTenant,
} from './telemetry.js';

export interface AppServerOptions {
  dataFilePath?: string;
  /** Snapshot loaded from Postgres at startup (replaces reading the JSON file). */
  initialSnapshot?: import('./store.js').OperationalStateSnapshot;
  /** Called with the snapshot after every change (Postgres write-behind). */
  onPersist?: (snapshot: import('./store.js').OperationalStateSnapshot) => void;
  adminToken?: string;
  adminJwtSecret?: string;
  adminPublicKeyPem?: string;
  adminJwksKeys?: Record<string, string | crypto.JsonWebKey>;
  adminJwtIssuer?: string;
  adminJwtAudience?: string;
  strictAdminJwt?: boolean;
  policyPublicKeys?: Record<string, string | crypto.KeyObject>;
  policyManifestPath?: string;
  ussdSessionTtlMs?: number;
  watcherPool?: OllamaPool;
  /** Ollama pool for the rider assistant (tests inject a mock; defaults to env-configured nodes). */
  assistantPool?: OllamaPool;
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, If-None-Match, Authorization, x-admin-token, Idempotency-Key, Last-Event-ID',
    'Access-Control-Expose-Headers': 'ETag',
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function cleanHistory(raw: unknown): Array<{ role: 'user' | 'assistant'; text: string }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const t of raw.slice(-10)) {
    const r = t as { role?: unknown; text?: unknown };
    if ((r.role === 'user' || r.role === 'assistant') && typeof r.text === 'string' && r.text.trim()) {
      out.push({ role: r.role, text: r.text.slice(0, 300) });
    }
  }
  return out;
}

export function createAppServer(options: AppServerOptions = {}) {
  const state = loadApiState(options.dataFilePath, options.initialSnapshot);
  rehydrateRegisteredCities(state);
  const loginFailures = new Map<string, { count: number; firstAt: number }>();
  const noteLoginFailure = (key: string): void => {
    const now = Date.now();
    const prev = loginFailures.get(key);
    if (!prev || now - prev.firstAt >= 15 * 60_000) loginFailures.set(key, { count: 1, firstAt: now });
    else prev.count += 1;
  };
  const isCityInScope = (claims: AdminAuthClaims, cityId: string): boolean => {
    const scope = getCityScope(state, cityId);
    return isCityAllowedForClaims(claims, cityId, scope.countryCode, scope.subdivisionId);
  };
  const publicDriver = (d: RegisteredDriver) => {
    const { pin: _pin, ...rest } = d;
    return rest;
  };
  const cityPackStore = state.cityPacks;
  const hazardStore = state.hazards;
  const requiredAdminToken = options.adminToken ?? process.env.IM_ADMIN_TOKEN;
  const adminJwtSecret = options.adminJwtSecret ?? process.env.IM_ADMIN_JWT_SECRET;
  const adminPublicKeyPem =
    options.adminPublicKeyPem ?? process.env.IM_ADMIN_PUBLIC_KEY_PEM;
  const adminJwksKeys =
    options.adminJwksKeys ??
    (process.env.IM_ADMIN_JWKS_JSON
      ? (JSON.parse(process.env.IM_ADMIN_JWKS_JSON) as Record<
          string,
          string | crypto.JsonWebKey
        >)
      : undefined);
  const adminJwtIssuer = options.adminJwtIssuer ?? process.env.IM_ADMIN_JWT_ISSUER;
  const adminJwtAudience =
    options.adminJwtAudience ?? process.env.IM_ADMIN_JWT_AUDIENCE;
  const strictAdminJwt =
    options.strictAdminJwt ??
    (process.env.IM_ADMIN_STRICT_JWT === '1' || process.env.NODE_ENV === 'production');
  const devSessionJwtSecret =
    !adminJwtSecret && !strictAdminJwt && process.env.NODE_ENV !== 'production'
      ? 'im-dev-session-secret'
      : undefined;
  const loginSigningSecret = adminJwtSecret ?? devSessionJwtSecret;
  const driverTokenSecret = loginSigningSecret ?? crypto.randomBytes(32).toString('hex');
  // Signed-out driver tokens are refused until they expire (held in memory; tokens last at most 12 hours).
  const revokedDriverTokens = new Map<string, number>();
  const verifyDriverSession = (token: string | undefined): string | null => {
    const now = Date.now();
    for (const [t, until] of revokedDriverTokens) if (until < now) revokedDriverTokens.delete(t);
    if (token && revokedDriverTokens.has(token)) return null;
    return verifyDriverToken(token, driverTokenSecret);
  };
  const bearerOf = (req: IncomingMessage): string | undefined => {
    const h = req.headers.authorization;
    return typeof h === 'string' && h.startsWith('Bearer ') ? h.slice(7).trim() : undefined;
  };
  const revokedKeyIds = new Set<string>();
  const revokedSubjects = new Set<string>();
  const centralPolicyStore = new CentralPolicyStore({
    publicKeysById:
      options.policyPublicKeys ??
      (process.env.IM_POLICY_PUBLIC_KEYS_JSON
        ? (JSON.parse(process.env.IM_POLICY_PUBLIC_KEYS_JSON) as Record<string, string>)
        : undefined),
    revokedKeyIds,
    manifestFilePath: options.policyManifestPath,
  });
  const liveDrivers = new Map<string, LiveBusMarker>();
  const sharedTripBeacons = new Map<
    string,
    {
      token: string;
      cityId: string;
      routeCode?: string;
      currentStopName: string;
      destinationName?: string;
      etaMinutes?: number;
      updatedAtIso: string;
      expiresAtIso: string;
    }
  >();
  const DRIVER_STALE_MS = 120_000;
  const USSD_SESSION_TTL_MS = options.ussdSessionTtlMs ?? 120_000;
  const ussdSessions = new Map<
    string,
    {
      cityId: string;
      step: 'MENU' | 'ENTER_DESTINATION' | 'ROUTE_PAGES';
      pages: string[];
      pageIdx: number;
      matchingRouteCodes: string[];
      approachingCount: number;
      nearestDistanceText: string | null;
      nearestEtaMinutes: number | null;
      lastActiveMs: number;
    }
  >();
  const processedOutboxKeys = new Set<string>();
  const driverBoardingRequests: DriverBoardingRequest[] = [];
  const boardingCancelTokens = new Map<string, string>();
  const sseClients = new Map<ServerResponse, AdminAuthClaims>();
  const riderSseClients = new Map<ServerResponse, { cityId: string; routeId?: string }>();
  const recentAdminEvents: Array<{
    id: number;
    event: string;
    cityId?: string;
    data: unknown;
  }> = [];
  let nextAdminEventId = 1;
  const isEventAllowedForAdmin = (
    claims: AdminAuthClaims,
    evtCityId: string | undefined,
  ): boolean => {
    if (!evtCityId) return claims.role === 'super_admin';
    return isCityInScope(claims, evtCityId);
  };
  const emitAdminEvent = (event: string, data: unknown) => {
    const evtCityId =
      data && typeof data === 'object' && typeof (data as { cityId?: unknown }).cityId === 'string'
        ? (data as { cityId: string }).cityId
        : undefined;
    const evt = { id: nextAdminEventId++, event, cityId: evtCityId, data };
    recentAdminEvents.push(evt);
    if (recentAdminEvents.length > 100) {
      recentAdminEvents.shift();
    }
    const frame = `id: ${evt.id}\nretry: 2000\nevent: ${evt.event}\ndata: ${JSON.stringify(evt.data)}\n\n`;
    for (const [client, clientClaims] of sseClients.entries()) {
      if (!isEventAllowedForAdmin(clientClaims, evtCityId)) continue;
      try {
        client.write(frame);
      } catch {
        sseClients.delete(client);
      }
    }
  };
  const recentRiderEvents: Array<{
    id: number;
    event:
      | 'driver_position'
      | 'driver_offline'
      | 'corridor_hazard'
      | 'proactive_reroute'
      | 'missed_bus_recovery'
      | 'boarding_ack';
    cityId: string;
    routeId?: string;
    data: unknown;
  }> = [];
  let nextRiderEventId = 1;
  const pushRiderEvent = (
    event:
      | 'driver_position'
      | 'driver_offline'
      | 'corridor_hazard'
      | 'proactive_reroute'
      | 'missed_bus_recovery'
      | 'boarding_ack',
    cityId: string,
    data: unknown,
    routeId?: string,
  ) => {
    const evt = { id: nextRiderEventId++, event, cityId, routeId, data };
    recentRiderEvents.push(evt);
    if (recentRiderEvents.length > 150) {
      recentRiderEvents.shift();
    }
    const frame = `id: ${evt.id}\nretry: 2000\nevent: ${evt.event}\ndata: ${JSON.stringify(evt.data)}\n\n`;
    for (const [client, filter] of riderSseClients.entries()) {
      if (filter.cityId !== cityId) continue;
      if (filter.routeId && routeId && filter.routeId !== routeId) continue;
      try {
        client.write(frame);
      } catch {
        riderSseClients.delete(client);
      }
    }
  };
  const autonomousWatcher = new AutonomousAgentWatcher({
    getCityPack: (cid) => getCityPack(state, cid),
    toolCtx: {
      getCityPack: (cid) => getCityPack(state, cid),
      liveDrivers,
      hazardStore,
      outboxQueue: [],
      sharedBeacons: sharedTripBeacons,
    },
    emitRiderEvent: (event, cid, data, rid) => {
      pushRiderEvent(event, cid, data, rid);
    },
    pool: options.watcherPool,
  });

  const emitRiderDriverEvent = (marker: LiveBusMarker) => {
    const payload: LiveBusMarker = {
      driverId: marker.driverId,
      cityId: marker.cityId,
      routeId: marker.routeId,
      routeCode: marker.routeCode,
      directionId: marker.directionId,
      headsign: marker.headsign,
      lat: marker.lat,
      lon: marker.lon,
      headingDeg: marker.headingDeg,
      speedKmh: marker.speedKmh,
      headingTowardRider: marker.headingTowardRider,
      updatedAtIso: marker.updatedAtIso,
      accessibility: marker.accessibility,
      accessibilitySource: marker.accessibilitySource,
      vehicleId: marker.vehicleId,
    };
    pushRiderEvent('driver_position', marker.cityId, payload, marker.routeId);
    void autonomousWatcher.onDriverPosition(payload);
  };
  const emitRiderHazardEvent = (hazard: HazardReport) => {
    pushRiderEvent('corridor_hazard', hazard.cityId, {
      id: hazard.id,
      cityId: hazard.cityId,
      stopId: hazard.stopId,
      category: hazard.category,
      description: hazard.description,
      status: hazard.status,
      createdAtIso: hazard.createdAtIso,
    });
    void autonomousWatcher.onCorridorHazard(hazard);
  };
  const paymentProvider = new SimulatedProvider();
  const agentOutboxQueue: ToolExecutionContext['outboxQueue'] = [];
  const buildAgentToolCtx = (extra: Partial<ToolExecutionContext> = {}): ToolExecutionContext => ({
    getCityPack: (cid) => getCityPack(state, cid),
    liveDrivers,
    hazardStore,
    outboxQueue: agentOutboxQueue,
    sharedBeacons: sharedTripBeacons,
    onHazardReported: (hazard) => {
      persist();
      emitAdminEvent('hazard_created', hazard);
      emitRiderHazardEvent(hazard);
    },
    ...extra,
  });
  const buildEtasForPack = (pack: NonNullable<ReturnType<typeof getCityPack>>) =>
    pack.routes.map((route) => {
      const stopId = getRoutePatterns(route)[0]?.stopIds[0] ?? route.stopIds[0];
      return buildEtaEstimate({ route, stopId, isDemo: Boolean(pack.city.demo) });
    });
  const crowdBeaconStore = new Map<
    string,
    { minutesAway: number; updatedAtMs: number }
  >();
  const persist = () => saveApiState(state, options.dataFilePath, options.onPersist);
  const voiceStore = createVoiceProviderStore(
    options.dataFilePath ? `${options.dataFilePath}.voice-provider.json` : undefined,
  );
  const localVoiceUrl = process.env.IM_VOICE_URL ?? 'http://localhost:4062';
  const ttsHits = new Map<string, { n: number; at: number }>();
  const authorizeAdmin = (
    req: IncomingMessage,
    res: ServerResponse,
    scope: { cityId?: string; action?: AdminAction } = {},
  ): AdminAuthClaims | null => {
    const hasExplicitToken = Boolean(
      req.headers['x-admin-token'] || req.headers.authorization,
    );
    const claims = resolveAdminAuth(req, {
      staticToken: requiredAdminToken,
      jwtSecret: adminJwtSecret ?? (hasExplicitToken ? devSessionJwtSecret : undefined),
      publicKeyPem: adminPublicKeyPem,
      jwksKeys: adminJwksKeys,
      expectedIssuer: adminJwtIssuer,
      expectedAudience: adminJwtAudience,
      strictJwtOnly: strictAdminJwt,
      revokedKeyIds,
      revokedSubjects,
    });
    if (!claims) {
      sendJson(res, 401, { error: 'Admin authorization required' });
      return null;
    }
    if (scope.action && !canPerformAdminAction(claims, scope.action)) {
      sendJson(res, 403, { error: `Role ${claims.role} cannot perform ${scope.action}` });
      return null;
    }
    if (scope.cityId) {
      getCityPack(state, scope.cityId);
      if (!isCityInScope(claims, scope.cityId)) {
        sendJson(res, 403, {
          error: `Jurisdiction access denied for city ${scope.cityId}`,
        });
        return null;
      }
    }
    return claims;
  };

  return http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, If-None-Match, Authorization, x-admin-token, Idempotency-Key, Last-Event-ID',
      });
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;

    if (req.method === 'GET' && path === '/v1/admin/voice-provider') {
      if (!req.headers.authorization && !req.headers['x-admin-token']) {
        sendJson(res, 401, { error: 'Sign in as Super Admin to manage API keys.' });
        return;
      }
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (claims.role !== 'super_admin') {
        sendJson(res, 403, { error: 'Super Admin role required.' });
        return;
      }
      sendJson(res, 200, voiceStore.view());
      return;
    }

    if (req.method === 'POST' && (path === '/v1/admin/voice-provider' || path === '/v1/admin/voice-provider/clear')) {
      if (!req.headers.authorization && !req.headers['x-admin-token']) {
        sendJson(res, 401, { error: 'Sign in as Super Admin to manage API keys.' });
        return;
      }
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (claims.role !== 'super_admin') {
        sendJson(res, 403, { error: 'Super Admin role required.' });
        return;
      }
      if (path.endsWith('/clear')) {
        voiceStore.clear(claims.sub ?? claims.role);
      } else {
        const body = (await readJsonBody(req)) as { provider?: unknown; apiKey?: unknown; voice?: unknown };
        const problem = voiceStore.set(body, claims.sub ?? claims.role);
        if (problem) {
          sendJson(res, 400, { error: problem });
          return;
        }
      }
      sendJson(res, 200, voiceStore.view());
      return;
    }

    if (req.method === 'POST' && path === '/v1/voice/tts') {
      const ip = req.socket.remoteAddress ?? 'unknown';
      const now = Date.now();
      const hit = ttsHits.get(ip);
      if (!hit || now - hit.at > 60_000) ttsHits.set(ip, { n: 1, at: now });
      else if (++hit.n > 60) {
        sendJson(res, 429, { error: 'Too many speech requests.' }, { 'Retry-After': '30' });
        return;
      }
      const body = (await readJsonBody(req)) as { text?: unknown };
      if (typeof body.text !== 'string' || !body.text.trim()) {
        sendJson(res, 400, { error: 'text is required' });
        return;
      }
      const audio = await synthesize(body.text, voiceStore.secret(), localVoiceUrl);
      if (!audio) {
        sendJson(res, 503, { error: 'Speech service unavailable.' });
        return;
      }
      res.writeHead(200, { 'Content-Type': audio.contentType, 'Access-Control-Allow-Origin': '*' });
      res.end(audio.body);
      return;
    }

    if (req.method === 'POST' && path === '/v1/assistant/interpret') {
      const body = (await readJsonBody(req)) as {
        cityId?: string;
        message?: string;
        hasPlan?: boolean;
        history?: unknown;
        context?: unknown;
      };
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      const pack = body.cityId ? getCityPack(state, body.cityId) : undefined;
      if (!message || !pack) {
        sendJson(res, 400, { error: 'cityId and message are required' });
        return;
      }
      const interpretation = await interpretRequest({
        message: sanitizeAgentInput(message).sanitizedText,
        stops: pack.stops.map((st) => st.name.split('(')[0].trim()),
        hasPlan: body.hasPlan === true,
        history: cleanHistory(body.history),
        context: typeof body.context === 'string' ? body.context : undefined,
      });
      sendJson(res, interpretation ? 200 : 503, interpretation ?? { error: 'interpreter unavailable' });
      return;
    }

    if (req.method === 'POST' && path === '/v1/assistant/converse') {
      const body = (await readJsonBody(req)) as {
        message?: string;
        facts?: string;
        history?: unknown;
        context?: unknown;
      };
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      const facts = typeof body.facts === 'string' ? body.facts.trim() : '';
      if (!message || !facts) {
        sendJson(res, 400, { error: 'message and facts are required' });
        return;
      }
      const say = await converse({
        message: sanitizeAgentInput(message).sanitizedText,
        facts,
        history: cleanHistory(body.history),
        context: typeof body.context === 'string' ? body.context : undefined,
      });
      sendJson(res, say ? 200 : 503, say ? { say } : { error: 'model unavailable' });
      return;
    }

    if (req.method === 'POST' && path === '/v1/i18n/translate') {
      const body = (await readJsonBody(req)) as { language?: unknown; strings?: unknown };
      const language = typeof body.language === 'string' ? body.language : '';
      const strings = Array.isArray(body.strings)
        ? body.strings.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 300).slice(0, 40)
        : [];
      if (!language || strings.length === 0) {
        sendJson(res, 400, { error: 'language and strings are required' });
        return;
      }
      const translations = await translateStrings(language, strings);
      if (!translations) {
        sendJson(res, 404, { error: 'Unsupported language' });
        return;
      }
      sendJson(res, 200, { language, machineTranslated: true, translations });
      return;
    }

    if (req.method === 'GET' && path === '/health') {
      sendJson(res, 200, { status: 'ok', service: 'inclusive-mobility-api' });
      return;
    }

    if (req.method === 'GET' && path === '/v1/policies/manifest') {
      const manifest = centralPolicyStore.getActiveManifest();
      const etag = centralPolicyStore.getManifestEtag();
      if (!manifest || !etag) {
        sendJson(res, 404, { error: 'No signed policy manifest published yet' });
        return;
      }
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, {
          ETag: etag,
          'Access-Control-Allow-Origin': '*',
        });
        res.end();
        return;
      }
      sendJson(res, 200, manifest, {
        ETag: etag,
        'Cache-Control': 'public, max-age=60',
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/admin/policies/manifest') {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (claims.role !== 'super_admin') {
        sendJson(res, 403, { error: 'Only super_admin can publish global policy manifests' });
        return;
      }
      const body = await readJsonBody(req);
      const published = centralPolicyStore.publishManifest(body);
      if (!published.ok) {
        sendJson(res, 400, { error: published.reason });
        return;
      }
      emitAdminEvent('policy_manifest_updated', {
        version: published.manifest.version,
        keyId: published.manifest.keyId,
      });
      sendJson(
        res,
        200,
        { manifest: published.manifest, etag: published.etag },
        { ETag: published.etag },
      );
      return;
    }

    if (req.method === 'POST' && path === '/v1/admin/security/revoke') {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (claims.role !== 'super_admin') {
        sendJson(res, 403, { error: 'Only super_admin can revoke keys or subjects' });
        return;
      }
      const body = (await readJsonBody(req)) as { keyId?: string; sub?: string };
      if (!body.keyId?.trim() && !body.sub?.trim()) {
        sendJson(res, 400, { error: 'Provide keyId or sub to revoke' });
        return;
      }
      if (body.keyId?.trim()) revokedKeyIds.add(body.keyId.trim());
      if (body.sub?.trim()) revokedSubjects.add(body.sub.trim());
      emitAdminEvent('security_key_revoked', {
        keyId: body.keyId?.trim() || undefined,
        sub: body.sub?.trim() || undefined,
      });
      sendJson(res, 200, {
        revokedKeyIds: Array.from(revokedKeyIds),
        revokedSubjects: Array.from(revokedSubjects),
      });
      return;
    }

    if (req.method === 'GET' && path === '/v1/cities') {
      const hasAdminAuth = Boolean(req.headers['x-admin-token'] || req.headers.authorization);
      if (hasAdminAuth) {
        const claims = authorizeAdmin(req, res);
        if (!claims) return;
        const scoped = Object.values(state.cityRegistry).filter((c) =>
          isCityInScope(claims, c.id),
        );
        sendJson(res, 200, scoped);
        return;
      }
      sendJson(res, 200, Object.values(state.cityRegistry));
      return;
    }

    if (req.method === 'POST' && path === '/v1/admin/login') {
      const body = (await readJsonBody(req)) as {
        userId?: string;
        pin?: string;
        email?: string;
        password?: string;
      };
      const email = body.email?.trim().toLowerCase() ?? '';
      const password = body.password ?? '';
      const uid = body.userId?.trim() ?? '';
      const pin = body.pin?.trim() ?? '';
      // Brute-force guard: 5 wrong attempts per account identifier lock it for 15 minutes.
      const attemptKey = (email || uid).toLowerCase();
      const attempts = loginFailures.get(attemptKey);
      if (attempts && attempts.count >= 5 && Date.now() - attempts.firstAt < 15 * 60_000) {
        res.setHeader('Retry-After', '900');
        sendJson(res, 429, { error: 'Too many failed sign-in attempts. Try again in 15 minutes.' });
        return;
      }
      let user;
      if (email || password) {
        if (!email || !password) {
          sendJson(res, 400, { error: 'Email and password are required.' });
          return;
        }
        // The password is the admin's existing secret; the email defaults to a
        // reserved-domain address derived from the user ID when none was set.
        user = state.adminUsers.find(
          (u) =>
            (u.email ?? `${u.userId.toLowerCase()}@admin.inclusive-mobility.example`).toLowerCase() === email &&
            u.pin === password &&
            u.active,
        );
        if (!user) {
          noteLoginFailure(attemptKey);
          sendJson(res, 401, { error: 'Email or password is not correct.' });
          return;
        }
      } else {
        if (!uid || !pin) {
          sendJson(res, 400, { error: 'User ID and PIN are required.' });
          return;
        }
        user = state.adminUsers.find(
          (u) => u.userId.toLowerCase() === uid.toLowerCase() && u.pin === pin && u.active,
        );
        if (!user) {
          noteLoginFailure(attemptKey);
          sendJson(res, 401, { error: 'Wrong ID or PIN, or the account is switched off.' });
          return;
        }
      }
      loginFailures.delete(attemptKey);
      if (!loginSigningSecret) {
        sendJson(res, 500, { error: 'JWT signing secret not configured.' });
        return;
      }
      const token = signAdminJwt(
        {
          sub: user.userId,
          role: user.role,
          allowedCountryCodes: user.allowedCountryCodes,
          allowedCityIds: user.allowedCityIds,
          allowedSubdivisionIds: user.allowedSubdivisionIds,
        },
        loginSigningSecret,
        8 * 3600,
      );
      sendJson(res, 200, {
        token,
        user: {
          userId: user.userId,
          name: user.name,
          organization: user.organization,
          role: user.role,
          allowedCountryCodes: user.allowedCountryCodes,
          allowedCityIds: user.allowedCityIds,
          allowedSubdivisionIds: user.allowedSubdivisionIds,
        },
      });
      return;
    }

    // Public, read-only aggregate for the marketing site. Only coarse inclusivity figures per
    // country are exposed: no authority names, user IDs, drivers or vehicle records.
    if (req.method === 'GET' && path === '/v1/public/benchmark') {
      const countries = buildCountryOverviewList(state)
        .filter((c) => c.status === 'active')
        .map((c) => ({
          countryCode: c.countryCode,
          countryName: c.countryName,
          registeredCityCount: c.registeredCityCount,
          totalStops: c.totalStops,
          verifiedStopsPct: c.verifiedStopsPct,
          registeredVehiclesCount: c.registeredVehiclesCount,
          accessibleVehiclesPct: c.accessibleVehiclesPct,
          inclusivityScore: c.inclusivityScore,
        }));
      sendJson(res, 200, { countries, generatedAtIso: new Date().toISOString() });
      return;
    }

    if (req.method === 'GET' && path === '/v1/admin/governance/countries') {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (claims.role !== 'super_admin' && claims.role !== 'country_admin') {
        sendJson(res, 403, { error: 'Country or Super Admin role required.' });
        return;
      }
      const countries =
        claims.role === 'super_admin'
          ? buildCountryOverviewList(state)
          : buildCountryOverviewList(state, claims.allowedCountryCodes ?? []);
      sendJson(res, 200, { countries });
      return;
    }

    if (req.method === 'POST' && path === '/v1/admin/governance/countries') {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (claims.role !== 'super_admin') {
        sendJson(res, 403, { error: 'Only Global Super Admin can register countries.' });
        return;
      }
      const body = (await readJsonBody(req)) as {
        countryCode?: string;
        countryName?: string;
        authorityName?: string;
        currency?: string;
        distanceUnit?: 'km' | 'miles';
        subdivisionLabel?: string;
        adminName?: string;
        adminUserId?: string;
        adminPin?: string;
      };
      const code = body.countryCode?.trim().toUpperCase() ?? '';
      const parsedCountry = GovernanceCountrySchema.safeParse({
        countryCode: code,
        countryName: body.countryName?.trim(),
        authorityName: body.authorityName?.trim(),
        currency: body.currency?.trim().toUpperCase() || 'USD',
        distanceUnit: body.distanceUnit === 'miles' ? 'miles' : 'km',
        subdivisionLabel: body.subdivisionLabel?.trim() || 'Region',
        status: 'active',
        registeredAtIso: new Date().toISOString(),
      });
      if (!parsedCountry.success) {
        sendJson(res, 400, { error: 'Invalid country registration payload.' });
        return;
      }
      if (state.registeredCountries.some((c) => c.countryCode.toUpperCase() === code)) {
        sendJson(res, 409, { error: `Country ${code} is already registered.` });
        return;
      }
      const country: GovernanceCountry = parsedCountry.data;
      state.registeredCountries.unshift(country);

      const userId = body.adminUserId?.trim().toUpperCase() || `${code}-ADMIN-01`;
      const adminUser: GovernanceAdminUser = {
        userId,
        name: body.adminName?.trim() || `${country.countryName} National Admin`,
        organization: country.authorityName,
        role: 'country_admin',
        pin: body.adminPin?.trim() || '4321',
        allowedCountryCodes: [country.countryCode],
        allowedCityIds: [],
        allowedSubdivisionIds: [],
        active: true,
        createdAtIso: new Date().toISOString(),
      };
      state.adminUsers.unshift(adminUser);
      persist();
      sendJson(res, 201, {
        country,
        adminUser: {
          userId: adminUser.userId,
          name: adminUser.name,
          role: adminUser.role,
          pin: adminUser.pin,
          allowedCountryCodes: adminUser.allowedCountryCodes,
        },
      });
      return;
    }

    const countryPatchMatch = path.match(/^\/v1\/admin\/governance\/countries\/([^/]+)$/);
    if (req.method === 'PATCH' && countryPatchMatch) {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (claims.role !== 'super_admin') {
        sendJson(res, 403, { error: 'Only Global Super Admin can update country status.' });
        return;
      }
      const code = decodeURIComponent(countryPatchMatch[1]).toUpperCase();
      const target = state.registeredCountries.find((c) => c.countryCode.toUpperCase() === code);
      if (!target) {
        sendJson(res, 404, { error: 'Country not found.' });
        return;
      }
      const body = (await readJsonBody(req)) as { status?: 'active' | 'suspended' };
      if (body.status === 'active' || body.status === 'suspended') {
        target.status = body.status;
        persist();
      }
      sendJson(res, 200, { country: target });
      return;
    }

    if (req.method === 'GET' && path === '/v1/admin/governance/country-places') {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (claims.role !== 'super_admin' && claims.role !== 'country_admin') {
        sendJson(res, 403, { error: 'Country or Super Admin role required.' });
        return;
      }
      const requestedCc = url.searchParams.get('countryCode')?.trim().toUpperCase();
      const effectiveCc =
        claims.role === 'country_admin'
          ? (claims.allowedCountryCodes?.[0] ?? '').toUpperCase()
          : requestedCc || (state.registeredCountries[0]?.countryCode ?? '');
      if (!effectiveCc) {
        sendJson(res, 400, { error: 'Country scope unavailable.' });
        return;
      }
      const q = url.searchParams.get('q') ?? '';
      const places = searchPlacesWithinCountry(effectiveCc, q);
      sendJson(res, 200, { countryCode: effectiveCc, places });
      return;
    }

    if (req.method === 'GET' && path === '/v1/admin/governance/regions') {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (
        claims.role !== 'super_admin' &&
        claims.role !== 'country_admin' &&
        claims.role !== 'region_admin'
      ) {
        sendJson(res, 403, { error: 'Country, Region or Super Admin role required.' });
        return;
      }
      const requestedCc = url.searchParams.get('countryCode')?.trim().toUpperCase();
      const effectiveCc =
        claims.role === 'super_admin'
          ? requestedCc || (state.registeredCountries[0]?.countryCode ?? '')
          : (claims.allowedCountryCodes?.[0] ?? '').toUpperCase();
      if (
        claims.role !== 'super_admin' &&
        requestedCc &&
        !claims.allowedCountryCodes?.includes(requestedCc)
      ) {
        sendJson(res, 403, { error: `Access denied for country ${requestedCc}.` });
        return;
      }
      const subdivisionFilter =
        claims.role === 'region_admin' ? claims.allowedSubdivisionIds ?? [] : undefined;
      const regions = buildRegionOverviewList(
        state,
        effectiveCc,
        subdivisionFilter ? { subdivisionIds: subdivisionFilter } : undefined,
      );
      const subdivisions = buildSubdivisionOverviewList(state, effectiveCc, subdivisionFilter);
      const visibleCityIds = new Set(regions.map((r) => r.cityId));
      const operators = state.adminUsers
        .filter(
          (u) =>
            (u.role === 'city_operator' || u.role === 'opd_auditor') &&
            u.allowedCountryCodes.includes(effectiveCc) &&
            (!subdivisionFilter || u.allowedCityIds.some((cid) => visibleCityIds.has(cid))),
        )
        .map((u) => ({
          userId: u.userId,
          name: u.name,
          organization: u.organization,
          role: u.role,
          allowedCityIds: u.allowedCityIds,
          active: u.active,
        }));
      const country = state.registeredCountries.find(
        (c) => c.countryCode.toUpperCase() === effectiveCc,
      );
      sendJson(res, 200, {
        countryCode: effectiveCc,
        subdivisionLabel: country?.subdivisionLabel ?? 'Region',
        subdivisions,
        regions,
        operators,
      });
      return;
    }

    if (req.method === 'GET' && path === '/v1/admin/governance/subdivisions') {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (
        claims.role !== 'super_admin' &&
        claims.role !== 'country_admin' &&
        claims.role !== 'region_admin'
      ) {
        sendJson(res, 403, { error: 'Country, Region or Super Admin role required.' });
        return;
      }
      const requestedCc = url.searchParams.get('countryCode')?.trim().toUpperCase();
      const effectiveCc =
        claims.role === 'super_admin'
          ? requestedCc || (state.registeredCountries[0]?.countryCode ?? '')
          : (claims.allowedCountryCodes?.[0] ?? '').toUpperCase();
      const subdivisions = buildSubdivisionOverviewList(
        state,
        effectiveCc,
        claims.role === 'region_admin' ? claims.allowedSubdivisionIds ?? [] : undefined,
      );
      const admins = state.adminUsers
        .filter(
          (u) =>
            u.role === 'region_admin' &&
            u.allowedCountryCodes.includes(effectiveCc) &&
            u.allowedSubdivisionIds.some((id) => subdivisions.some((d) => d.subdivisionId === id)),
        )
        .map((u) => ({
          userId: u.userId,
          name: u.name,
          organization: u.organization,
          allowedSubdivisionIds: u.allowedSubdivisionIds,
          active: u.active,
        }));
      const country = state.registeredCountries.find(
        (c) => c.countryCode.toUpperCase() === effectiveCc,
      );
      sendJson(res, 200, {
        countryCode: effectiveCc,
        subdivisionLabel: country?.subdivisionLabel ?? 'Region',
        subdivisions,
        admins,
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/admin/governance/subdivisions') {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (claims.role !== 'super_admin' && claims.role !== 'country_admin') {
        sendJson(res, 403, { error: 'Only Country Admin or Super Admin can create subdivisions.' });
        return;
      }
      const body = (await readJsonBody(req)) as {
        countryCode?: string;
        name?: string;
        subdivisionId?: string;
        adminName?: string;
        adminPin?: string;
        organization?: string;
      };
      const effectiveCc =
        claims.role === 'country_admin'
          ? (claims.allowedCountryCodes?.[0] ?? '').toUpperCase()
          : (body.countryCode?.trim().toUpperCase() ?? '');
      const country = state.registeredCountries.find(
        (c) => c.countryCode.toUpperCase() === effectiveCc,
      );
      if (!country) {
        sendJson(res, 404, { error: `Country ${effectiveCc || '(none)'} is not registered.` });
        return;
      }
      const name = body.name?.trim() ?? '';
      if (name.length < 2) {
        sendJson(res, 400, { error: `${country.subdivisionLabel ?? 'Region'} name is required.` });
        return;
      }
      const slug = name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 6) || 'SUB';
      const subdivisionId = (body.subdivisionId?.trim().toUpperCase() || `${effectiveCc}-${slug}`);
      if (state.subdivisions.some((d) => d.subdivisionId.toUpperCase() === subdivisionId)) {
        sendJson(res, 409, { error: `Subdivision ${subdivisionId} already exists.` });
        return;
      }
      const subdivision = {
        subdivisionId,
        countryCode: effectiveCc,
        name,
        status: 'active' as const,
        createdAtIso: new Date().toISOString(),
      };
      state.subdivisions.push(subdivision);
      let adminUserId = `${subdivisionId}-ADMIN-01`;
      for (let n = 2; state.adminUsers.some((u) => u.userId === adminUserId); n += 1) {
        adminUserId = `${subdivisionId}-ADMIN-${String(n).padStart(2, '0')}`;
      }
      const adminUser: GovernanceAdminUser = {
        userId: adminUserId,
        name: body.adminName?.trim() || `${name} ${country.subdivisionLabel ?? 'Region'} Admin`,
        organization: body.organization?.trim() || `${name} Transport Authority`,
        role: 'region_admin',
        pin: body.adminPin?.trim() || '4321',
        allowedCountryCodes: [effectiveCc],
        allowedCityIds: [],
        allowedSubdivisionIds: [subdivisionId],
        active: true,
        createdAtIso: new Date().toISOString(),
      };
      state.adminUsers.unshift(adminUser);
      persist();
      emitAdminEvent('subdivision_registered', { subdivisionId, countryCode: effectiveCc, name });
      sendJson(res, 201, {
        subdivision,
        adminUser: {
          userId: adminUser.userId,
          name: adminUser.name,
          role: adminUser.role,
          pin: adminUser.pin,
          allowedSubdivisionIds: adminUser.allowedSubdivisionIds,
        },
      });
      return;
    }

    const subdivisionPatchMatch = path.match(/^\/v1\/admin\/governance\/subdivisions\/([^/]+)$/);
    if (req.method === 'PATCH' && subdivisionPatchMatch) {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (claims.role !== 'super_admin' && claims.role !== 'country_admin') {
        sendJson(res, 403, { error: 'Only Country Admin or Super Admin can update subdivisions.' });
        return;
      }
      const id = decodeURIComponent(subdivisionPatchMatch[1]).toUpperCase();
      const target = state.subdivisions.find((d) => d.subdivisionId.toUpperCase() === id);
      if (!target) {
        sendJson(res, 404, { error: 'Subdivision not found.' });
        return;
      }
      if (claims.role === 'country_admin' && !claims.allowedCountryCodes?.includes(target.countryCode)) {
        sendJson(res, 403, { error: 'Cannot modify a subdivision in another country.' });
        return;
      }
      const body = (await readJsonBody(req)) as { status?: 'active' | 'suspended'; name?: string };
      if (body.status === 'active' || body.status === 'suspended') target.status = body.status;
      if (typeof body.name === 'string' && body.name.trim().length >= 2) target.name = body.name.trim();
      persist();
      sendJson(res, 200, { subdivision: target });
      return;
    }

    if (req.method === 'POST' && path === '/v1/admin/governance/regions') {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (
        claims.role !== 'super_admin' &&
        claims.role !== 'country_admin' &&
        claims.role !== 'region_admin'
      ) {
        sendJson(res, 403, {
          error: 'Only Country, Region or Super Admin can register cities.',
        });
        return;
      }
      const body = (await readJsonBody(req)) as {
        countryCode?: string;
        subdivisionId?: string;
        cityId?: string;
        cityName?: string;
        lat?: number;
        lon?: number;
        operatorName?: string;
        operatorRole?: 'city_operator' | 'opd_auditor';
        operatorPin?: string;
      };
      const effectiveCc =
        claims.role === 'super_admin'
          ? (body.countryCode?.trim().toUpperCase() ?? '')
          : (claims.allowedCountryCodes?.[0] ?? '').toUpperCase();
      const country = state.registeredCountries.find(
        (c) => c.countryCode.toUpperCase() === effectiveCc,
      );
      if (!country) {
        sendJson(res, 404, { error: `Country ${effectiveCc || '(none)'} is not registered.` });
        return;
      }
      if (country.status !== 'active') {
        sendJson(res, 409, { error: `Country ${effectiveCc} is suspended.` });
        return;
      }
      let subdivisionId = body.subdivisionId?.trim().toUpperCase() || undefined;
      if (claims.role === 'region_admin') {
        const own = claims.allowedSubdivisionIds ?? [];
        subdivisionId = subdivisionId ?? own[0];
        if (!subdivisionId || !own.includes(subdivisionId)) {
          sendJson(res, 403, { error: 'Region admins can only add cities to their own subdivision.' });
          return;
        }
      }
      if (subdivisionId) {
        const sub = state.subdivisions.find((d) => d.subdivisionId.toUpperCase() === subdivisionId);
        if (!sub || sub.countryCode.toUpperCase() !== effectiveCc) {
          sendJson(res, 400, { error: `Subdivision ${subdivisionId} does not belong to ${effectiveCc}.` });
          return;
        }
        subdivisionId = sub.subdivisionId;
      }
      const cityName = body.cityName?.trim();
      if (!cityName) {
        sendJson(res, 400, { error: 'City name is required.' });
        return;
      }
      const coords = resolveNewCityCoordinates({
        countryCode: effectiveCc,
        cityName,
        lat: body.lat,
        lon: body.lon,
      });
      if (!coords) {
        sendJson(res, 400, {
          error: `Coordinates required: ${cityName} is not in the place directory for ${effectiveCc}.`,
        });
        return;
      }
      const cityId =
        body.cityId?.trim() ||
        `${effectiveCc.toLowerCase()}-${cityName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;

      const cityConfig = registerRegionPackIfMissing(state, {
        cityId,
        cityName,
        country,
        lat: coords.lat,
        lon: coords.lon,
        subdivisionId,
      });

      const opRole = GovernanceRoleSchema.parse(body.operatorRole ?? 'city_operator');
      const userId = `${effectiveCc}-${cityName.slice(0, 5).toUpperCase().replace(/[^A-Z0-9]/g, '')}-OP${state.adminUsers.length + 1}`;
      const operator: GovernanceAdminUser = {
        userId,
        name: body.operatorName?.trim() || `${cityName} Transit Operator`,
        organization: `${cityName} Transit Authority`,
        role: opRole === 'opd_auditor' ? 'opd_auditor' : 'city_operator',
        pin: body.operatorPin?.trim() || '4321',
        allowedCountryCodes: [effectiveCc],
        allowedCityIds: [cityConfig.id],
        allowedSubdivisionIds: [],
        active: true,
        createdAtIso: new Date().toISOString(),
      };
      state.adminUsers.unshift(operator);
      persist();
      sendJson(res, 201, {
        city: cityConfig,
        coordinatesSource: coords.source,
        operator: {
          userId: operator.userId,
          name: operator.name,
          role: operator.role,
          pin: operator.pin,
          allowedCityIds: operator.allowedCityIds,
        },
      });
      return;
    }

    const regionOpPatchMatch = path.match(/^\/v1\/admin\/governance\/operators\/([^/]+)$/);
    if (req.method === 'PATCH' && regionOpPatchMatch) {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      if (
        claims.role !== 'super_admin' &&
        claims.role !== 'country_admin' &&
        claims.role !== 'region_admin'
      ) {
        sendJson(res, 403, { error: 'Country, Region or Super Admin role required.' });
        return;
      }
      const uid = decodeURIComponent(regionOpPatchMatch[1]);
      const target = state.adminUsers.find((u) => u.userId.toLowerCase() === uid.toLowerCase());
      if (!target) {
        sendJson(res, 404, { error: 'Operator not found.' });
        return;
      }
      if (
        claims.role === 'country_admin' &&
        !target.allowedCountryCodes.some((cc) => claims.allowedCountryCodes?.includes(cc))
      ) {
        sendJson(res, 403, { error: 'Cannot modify operator in another country.' });
        return;
      }
      if (
        claims.role === 'region_admin' &&
        (target.role === 'country_admin' ||
          target.role === 'super_admin' ||
          target.role === 'region_admin' ||
          !target.allowedCityIds.length ||
          !target.allowedCityIds.every((cid) => isCityInScope(claims, cid)))
      ) {
        sendJson(res, 403, { error: 'Cannot modify an account outside your subdivision.' });
        return;
      }
      const body = (await readJsonBody(req)) as { active?: boolean };
      if (typeof body.active === 'boolean') {
        target.active = body.active;
        persist();
      }
      sendJson(res, 200, { operator: target });
      return;
    }

    const cityMetaMatch = path.match(/^\/v1\/cities\/([^/]+)$/);
    if (req.method === 'GET' && cityMetaMatch) {
      const meta = state.cityRegistry[cityMetaMatch[1]];
      if (!meta) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      sendJson(res, 200, meta);
      return;
    }

    const packMatch = path.match(/^\/v1\/cities\/([^/]+)\/pack$/);
    if (req.method === 'GET' && packMatch) {
      const pack = getCityPack(state, packMatch[1]);
      if (!pack) {
        sendJson(res, 404, { error: 'City pack not found' });
        return;
      }
      const cityHazards = hazardStore.filter((h) => h.cityId === pack.city.id);
      // Audits change stop accessibility without changing the pack version, so fold them into the tag.
      const auditJson = JSON.stringify(state.stopAudits[pack.city.id] ?? {});
      let auditHash = 5381;
      for (let i = 0; i < auditJson.length; i += 1) {
        auditHash = ((auditHash * 33) ^ auditJson.charCodeAt(i)) >>> 0;
      }
      const etag = `"${pack.city.packVersion ?? pack.generatedAtIso}-${pack.stops.length}-${cityHazards.length}-${auditHash.toString(36)}"`;
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, {
          ETag: etag,
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'ETag',
        });
        res.end();
        return;
      }
      const isDemo = Boolean((pack.city as { demo?: boolean }).demo);
      const source = isDemo ? 'simulated' : 'scheduled_estimate';
      const stopQuality = isDemo
        ? 'Simulated demo stop profile; not a live municipal GIS feed.'
        : 'Static stop accessibility profile.';
      const routeQuality = isDemo
        ? 'Simulated demo route and headway; not a live agency feed.'
        : 'Static route schedule and headway.';

      sendJson(
        res,
        200,
        {
          ...pack,
          stops: pack.stops.map((s) => ({
            ...s,
            dataSource: s.dataSource ?? source,
            dataQuality: s.dataQuality ?? stopQuality,
          })),
          routes: pack.routes.map((r) => ({
            ...r,
            dataSource: r.dataSource ?? source,
            dataQuality: r.dataQuality ?? routeQuality,
          })),
          hazards: cityHazards,
        },
        {
          ETag: etag,
          'Cache-Control': 'public, max-age=300',
        },
      );
      return;
    }

    const stopAuditMatch = path.match(/^\/v1\/cities\/([^/]+)\/stops\/([^/]+)$/);
    if (req.method === 'PATCH' && stopAuditMatch) {
      if (!authorizeAdmin(req, res, { cityId: decodeURIComponent(stopAuditMatch[1]), action: 'audit_stop' })) {
        return;
      }
      const pack = getCityPack(state, stopAuditMatch[1]);
      const stop = pack?.stops.find((s) => s.id === stopAuditMatch[2]);
      if (!pack || !stop) {
        sendJson(res, 404, { error: 'Stop not found' });
        return;
      }
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const parsed = StopAccessibilitySchema.partial().safeParse(body);
      if (!parsed.success) {
        sendJson(res, 400, { error: parsed.error.flatten() });
        return;
      }
      stop.accessibility = { ...stop.accessibility, ...parsed.data };
      if (parsed.data.opdVerified) {
        const auditDate = new Date().toISOString().slice(0, 10);
        stop.accessibility.provenance = {
          ...(stop.accessibility.provenance ?? {}),
          wheelchairBoarding: {
            source: 'OPD Admin Portal',
            date: auditDate,
            confidence: 'high',
            audited: true,
          },
        };
      }
      const isDemo = Boolean((pack.city as { demo?: boolean }).demo);
      stop.dataSource = stop.dataSource ?? (isDemo ? 'simulated' : 'scheduled_estimate');
      stop.dataQuality =
        stop.dataQuality ??
        (isDemo
          ? 'Simulated demo stop profile updated via OPD audit.'
          : 'OPD-audited stop accessibility profile.');
      state.stopAudits[pack.city.id] = state.stopAudits[pack.city.id] ?? {};
      state.stopAudits[pack.city.id][stop.id] = stop.accessibility;
      persist();
      sendJson(res, 200, stop);
      return;
    }

    const beaconMatch = path.match(/^\/v1\/cities\/([^/]+)\/beacon$/);
    if (req.method === 'POST' && beaconMatch) {
      const pack = getCityPack(state, beaconMatch[1]);
      if (!pack) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      const body = (await readJsonBody(req)) as {
        routeId?: string;
        minutesAway?: number;
      };
      const route = pack.routes.find((r) => r.id === body.routeId);
      if (!route || typeof body.minutesAway !== 'number' || body.minutesAway < 0) {
        sendJson(res, 400, { error: 'Valid routeId and non-negative minutesAway required' });
        return;
      }
      crowdBeaconStore.set(`${pack.city.id}:${route.id}`, {
        minutesAway: body.minutesAway,
        updatedAtMs: Date.now(),
      });
      sendJson(res, 201, {
        cityId: pack.city.id,
        routeId: route.id,
        minutesAway: body.minutesAway,
      });
      return;
    }

    const etaMatch = path.match(/^\/v1\/cities\/([^/]+)\/eta$/);
    if (req.method === 'GET' && etaMatch) {
      const pack = getCityPack(state, etaMatch[1]);
      if (!pack) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      const profileParam = url.searchParams.get('profile') as AccessibilityProfile | null;
      const stopsById = new Map(pack.stops.map((s) => [s.id, s]));
      const routes = profileParam
        ? filterRoutesForProfiles(pack.routes, stopsById, [profileParam])
        : pack.routes;

      const isDemo = Boolean((pack.city as { demo?: boolean }).demo);
      const etas = routes.map((route) => {
        const beacon = crowdBeaconStore.get(`${pack.city.id}:${route.id}`);
        const freshBeaconMinutes =
          beacon && Date.now() - beacon.updatedAtMs < 15 * 60 * 1000
            ? beacon.minutesAway
            : undefined;
        // No live agency GTFS-RT feed is connected yet; never fabricate liveMinutes.
        const primaryStopId =
          getRoutePatterns(route)[0]?.stopIds[0] ?? route.stopIds[0];
        return buildEtaEstimate({
          route,
          stopId: primaryStopId,
          crowdMinutes: freshBeaconMinutes,
          isDemo,
        });
      });
      sendJson(res, 200, { cityId: pack.city.id, etas });
      return;
    }

    const nearbyMatch = path.match(/^\/v1\/cities\/([^/]+)\/nearby$/);
    if (req.method === 'GET' && nearbyMatch) {
      const pack = getCityPack(state, nearbyMatch[1]);
      if (!pack) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      const lat = Number(url.searchParams.get('lat'));
      const lon = Number(url.searchParams.get('lon'));
      const radius = Number(url.searchParams.get('radius') ?? '600');
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        sendJson(res, 400, { error: 'Valid numeric lat and lon query params required' });
        return;
      }
      const stops = findNearbyStops(
        pack,
        lat,
        lon,
        Number.isFinite(radius) && radius > 0 ? radius : 600,
      );
      sendJson(res, 200, { cityId: pack.city.id, stops });
      return;
    }

    const planMatch = path.match(/^\/v1\/cities\/([^/]+)\/plan$/);
    if (req.method === 'POST' && planMatch) {
      const pack = getCityPack(state, planMatch[1]);
      if (!pack) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      const body = (await readJsonBody(req)) as {
        profiles?: AccessibilityProfile[];
        originQuery?: string;
        destinationQuery?: string;
        originCoords?: { lat: number; lon: number };
        destCoords?: { lat: number; lon: number };
        preference?: string;
        maxWalkingMeters?: number;
      };
      const prefParsed = JourneyPreferenceSchema.safeParse(body.preference);
      const preference: JourneyPreference = prefParsed.success
        ? prefParsed.data
        : 'balanced';
      const cityPackWithLiveHazards = {
        ...pack,
        hazards: hazardStore.filter((h) => h.cityId === pack.city.id),
      };
      const plan = planAccessibleTrip({
        pack: cityPackWithLiveHazards,
        profiles: Array.isArray(body.profiles) ? body.profiles : [],
        originQuery: body.originQuery,
        destinationQuery: body.destinationQuery,
        originCoords: body.originCoords,
        destCoords: body.destCoords,
        preference,
        maxWalkingMeters: body.maxWalkingMeters,
      });
      sendJson(res, 200, { cityId: pack.city.id, preference, plan });
      return;
    }

    if (req.method === 'POST' && path === '/v1/voice/query') {
      const body = (await readJsonBody(req)) as {
        cityId?: string;
        text?: string;
      };
      const fallbackId = Object.keys(state.cityRegistry)[0] ?? '';
      const pack = getCityPack(state, body.cityId ?? fallbackId);
      if (!pack) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      const parsed = parseTransitIntent(body.text ?? '', pack.city.stopAliases);
      sendJson(res, 200, { cityId: pack.city.id, parsed });
      return;
    }

    if (req.method === 'GET' && path === '/v1/rider/events') {
      const cityId = url.searchParams.get('cityId')?.trim() || Object.keys(state.cityRegistry)[0] || '';
      const routeId = url.searchParams.get('routeId')?.trim() || undefined;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Last-Event-ID',
      });
      res.write('retry: 2000\n\n');

      const rawLastId =
        (typeof req.headers['last-event-id'] === 'string'
          ? req.headers['last-event-id']
          : url.searchParams.get('lastEventId')) ?? '';
      const lastId = Number.parseInt(rawLastId, 10);
      if (Number.isFinite(lastId)) {
        for (const evt of recentRiderEvents) {
          if (evt.id <= lastId) continue;
          if (evt.cityId !== cityId) continue;
          if (routeId && evt.routeId && evt.routeId !== routeId) continue;
          res.write(
            `id: ${evt.id}\nretry: 2000\nevent: ${evt.event}\ndata: ${JSON.stringify(evt.data)}\n\n`,
          );
        }
      } else {
        for (const drv of liveDrivers.values()) {
          if (drv.cityId !== cityId) continue;
          if (routeId && drv.routeId !== routeId) continue;
          res.write(`event: driver_position\ndata: ${JSON.stringify(drv)}\n\n`);
        }
      }

      const riderSessionId = `rider-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const stopId = url.searchParams.get('stopId') ?? undefined;
      const destinationQuery = url.searchParams.get('destination') ?? undefined;
      const rawProfile = url.searchParams.get('profile') ?? 'voice_first';
      const profile = (
        ['voice_first', 'visual_haptic', 'step_free', 'cognitive', 'simplified'].includes(rawProfile)
          ? rawProfile
          : 'voice_first'
      ) as AccessibilityProfile;

      riderSseClients.set(res, { cityId, routeId });
      autonomousWatcher.registerRiderTrip({
        sessionId: riderSessionId,
        cityId,
        routeId,
        stopId,
        destinationQuery,
        profile,
      });
      const heartbeat = setInterval(() => {
        try {
          res.write(': heartbeat\n\n');
        } catch {
          clearInterval(heartbeat);
          riderSseClients.delete(res);
          autonomousWatcher.unregisterRiderTrip(riderSessionId);
        }
      }, 20_000);
      req.on('close', () => {
        clearInterval(heartbeat);
        riderSseClients.delete(res);
        autonomousWatcher.unregisterRiderTrip(riderSessionId);
      });
      return;
    }

    if (req.method === 'GET' && path === '/v1/admin/events') {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers':
          'Content-Type, Last-Event-ID, Authorization, x-admin-token',
      });
      res.write('retry: 2000\n\n');

      const rawLastId =
        (typeof req.headers['last-event-id'] === 'string'
          ? req.headers['last-event-id']
          : url.searchParams.get('lastEventId')) ?? '';
      const lastId = Number.parseInt(rawLastId, 10);
      if (Number.isFinite(lastId)) {
        for (const evt of recentAdminEvents) {
          if (evt.id > lastId && isEventAllowedForAdmin(claims, evt.cityId)) {
            res.write(
              `id: ${evt.id}\nretry: 2000\nevent: ${evt.event}\ndata: ${JSON.stringify(evt.data)}\n\n`,
            );
          }
        }
      }

      sseClients.set(res, claims);
      const heartbeat = setInterval(() => {
        try {
          res.write(': heartbeat\n\n');
        } catch {
          clearInterval(heartbeat);
          sseClients.delete(res);
        }
      }, 20_000);
      req.on('close', () => {
        clearInterval(heartbeat);
        sseClients.delete(res);
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/hazards') {
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const headerKey = req.headers['idempotency-key'];
      const idempotencyKey =
        (typeof headerKey === 'string' ? headerKey.trim() : '') ||
        (typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '');

      if (idempotencyKey && processedOutboxKeys.has(idempotencyKey)) {
        sendJson(res, 409, {
          error: 'Duplicate idempotencyKey',
          idempotencyKey,
          duplicate: true,
        });
        return;
      }

      const parsed = HazardReportSchema.safeParse({
        ...body,
        id: `haz-${Date.now()}`,
        status: 'reported',
        createdAtIso: new Date().toISOString(),
      });
      if (!parsed.success) {
        sendJson(res, 400, { error: parsed.error.flatten() });
        return;
      }
      if (idempotencyKey) {
        processedOutboxKeys.add(idempotencyKey);
      }
      hazardStore.unshift(parsed.data);
      persist();
      emitAdminEvent('hazard_created', parsed.data);
      emitRiderHazardEvent(parsed.data);
      sendJson(res, 201, parsed.data);
      return;
    }

    const hazardPatchMatch = path.match(/^\/v1\/hazards\/([^/]+)$/);
    if (req.method === 'PATCH' && hazardPatchMatch) {
      const hazard = hazardStore.find((h) => h.id === hazardPatchMatch[1]);
      if (!authorizeAdmin(req, res, { cityId: hazard?.cityId, action: 'verify_hazard' })) {
        return;
      }
      if (!hazard) {
        sendJson(res, 404, { error: 'Hazard not found' });
        return;
      }
      const body = (await readJsonBody(req)) as { status?: HazardReport['status'] };
      if (
        body.status !== 'reported' &&
        body.status !== 'opd_verified' &&
        body.status !== 'resolved'
      ) {
        sendJson(res, 400, { error: 'Invalid hazard status' });
        return;
      }
      hazard.status = body.status;
      persist();
      emitAdminEvent('hazard_updated', hazard);
      emitRiderHazardEvent(hazard);
      sendJson(res, 200, hazard);
      return;
    }

    if (req.method === 'POST' && path === '/v1/sdg/trips') {
      state.extraAccessibleTrips += 1;
      persist();
      sendJson(res, 201, {
        sdg11AccessibleTripsCompleted:
          INITIAL_SDG_METRICS.sdg11AccessibleTripsCompleted +
          state.extraAccessibleTrips,
      });
      return;
    }

    if (req.method === 'GET' && path === '/v1/sdg/metrics') {
      const allStops = Object.values(cityPackStore).flatMap((p) => p.stops);
      const verifiedStops = allStops.filter((s) => s.accessibility.opdVerified).length;
      const verifiedPct =
        allStops.length > 0 ? Math.round((verifiedStops / allStops.length) * 100) : 0;
      const safetyRatedStops = allStops.filter(
        (s) => typeof s.accessibility.safetyRating === 'number',
      ).length;
      const safetyRatedPct =
        allStops.length > 0 ? Math.round((safetyRatedStops / allStops.length) * 100) : 0;

      sendJson(res, 200, {
        ...INITIAL_SDG_METRICS,
        sdg11VerifiedAccessibleStopsPct: verifiedPct,
        sdg5SafetyRatedStopsPct: safetyRatedPct,
        sdg11AccessibleTripsCompleted:
          INITIAL_SDG_METRICS.sdg11AccessibleTripsCompleted +
          state.extraAccessibleTrips,
        sdg9HazardsReported: hazardStore.length,
        sdg9HazardsResolved: hazardStore.filter((h) => h.status === 'resolved').length,
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/vouchers/issue') {
      const body = (await readJsonBody(req)) as {
        cityId?: string;
        riderId?: string;
        tier?: string;
        currency?: string;
        amount?: number;
        amountEtb?: number;
        monthlyCap?: number;
        monthlyCapEtb?: number;
      };
      if (!authorizeAdmin(req, res, { cityId: body.cityId, action: 'issue_voucher' })) {
        return;
      }
      const tierParsed = EligibilityTierSchema.safeParse(body.tier);
      const rawAmount = body.amount ?? body.amountEtb;
      const rawCap = body.monthlyCap ?? body.monthlyCapEtb;
      const cityPack = body.cityId ? getCityPack(state, body.cityId) : undefined;
      const currency = body.currency ?? cityPack?.city.currency ?? (body.amountEtb !== undefined ? 'ETB' : ''); // amountEtb is the legacy ETB-only field
      if (
        !currency ||
        !body.riderId?.trim() ||
        !tierParsed.success ||
        typeof rawAmount !== 'number' ||
        rawAmount <= 0
      ) {
        sendJson(res, 400, {
          error: 'Valid riderId, tier, and positive amount required',
        });
        return;
      }

      const riderId = body.riderId.trim();
      const tier = tierParsed.data;
      const credit = await paymentProvider.issueCredit({
        riderId,
        amount: rawAmount,
        amountEtb: rawAmount,
        currency,
      });
      if (!credit.ok) {
        sendJson(res, 400, { error: 'Payment provider rejected credit' });
        return;
      }

      const cityRule = cityPack?.city.concessionRules?.[tier];
      const existing = state.vouchers.find(
        (v) => v.riderId === riderId && v.tier === tier,
      );
      const nowIso = new Date().toISOString();
      const resolvedCap =
        typeof rawCap === 'number' && rawCap >= 0
          ? rawCap
          : cityRule?.monthlyCap === null
            ? null
            : (cityRule?.monthlyCap ?? CONCESSION_CONFIG[tier].monthlyCapEtb);
      const voucher = existing
        ? (() => {
            const nextBal = Math.round(((existing.balance ?? existing.balanceEtb) + rawAmount) * 100) / 100;
            existing.balance = nextBal;
            existing.balanceEtb = nextBal;
            if (typeof rawCap === 'number' && rawCap >= 0) {
              existing.monthlyCap = rawCap;
              existing.monthlyCapEtb = rawCap;
            }
            return existing;
          })()
        : {
            id: `vch-${Date.now()}`,
            riderId,
            tier,
            currency,
            balance: Math.round(rawAmount * 100) / 100,
            monthlyCap: resolvedCap,
            subsidyUsedThisMonth: 0,
            balanceEtb: Math.round(rawAmount * 100) / 100,
            monthlyCapEtb: resolvedCap ?? 0,
            subsidyUsedThisMonthEtb: 0,
            simulated: true as const,
            createdAtIso: nowIso,
          };

      if (!existing) {
        state.vouchers.unshift(voucher);
      }

      const roundedAmt = Math.round(rawAmount * 100) / 100;
      const entry = {
        id: `led-${Date.now()}`,
        voucherId: voucher.id,
        riderId,
        tier,
        currency: voucher.currency ?? currency,
        type: 'issue' as const,
        amount: roundedAmt,
        subsidy: 0,
        riderPaid: 0,
        amountEtb: roundedAmt,
        subsidyEtb: 0,
        riderPaidEtb: 0,
        provider: paymentProvider.name,
        simulated: true as const,
        createdAtIso: nowIso,
      };
      state.voucherLedger.unshift(entry);
      persist();
      sendJson(res, 201, { voucher, entry, simulated: true });
      return;
    }

    if (req.method === 'POST' && path === '/v1/vouchers/redeem') {
      if (!authorizeAdmin(req, res, { action: 'issue_voucher' })) {
        return;
      }
      const body = (await readJsonBody(req)) as {
        riderId?: string;
        baseFare?: number;
        baseFareEtb?: number;
        idempotencyKey?: string;
      };
      const headerKey = req.headers['idempotency-key'];
      const idempotencyKey =
        body.idempotencyKey?.trim() ||
        (typeof headerKey === 'string' ? headerKey.trim() : undefined);
      const rawBaseFare = body.baseFare ?? body.baseFareEtb;
      if (
        !body.riderId?.trim() ||
        typeof rawBaseFare !== 'number' ||
        rawBaseFare < 0
      ) {
        sendJson(res, 400, {
          error: 'Valid riderId and non-negative baseFare required',
        });
        return;
      }

      const riderId = body.riderId.trim();
      const voucher = state.vouchers.find((v) => v.riderId === riderId);
      if (!voucher) {
        sendJson(res, 404, { error: 'Voucher not found for riderId' });
        return;
      }

      if (idempotencyKey) {
        const existingEntry = state.voucherLedger.find(
          (e) =>
            e.type === 'redeem' &&
            e.riderId === riderId &&
            e.idempotencyKey === idempotencyKey,
        );
        if (existingEntry) {
          sendJson(res, 200, {
            voucher,
            entry: existingEntry,
            idempotentReplay: true,
            simulated: true,
          });
          return;
        }
      }

      const calc = calculateConcessionFare({
        baseFare: rawBaseFare,
        currency: voucher.currency ?? 'ETB',
        tier: voucher.tier,
        subsidyUsedThisMonth: voucher.subsidyUsedThisMonth ?? voucher.subsidyUsedThisMonthEtb,
        monthlyCapOverride: voucher.monthlyCap === null ? null : (voucher.monthlyCap ?? voucher.monthlyCapEtb),
      });

      const currentBal = voucher.balance ?? voucher.balanceEtb;
      if (currentBal < calc.subsidy) {
        sendJson(res, 400, { error: 'Insufficient voucher balance' });
        return;
      }

      await paymentProvider.settleFare({
        riderId,
        amount: calc.riderPays,
        amountEtb: calc.riderPaysEtb,
        currency: voucher.currency ?? 'ETB',
      });

      const nextBal = Math.round((currentBal - calc.subsidy) * 100) / 100;
      const nextUsed =
        Math.round(((voucher.subsidyUsedThisMonth ?? voucher.subsidyUsedThisMonthEtb) + calc.subsidy) * 100) / 100;
      voucher.balance = nextBal;
      voucher.balanceEtb = nextBal;
      voucher.subsidyUsedThisMonth = nextUsed;
      voucher.subsidyUsedThisMonthEtb = nextUsed;

      const entry = {
        id: `led-${Date.now()}`,
        voucherId: voucher.id,
        riderId,
        tier: voucher.tier,
        currency: voucher.currency ?? 'ETB',
        type: 'redeem' as const,
        amount: calc.baseFare,
        subsidy: calc.subsidy,
        riderPaid: calc.riderPays,
        amountEtb: calc.baseFareEtb,
        subsidyEtb: calc.subsidyEtb,
        riderPaidEtb: calc.riderPaysEtb,
        provider: paymentProvider.name,
        ...(idempotencyKey ? { idempotencyKey } : {}),
        simulated: true as const,
        createdAtIso: new Date().toISOString(),
      };
      state.voucherLedger.unshift(entry);
      persist();
      sendJson(res, 200, { voucher, calculation: calc, entry, simulated: true });
      return;
    }

    const balanceMatch = path.match(/^\/v1\/vouchers\/([^/]+)\/balance$/);
    if (req.method === 'GET' && balanceMatch) {
      const riderId = decodeURIComponent(balanceMatch[1]);
      const voucher = state.vouchers.find((v) => v.riderId === riderId);
      if (!voucher) {
        sendJson(res, 404, { error: 'Voucher not found' });
        return;
      }
      sendJson(res, 200, {
        voucher,
        capRemainingEtb: Math.max(
          0,
          Math.round((voucher.monthlyCapEtb - voucher.subsidyUsedThisMonthEtb) * 100) / 100,
        ),
        simulated: true,
      });
      return;
    }

    if (req.method === 'GET' && path === '/v1/vouchers') {
      const redemptions = state.voucherLedger.filter((e) => e.type === 'redeem');
      const totalSubsidy = redemptions.reduce((sum, e) => sum + (e.subsidy ?? e.subsidyEtb), 0);
      const uniqueRiders = new Set(state.vouchers.map((v) => v.riderId)).size;
      const subsidyCostPerTrip =
        redemptions.length > 0
          ? Math.round((totalSubsidy / redemptions.length) * 100) / 100
          : 0;
      const subsidyCostPerRiderPerMonth =
        uniqueRiders > 0
          ? Math.round((totalSubsidy / uniqueRiders) * 100) / 100
          : 0;

      sendJson(res, 200, {
        simulated: true,
        provider: paymentProvider.name,
        vouchers: state.vouchers,
        ledger: state.voucherLedger,
        metrics: {
          totalSubsidy: Math.round(totalSubsidy * 100) / 100,
          totalSubsidyEtb: Math.round(totalSubsidy * 100) / 100,
          totalRedeemedTrips: redemptions.length,
          subsidyCostPerTrip,
          subsidyCostPerTripEtb: subsidyCostPerTrip,
          subsidyCostPerRiderPerMonth,
          subsidyCostPerRiderPerMonthEtb: subsidyCostPerRiderPerMonth,
        },
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/ussd') {
      const body = (await readJsonBody(req)) as {
        cityId?: string;
        sessionId?: string;
        text?: string;
        input?: string;
        action?: 'menu' | 'balance' | 'fare' | 'route';
        riderId?: string;
        tier?: EligibilityTier;
        baseFare?: number;
        baseFareEtb?: number;
        originQuery?: string;
        destinationQuery?: string;
        profiles?: AccessibilityProfile[];
      };
      const fallbackId = Object.keys(state.cityRegistry)[0] ?? '';
      const pack = getCityPack(state, body.cityId ?? fallbackId);
      const cityCurrency = pack?.city.currency ?? 'USD';

      // Stateful 3GPP USSD session flow when sessionId is provided
      if (body.sessionId && pack) {
        const now = Date.now();
        const existing = ussdSessions.get(body.sessionId);
        let sessionRecovered = false;
        if (existing && now - existing.lastActiveMs > USSD_SESSION_TTL_MS) {
          ussdSessions.delete(body.sessionId);
          sessionRecovered = true;
        }
        const rawInput = String(body.input ?? body.text ?? '').trim();
        const activeSession = ussdSessions.get(body.sessionId);

        if (sessionRecovered || !activeSession || rawInput === '') {
          ussdSessions.set(body.sessionId, {
            cityId: pack.city.id,
            step: 'MENU',
            pages: [],
            pageIdx: 0,
            matchingRouteCodes: [],
            approachingCount: 0,
            nearestDistanceText: null,
            nearestEtaMinutes: null,
            lastActiveMs: now,
          });
          const prefix = sessionRecovered ? 'Session timed out. Restarting:\n' : '';
          sendJson(res, 200, {
            ussdResponse: `${prefix}CON ${pack.city.name} Transit\n1. Plan Accessible Route\n2. Voucher Balance\n3. Concession Fare`,
            step: 'MENU',
            sessionRecovered,
            simulated: true,
          });
          return;
        }

        activeSession.lastActiveMs = now;
        if (activeSession.step === 'MENU') {
          if (rawInput === '1') {
            activeSession.step = 'ENTER_DESTINATION';
            const demoDest = pack.city.demoRoutePresets?.[0]?.[1] ?? pack.stops[pack.stops.length - 1]?.name ?? 'Destination';
            sendJson(res, 200, {
              ussdResponse: `CON Enter destination stop (e.g. ${demoDest}):`,
              step: 'ENTER_DESTINATION',
              simulated: true,
            });
            return;
          }
          if (rawInput === '2') {
            const voucher = body.riderId
              ? state.vouchers.find((v) => v.riderId === body.riderId)
              : state.vouchers[0];
            const vCurr = voucher?.currency ?? cityCurrency;
            ussdSessions.delete(body.sessionId);
            sendJson(res, 200, {
              ussdResponse: voucher
                ? `END [Simulated payments] Rider ${voucher.riderId}: Balance ${voucher.balanceEtb} ${vCurr}`
                : 'END [Simulated payments] No voucher found.',
              step: 'END',
              simulated: true,
            });
            return;
          }
          if (rawInput === '3') {
            const baseFare = pack.routes[0]?.fareEstimateLocal ?? 10;
            const calc = calculateConcessionFare({
              baseFare,
              currency: cityCurrency,
              tier: 'person_with_disability',
              subsidyUsedThisMonth: 0,
            });
            ussdSessions.delete(body.sessionId);
            sendJson(res, 200, {
              ussdResponse: `END [Simulated payments] Base ${calc.baseFare} ${calc.currency} -> Pay ${calc.riderPays} ${calc.currency}`,
              step: 'END',
              simulated: true,
            });
            return;
          }
        }

        if (activeSession.step === 'ENTER_DESTINATION') {
          const cityDrivers = Array.from(liveDrivers.values()).filter(
            (d) => d.cityId === pack.city.id,
          );
          const assessment = assessRouteAndFleet({
            pack,
            profiles: body.profiles ?? ['simplified'],
            originQuery: body.originQuery ?? '',
            destinationQuery: rawInput,
            liveDrivers: cityDrivers,
          });
          // Ensure UCS-2 / GSM-7 3GPP pagination via paginateUssdPayload
          const fullText = `${assessment.spokenSummary}\n${assessment.ussdPages.join(' ')}`;
          const paginated = paginateUssdPayload(fullText, { includePageIndicator: true });
          const pages = paginated.pages.length > 0 ? paginated.pages : assessment.ussdPages;

          activeSession.step = 'ROUTE_PAGES';
          activeSession.pages = pages;
          activeSession.pageIdx = 0;
          activeSession.matchingRouteCodes = assessment.matchingRouteCodes;
          activeSession.approachingCount = assessment.approachingCount;
          activeSession.nearestDistanceText = assessment.nearestDistanceText;
          activeSession.nearestEtaMinutes = assessment.nearestEtaMinutes;

          const hasMore = pages.length > 1;
          sendJson(res, 200, {
            ussdResponse: hasMore ? `CON ${pages[0]}\n9. Next` : `END ${pages[0]}`,
            encoding: paginated.encoding,
            pageIndex: 0,
            totalPages: pages.length,
            pages,
            matchingRouteCodes: assessment.matchingRouteCodes,
            approachingCount: assessment.approachingCount,
            nearestDistanceText: assessment.nearestDistanceText,
            nearestEtaMinutes: assessment.nearestEtaMinutes,
            step: 'ROUTE_PAGES',
            simulated: true,
          });
          return;
        }

        if (activeSession.step === 'ROUTE_PAGES') {
          if (rawInput === '9' || rawInput.toLowerCase() === 'next') {
            const nextIdx = activeSession.pageIdx + 1;
            if (nextIdx < activeSession.pages.length) {
              activeSession.pageIdx = nextIdx;
              const hasMore = nextIdx + 1 < activeSession.pages.length;
              const pageBody = activeSession.pages[nextIdx];
              if (!hasMore) ussdSessions.delete(body.sessionId);
              sendJson(res, 200, {
                ussdResponse: hasMore ? `CON ${pageBody}\n9. Next` : `END ${pageBody}`,
                pageIndex: nextIdx,
                totalPages: activeSession.pages.length,
                step: hasMore ? 'ROUTE_PAGES' : 'END',
                simulated: true,
              });
              return;
            }
          }
          ussdSessions.delete(body.sessionId);
          sendJson(res, 200, {
            ussdResponse: 'END Thank you for using Inclusive Transit.',
            step: 'END',
            simulated: true,
          });
          return;
        }
      }
      if (body.action === 'route' && pack) {
        const cityDrivers = Array.from(liveDrivers.values()).filter(
          (d) => d.cityId === pack.city.id,
        );
        const assessment = assessRouteAndFleet({
          pack,
          profiles: body.profiles ?? ['simplified'],
          originQuery: body.originQuery ?? '',
          destinationQuery: body.destinationQuery ?? '',
          liveDrivers: cityDrivers,
        });
        sendJson(res, 200, {
          ussdResponse: assessment.ussdPages[0] ?? 'END No route found',
          pages: assessment.ussdPages,
          matchingRouteCodes: assessment.matchingRouteCodes,
          approachingCount: assessment.approachingCount,
          nearestDistanceText: assessment.nearestDistanceText,
          nearestEtaMinutes: assessment.nearestEtaMinutes,
          simulated: true,
        });
        return;
      }
      if (body.action === 'balance') {
        const voucher = body.riderId
          ? state.vouchers.find((v) => v.riderId === body.riderId)
          : undefined;
        const vCurr = voucher?.currency ?? cityCurrency;
        const ussdResponse = voucher
          ? `END [Simulated payments] Rider ${voucher.riderId} (${voucher.tier}): Balance ${voucher.balanceEtb} ${vCurr}, Monthly cap used ${voucher.subsidyUsedThisMonthEtb}/${voucher.monthlyCapEtb} ${vCurr}`
          : 'END [Simulated payments] No voucher found for this rider ID.';
        sendJson(res, 200, { ussdResponse, simulated: true });
        return;
      }

      if (body.action === 'fare') {
        const tier = EligibilityTierSchema.safeParse(body.tier).success
          ? (body.tier as EligibilityTier)
          : 'person_with_disability';
        const rawFare = body.baseFare ?? body.baseFareEtb;
        const baseFare = typeof rawFare === 'number' ? rawFare : (pack?.routes[0]?.fareEstimateLocal ?? 10);
        const cityRule = pack?.city.concessionRules?.[tier];
        const calc = calculateConcessionFare({
          baseFare,
          currency: cityCurrency,
          tier,
          subsidyUsedThisMonth: 0,
          discountPctOverride: cityRule?.discountPct,
          monthlyCapOverride: cityRule?.monthlyCap,
        });
        sendJson(res, 200, {
          ussdResponse: `END [Simulated payments] ${tier}: Base ${calc.baseFare} ${calc.currency} -> Rider pays ${calc.riderPays} ${calc.currency} (Subsidy ${calc.subsidy} ${calc.currency})`,
          simulated: true,
        });
        return;
      }

      const topRoute = pack?.routes[0];
      const text = topRoute
        ? `CON ${pack!.city.name} Transit\n1. ${topRoute.code}: ${topRoute.headwayMinutes}m headway (${topRoute.fareEstimateLocal} ${topRoute.currency})\n2. Voucher Balance\n3. Concession Fare Check`
        : 'END City not available';
      sendJson(res, 200, { ussdResponse: text, simulated: true });
      return;
    }

    if (req.method === 'POST' && path === '/v1/telemetry/batch') {
      const body = await readJsonBody(req);
      const parsed = TelemetryBatchRequestSchema.safeParse(body);
      if (!parsed.success) {
        sendJson(res, 400, {
          error: 'Invalid telemetry batch payload',
          details: parsed.error.flatten(),
        });
        return;
      }
      sendJson(res, 202, { accepted: parsed.data.events.length });
      return;
    }

    if (req.method === 'GET' && path === '/v1/telemetry/spans') {
      const filterCity = url.searchParams.get('cityId') ?? undefined;
      const spans = getRecentTelemetrySpans(filterCity);
      sendJson(res, 200, {
        samplingRate: 1.0,
        count: spans.length,
        spans,
      });
      return;
    }

    if (req.method === 'GET' && path === '/v1/admin/telemetry/summary') {
      const claims = authorizeAdmin(req, res);
      if (!claims) return;
      const cityIds = Object.keys(state.cityRegistry).filter((cid) =>
        isCityInScope(claims, cid),
      );
      const tenants = summarizeTelemetryByTenant({
        cityIds,
        activeProfilesFallback: INITIAL_SDG_METRICS.sdg10ActiveUsersByProfile,
        sseClientCount: sseClients.size + riderSseClients.size,
      });
      sendJson(res, 200, {
        samplingRate: 1.0,
        sseConnectedClients: sseClients.size + riderSseClients.size,
        piiIncluded: false,
        tenants,
      });
      return;
    }

    if (req.method === 'GET' && path === '/v1/agent/tools') {
      sendJson(res, 200, { tools: AGENT_TOOL_DEFINITIONS });
      return;
    }

    const agentToolMatch = path.match(/^\/v1\/agent\/tools\/([a-z_]+)$/);
    if (req.method === 'POST' && agentToolMatch) {
      const body = (await readJsonBody(req).catch(() => ({}))) as {
        cityId?: string;
        args?: Record<string, unknown>;
        lat?: number;
        lon?: number;
        profiles?: AccessibilityProfile[];
      };
      const toolName = agentToolMatch[1];
      const cityId = body.cityId?.trim();
      if (!cityId) {
        sendJson(res, 400, {
          ok: false,
          tool: toolName,
          error: 'validation_error',
          message: 'cityId is required',
        });
        return;
      }
      const pack = getCityPack(state, cityId);
      if (!pack) {
        sendJson(res, 404, {
          ok: false,
          tool: toolName,
          error: 'not_found',
          message: `CityPack "${cityId}" not found`,
        });
        return;
      }
      const hasGps = typeof body.lat === 'number' && typeof body.lon === 'number';
      const result = executeOpenClawTool(
        toolName,
        { ...(body.args ?? {}) },
        buildAgentToolCtx({
          tenantCityId: cityId,
          defaultProfile: body.profiles?.[0] ?? 'voice_first',
          etasByCity: new Map([[cityId, buildEtasForPack(pack)]]),
          ...(hasGps ? { rider: { lat: body.lat!, lon: body.lon! } } : {}),
        }),
      );
      const status = result.ok
        ? 200
        : result.error === 'not_found'
          ? 404
          : result.error === 'tenant_isolation_violation'
            ? 403
            : result.error === 'unknown_tool'
              ? 404
              : 400;
      sendJson(res, status, result);
      return;
    }

    if (req.method === 'POST' && path === '/v1/assistant/chat') {
      const reqStartMs = Date.now();
      const body = (await readJsonBody(req)) as {
        cityId?: string;
        message?: string;
        profiles?: AccessibilityProfile[];
        language?: string;
        lat?: number;
        lon?: number;
        sessionId?: string;
        skipLlm?: boolean;
      };
      const cityId = body.cityId?.trim();
      if (!cityId) {
        sendJson(res, 400, { error: 'cityId is required' });
        return;
      }
      const pack = getCityPack(state, cityId);
      if (!pack) {
        sendJson(res, 404, { error: 'CityPack not found' });
        return;
      }
      const rawMessage = body.message?.trim();
      if (!rawMessage) {
        sendJson(res, 400, { error: 'message is required' });
        return;
      }
      const { sanitizedText: message, piiRedacted, injectionStripped } = sanitizeAgentInput(rawMessage);
      const profiles: AccessibilityProfile[] =
        Array.isArray(body.profiles) && body.profiles.length > 0 ? body.profiles : ['voice_first'];
      const language = body.language ?? 'en';
      const hasGps =
        typeof body.lat === 'number' &&
        Number.isFinite(body.lat) &&
        typeof body.lon === 'number' &&
        Number.isFinite(body.lon);
      const etas = buildEtasForPack(pack);

      // One path for every client: the OpenClaw executor with the shared tool registry.
      // It falls back to a deterministic answer if Ollama is slow, down, or skipped.
      const run = await runOpenClawAgentLoop({
        pack,
        message,
        profiles,
        language,
        sessionId: body.sessionId?.trim() || undefined,
        skipLlm: body.skipLlm,
        pool: options.assistantPool,
        toolCtx: buildAgentToolCtx({
          tenantCityId: cityId,
          defaultProfile: resolveToolProfile(profiles),
          etasByCity: new Map([[cityId, etas]]),
          ...(hasGps ? { rider: { lat: body.lat!, lon: body.lon! } } : {}),
        }),
      });
      const agent = run.response;
      const usedFallback = agent.fallbackTriggered;

      // Map-friendly extras for the mobile app, derived from what the agent actually asked for.
      const routeCall = run.toolTrace.find((t) => t.tool === 'find_accessible_routes');
      const parsedIntent = parseTransitIntent(message, pack.city.stopAliases);
      const originQuery =
        typeof routeCall?.args.originQuery === 'string'
          ? routeCall.args.originQuery
          : parsedIntent.originQuery;
      const destinationQuery =
        typeof routeCall?.args.destinationQuery === 'string'
          ? routeCall.args.destinationQuery
          : parsedIntent.destinationQuery;
      const plan = planAccessibleTrip({ pack, profiles, originQuery, destinationQuery });
      const refStop = plan.stops.find((s) => s.lat !== null && s.lon !== null);
      const liveBuses = computeLiveBusesForRider(
        liveDrivers,
        cityId,
        hasGps ? body.lat : refStop?.lat ?? undefined,
        hasGps ? body.lon : refStop?.lon ?? undefined,
      );
      const approachingBuses = findApproachingBusesForStop({
        pack,
        originStopId: plan.stops[0]?.id,
        originQuery,
        destinationQuery,
        etas,
        profiles,
        limit: 4,
      });

      const traceId = createTraceContext().traceId;
      const reqEndMs = Date.now();
      recordTelemetrySpan({
        traceId,
        spanId: `${traceId.slice(0, 12)}-chat`,
        name: 'assistant.chat',
        startTimeMs: reqStartMs,
        endTimeMs: reqEndMs,
        durationMs: reqEndMs - reqStartMs,
        status: 'OK',
        attributes: {
          'tenant.city_id': cityId,
          'accessibility_profile': profiles[0] ?? 'voice_first',
          'accessibility.profiles': profiles.join(','),
          'routine_stage': plan.route ? 'route_assessed' : 'intent_parsed',
          'agent.source': usedFallback ? 'deterministic_fallback' : 'ollama',
          'agent.tool_turns': run.turnsUsed,
          'agent.tools_called': agent.toolCallsExecuted.join(','),
          'fallback_triggered': usedFallback,
          'fallback_reason': run.fallbackReason,
          'input.pii_redacted': piiRedacted,
          'input.injection_stripped': injectionStripped,
        },
      });

      sendJson(res, 200, {
        // Backwards-compatible fields used by the mobile client.
        reply: agent.spokenSummary || `${agent.visualCard.title}. ${agent.visualCard.subtitle}`,
        source: usedFallback ? 'deterministic_fallback' : 'ollama',
        ...(usedFallback ? { fallbackReason: run.fallbackReason } : {}),
        toolTurns: run.turnsUsed,
        toolNames: agent.toolCallsExecuted,
        plan,
        approachingBuses: approachingBuses.length > 0 ? approachingBuses : undefined,
        liveBuses: liveBuses.length > 0 ? liveBuses : undefined,
        // Full structured answer: spoken text (empty for deaf profile), card, steps, alerts.
        agent,
        traceId,
      });
      return;
    }

    if (req.method === 'GET' && path === '/v1/admin/drivers') {
      const filterCityId = url.searchParams.get('cityId') ?? undefined;
      const claims = authorizeAdmin(req, res, { cityId: filterCityId });
      if (!claims) return;
      const drivers = (
        filterCityId
          ? state.registeredDrivers.filter((d) => d.cityId === filterCityId)
          : state.registeredDrivers
      ).filter((d) => isCityInScope(claims, d.cityId));
      sendJson(res, 200, { drivers: drivers.map(publicDriver) });
      return;
    }

    if (req.method === 'GET' && path === '/v1/admin/vehicles') {
      const filterCityId = url.searchParams.get('cityId') ?? undefined;
      const claims = authorizeAdmin(req, res, { cityId: filterCityId });
      if (!claims) return;
      const vehicles = state.vehicles
        .filter((v) => !filterCityId || v.cityId === filterCityId)
        .filter((v) => isCityInScope(claims, v.cityId))
        .map((v) => ({
          ...v,
          accessibilitySource: resolveVehicleAccessibilitySource(v),
          assignedDriverIds: state.registeredDrivers
            .filter((d) => d.assignedVehicleId === v.vehicleId && d.active)
            .map((d) => d.driverId),
        }));
      sendJson(res, 200, { vehicles });
      return;
    }

    if (req.method === 'POST' && path === '/v1/admin/vehicles') {
      const parsed = RegisterVehicleRequestSchema.safeParse(await readJsonBody(req));
      if (!parsed.success) {
        sendJson(res, 400, {
          error: 'Invalid vehicle registration payload',
          details: parsed.error.flatten(),
        });
        return;
      }
      const data = parsed.data;
      if (!authorizeAdmin(req, res, { cityId: data.cityId, action: 'manage_vehicle' })) return;
      const scope = getCityScope(state, data.cityId);
      if (!state.cityRegistry[data.cityId] || !scope.countryCode) {
        sendJson(res, 404, { error: `City ${data.cityId} is not registered.` });
        return;
      }
      const plate = data.plate.trim().toUpperCase();
      if (
        state.vehicles.some(
          (v) => v.plate.toUpperCase() === plate && v.countryCode === scope.countryCode,
        )
      ) {
        sendJson(res, 409, { error: `Vehicle with plate ${plate} is already registered.` });
        return;
      }
      const prefix = `VEH-${scope.subdivisionId ?? scope.countryCode}`;
      const seq = state.vehicles.filter((v) => v.vehicleId.startsWith(prefix)).length + 1;
      const vehicle: RegisteredVehicle = {
        vehicleId: `${prefix}-${String(seq).padStart(3, '0')}`,
        plate,
        countryCode: scope.countryCode,
        subdivisionId: scope.subdivisionId,
        cityId: data.cityId,
        operatorName: data.operatorName?.trim() || undefined,
        capacity: data.capacity,
        accessibility: data.accessibility,
        active: true,
        createdAtIso: new Date().toISOString(),
      };
      state.vehicles.unshift(vehicle);
      persist();
      emitAdminEvent('vehicle_registered', { cityId: vehicle.cityId, vehicleId: vehicle.vehicleId });
      sendJson(res, 201, {
        vehicle: { ...vehicle, accessibilitySource: resolveVehicleAccessibilitySource(vehicle) },
      });
      return;
    }

    const vehicleVerifyMatch = path.match(/^\/v1\/admin\/vehicles\/([^/]+)\/verify$/);
    if (req.method === 'POST' && vehicleVerifyMatch) {
      const vehicleId = decodeURIComponent(vehicleVerifyMatch[1]);
      const vehicle = state.vehicles.find((v) => v.vehicleId.toLowerCase() === vehicleId.toLowerCase());
      const claims = authorizeAdmin(req, res, { cityId: vehicle?.cityId, action: 'verify_vehicle' });
      if (!claims) return;
      if (!vehicle) {
        sendJson(res, 404, { error: 'Vehicle not found' });
        return;
      }
      const body = (await readJsonBody(req)) as { verified?: boolean; note?: string };
      if (body.verified === false) {
        delete vehicle.verification;
      } else {
        vehicle.verification = {
          verifiedBy: claims.sub,
          verifiedAtIso: new Date().toISOString(),
          ...(body.note?.trim() ? { note: body.note.trim() } : {}),
        };
      }
      persist();
      emitAdminEvent('vehicle_verified', {
        cityId: vehicle.cityId,
        vehicleId: vehicle.vehicleId,
        verified: Boolean(vehicle.verification),
      });
      sendJson(res, 200, {
        vehicle: { ...vehicle, accessibilitySource: resolveVehicleAccessibilitySource(vehicle) },
      });
      return;
    }

    const vehiclePatchMatch = path.match(/^\/v1\/admin\/vehicles\/([^/]+)$/);
    if (req.method === 'PATCH' && vehiclePatchMatch) {
      const vehicleId = decodeURIComponent(vehiclePatchMatch[1]);
      const vehicle = state.vehicles.find((v) => v.vehicleId.toLowerCase() === vehicleId.toLowerCase());
      if (!authorizeAdmin(req, res, { cityId: vehicle?.cityId, action: 'manage_vehicle' })) return;
      if (!vehicle) {
        sendJson(res, 404, { error: 'Vehicle not found' });
        return;
      }
      const body = (await readJsonBody(req)) as {
        active?: boolean;
        operatorName?: string;
        capacity?: number;
        accessibility?: unknown;
      };
      if (typeof body.active === 'boolean') vehicle.active = body.active;
      if (typeof body.operatorName === 'string') vehicle.operatorName = body.operatorName.trim() || undefined;
      if (typeof body.capacity === 'number' && body.capacity > 0) vehicle.capacity = Math.round(body.capacity);
      if (body.accessibility !== undefined) {
        const acc = VehicleAccessibilityCapabilitiesSchema.safeParse({
          ...vehicle.accessibility,
          ...(body.accessibility as object),
        });
        if (!acc.success) {
          sendJson(res, 400, { error: 'Invalid accessibility capabilities' });
          return;
        }
        if (JSON.stringify(acc.data) !== JSON.stringify(vehicle.accessibility)) {
          vehicle.accessibility = acc.data;
          // Declared features changed: previous on-site verification no longer applies.
          delete vehicle.verification;
        }
      }
      persist();
      sendJson(res, 200, {
        vehicle: { ...vehicle, accessibilitySource: resolveVehicleAccessibilitySource(vehicle) },
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/admin/drivers') {
      const body = await readJsonBody(req);
      const parsed = RegisterDriverRequestSchema.safeParse(body);
      if (!parsed.success) {
        sendJson(res, 400, {
          error: 'Invalid driver registration payload',
          details: parsed.error.flatten(),
        });
        return;
      }
      const data = parsed.data;
      if (!authorizeAdmin(req, res, { cityId: data.cityId, action: 'manage_driver' })) {
        return;
      }
      const scope = getCityScope(state, data.cityId);
      if (!state.cityRegistry[data.cityId]) {
        sendJson(res, 404, { error: `City ${data.cityId} is not registered.` });
        return;
      }
      const country = state.registeredCountries.find(
        (c) => c.countryCode.toUpperCase() === scope.countryCode,
      );
      if (scope.countryCode && country?.status === 'suspended') {
        sendJson(res, 409, { error: `Country ${scope.countryCode} is suspended.` });
        return;
      }
      let vehicle: RegisteredVehicle | undefined;
      if (data.assignedVehicleId) {
        vehicle = state.vehicles.find(
          (v) => v.vehicleId.toLowerCase() === data.assignedVehicleId!.trim().toLowerCase(),
        );
        if (!vehicle || vehicle.cityId !== data.cityId || !vehicle.active) {
          sendJson(res, 400, { error: `Vehicle ${data.assignedVehicleId} is not an active vehicle in ${data.cityId}.` });
          return;
        }
      }
      let nextNum = 101 + state.registeredDrivers.length;
      while (state.registeredDrivers.some((d) => d.driverId === `DRV-${nextNum}`)) nextNum += 1;
      const driverId = `DRV-${nextNum}`;
      const pin = data.pin?.trim() || String(Math.floor(1000 + Math.random() * 9000));
      const driver: RegisteredDriver = {
        driverId,
        name: data.name.trim(),
        phone: data.phone?.trim() || undefined,
        vehiclePlate: vehicle?.plate ?? (data.vehiclePlate?.trim() || undefined),
        cityId: data.cityId,
        countryCode: scope.countryCode,
        subdivisionId: scope.subdivisionId,
        assignedRouteId: data.assignedRouteId?.trim() || undefined,
        assignedVehicleId: vehicle?.vehicleId,
        pin,
        active: true,
        createdAtIso: new Date().toISOString(),
      };
      state.registeredDrivers.unshift(driver);
      persist();
      // PIN is returned once, at registration, so the admin can hand it to the driver.
      sendJson(res, 201, { driver });
      return;
    }

    const adminDriverPatchMatch = path.match(/^\/v1\/admin\/drivers\/([^/]+)$/);
    if (req.method === 'PATCH' && adminDriverPatchMatch) {
      const driverId = decodeURIComponent(adminDriverPatchMatch[1]);
      const found = state.registeredDrivers.find(
        (d) => d.driverId.toLowerCase() === driverId.toLowerCase(),
      );
      if (!authorizeAdmin(req, res, { cityId: found?.cityId, action: 'manage_driver' })) {
        return;
      }
      if (!found) {
        sendJson(res, 404, { error: 'Registered driver not found' });
        return;
      }
      const body = (await readJsonBody(req)) as {
        active?: boolean;
        assignedRouteId?: string;
        assignedVehicleId?: string;
      };
      if (typeof body.active === 'boolean') {
        found.active = body.active;
        if (!found.active) {
          liveDrivers.delete(found.driverId);
        }
      }
      if (typeof body.assignedRouteId === 'string') {
        found.assignedRouteId = body.assignedRouteId || undefined;
      }
      if (typeof body.assignedVehicleId === 'string') {
        if (!body.assignedVehicleId) {
          found.assignedVehicleId = undefined;
        } else {
          const vehicle = state.vehicles.find(
            (v) => v.vehicleId.toLowerCase() === body.assignedVehicleId!.toLowerCase(),
          );
          if (!vehicle || vehicle.cityId !== found.cityId || !vehicle.active) {
            sendJson(res, 400, { error: `Vehicle ${body.assignedVehicleId} is not an active vehicle in ${found.cityId}.` });
            return;
          }
          found.assignedVehicleId = vehicle.vehicleId;
          found.vehiclePlate = vehicle.plate;
        }
      }
      persist();
      sendJson(res, 200, { driver: publicDriver(found) });
      return;
    }

    if (req.method === 'POST' && path === '/v1/drivers/login') {
      const body = await readJsonBody(req);
      const parsed = DriverLoginRequestSchema.safeParse(body);
      if (!parsed.success) {
        sendJson(res, 400, { error: 'Driver ID and PIN are required' });
        return;
      }
      const idNorm = parsed.data.driverId.trim().toLowerCase();
      const pinNorm = parsed.data.pin.trim();
      const driver = state.registeredDrivers.find(
        (d) => d.driverId.toLowerCase() === idNorm && d.pin === pinNorm && d.active,
      );
      if (!driver) {
        sendJson(res, 401, {
          error: 'Invalid Driver ID, PIN, or inactive driver account',
        });
        return;
      }
      const vehicle = driver.assignedVehicleId
        ? state.vehicles.find((v) => v.vehicleId === driver.assignedVehicleId)
        : undefined;
      sendJson(res, 200, {
        driver: publicDriver(driver),
        sessionToken: signDriverToken(driver.driverId, driverTokenSecret),
        vehicle: vehicle
          ? { ...vehicle, accessibilitySource: resolveVehicleAccessibilitySource(vehicle) }
          : null,
      });
      return;
    }

    // ---- Rider accounts: optional sign-in for a personal, verified profile ----
    const riderTokenSecret = `${driverTokenSecret}:rider`;
    const hashRiderPassword = (password: string, salt: string): string =>
      crypto.scryptSync(password, salt, 32).toString('hex');
    const publicRider = (r: RiderAccount) => ({
      riderId: r.riderId,
      name: r.name,
      phone: r.phone,
      countryCode: r.countryCode,
      profiles: r.profiles,
      createdAtIso: r.createdAtIso,
    });
    const riderFromRequest = (): RiderAccount | null => {
      const id = verifyDriverToken(bearerOf(req), riderTokenSecret);
      return id ? (state.riders.find((r) => r.riderId === id) ?? null) : null;
    };
    const tooManyAttempts = (key: string, max: number): boolean => {
      const f = loginFailures.get(key);
      return !!f && f.count >= max && Date.now() - f.firstAt < 15 * 60_000;
    };
    if (req.method === 'POST' && path === '/v1/riders/register') {
      const ipKey = `rider-register:${req.socket.remoteAddress ?? 'unknown'}`;
      if (tooManyAttempts(ipKey, 20)) {
        sendJson(res, 429, { error: 'Too many sign-ups from this connection. Try again in a few minutes.' });
        return;
      }
      noteLoginFailure(ipKey);
      const body = (await readJsonBody(req)) as { name?: string; phone?: string; password?: string; countryCode?: string };
      const countryCode = (body.countryCode ?? '').trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(countryCode)) {
        sendJson(res, 400, { error: 'Choose your country.' });
        return;
      }
      const name = (body.name ?? '').trim();
      const phone = (body.phone ?? '').replace(/[\s-]/g, '');
      const password = body.password ?? '';
      if (name.length < 2 || name.length > 80) {
        sendJson(res, 400, { error: 'Enter your name.' });
        return;
      }
      if (!/^\+?\d{7,15}$/.test(phone)) {
        sendJson(res, 400, { error: 'Enter a phone number with 7 to 15 digits.' });
        return;
      }
      if (password.length < 6 || password.length > 100) {
        sendJson(res, 400, { error: 'The password needs at least 6 characters.' });
        return;
      }
      if (state.riders.some((r) => r.phone === phone)) {
        sendJson(res, 409, { error: 'This phone number already has an account. Sign in instead.' });
        return;
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const rider: RiderAccount = {
        riderId: `RDR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        name,
        phone,
        countryCode,
        passwordHash: hashRiderPassword(password, salt),
        salt,
        profiles: [],
        createdAtIso: new Date().toISOString(),
      };
      state.riders.push(rider);
      persist();
      sendJson(res, 201, { rider: publicRider(rider), sessionToken: signDriverToken(rider.riderId, riderTokenSecret) });
      return;
    }
    if (req.method === 'POST' && path === '/v1/riders/login') {
      const body = (await readJsonBody(req)) as { phone?: string; password?: string };
      const phone = (body.phone ?? '').replace(/[\s-]/g, '');
      const attemptKey = `rider-login:${phone}`;
      if (tooManyAttempts(attemptKey, 5)) {
        sendJson(res, 429, { error: 'Too many wrong attempts. Try again in 15 minutes.' });
        return;
      }
      const rider = state.riders.find((r) => r.phone === phone);
      const ok =
        rider &&
        crypto.timingSafeEqual(
          Buffer.from(hashRiderPassword(body.password ?? '', rider.salt)),
          Buffer.from(rider.passwordHash),
        );
      if (!rider || !ok) {
        noteLoginFailure(attemptKey);
        sendJson(res, 401, { error: 'Wrong phone number or password.' });
        return;
      }
      loginFailures.delete(attemptKey);
      sendJson(res, 200, { rider: publicRider(rider), sessionToken: signDriverToken(rider.riderId, riderTokenSecret) });
      return;
    }
    if (path === '/v1/riders/me' && req.method === 'DELETE') {
      const rider = riderFromRequest();
      if (!rider) {
        sendJson(res, 401, { error: 'Sign in again.' });
        return;
      }
      const body = (await readJsonBody(req)) as { password?: string };
      const okPassword = (() => {
        try {
          return crypto.timingSafeEqual(
            Buffer.from(hashRiderPassword(body.password ?? '', rider.salt)),
            Buffer.from(rider.passwordHash),
          );
        } catch {
          return false;
        }
      })();
      if (!okPassword) {
        sendJson(res, 403, { error: 'Enter your password to delete your account.' });
        return;
      }
      state.riders = state.riders.filter((r) => r.riderId !== rider.riderId);
      persist();
      sendJson(res, 200, { deleted: true });
      return;
    }
    if (path === '/v1/riders/me/export' && req.method === 'GET') {
      const rider = riderFromRequest();
      if (!rider) {
        sendJson(res, 401, { error: 'Sign in again.' });
        return;
      }
      sendJson(res, 200, { exportedAtIso: new Date().toISOString(), account: publicRider(rider) });
      return;
    }
    if (req.method === 'POST' && path === '/v1/drivers/logout') {
      const token = bearerOf(req);
      if (token && verifyDriverToken(token, driverTokenSecret)) revokedDriverTokens.set(token, Date.now() + 13 * 60 * 60_000);
      sendJson(res, 200, { signedOut: true });
      return;
    }
    if (path === '/v1/riders/me' && (req.method === 'GET' || req.method === 'PATCH')) {
      const rider = riderFromRequest();
      if (!rider) {
        sendJson(res, 401, { error: 'Sign in again.' });
        return;
      }
      if (req.method === 'PATCH') {
        const body = (await readJsonBody(req)) as { name?: string; profiles?: string[] };
        if (typeof body.name === 'string' && body.name.trim().length >= 2) rider.name = body.name.trim().slice(0, 80);
        if (Array.isArray(body.profiles)) {
          rider.profiles = body.profiles.filter((p) => typeof p === 'string').slice(0, 10);
        }
        persist();
      }
      sendJson(res, 200, { rider: publicRider(rider) });
      return;
    }

    if (req.method === 'POST' && path === '/v1/drivers/change-pin') {
      const tokenDriver = verifyDriverSession(bearerOf(req));
      if (!tokenDriver) {
        sendJson(res, 401, { error: 'Sign in again to change your PIN.' });
        return;
      }
      const body = (await readJsonBody(req)) as { currentPin?: string; newPin?: string };
      const currentPin = (body.currentPin ?? '').trim();
      const newPin = (body.newPin ?? '').trim();
      if (!/^\d{4,8}$/.test(newPin)) {
        sendJson(res, 400, { error: 'The new PIN must be 4 to 8 digits.' });
        return;
      }
      const driver = state.registeredDrivers.find(
        (d) => d.driverId.toLowerCase() === tokenDriver.toLowerCase() && d.active,
      );
      if (!driver || driver.pin !== currentPin) {
        sendJson(res, 403, { error: 'Your current PIN is not correct.' });
        return;
      }
      if (newPin === currentPin) {
        sendJson(res, 400, { error: 'Choose a PIN different from the current one.' });
        return;
      }
      driver.pin = newPin;
      persist();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && path === '/v1/drivers/position') {
      const body = await readJsonBody(req);
      const parsed = DriverPositionUpdateSchema.safeParse(body);
      if (!parsed.success) {
        sendJson(res, 400, {
          error: 'Invalid driver position payload',
          details: parsed.error.flatten(),
        });
        return;
      }
      const d = parsed.data;
      const registered = state.registeredDrivers.find(
        (drv) => drv.driverId.toLowerCase() === d.driverId.trim().toLowerCase() && drv.active,
      );
      if (!registered) {
        sendJson(res, 403, {
          error: 'Driver is not registered or is inactive. Register via Admin first.',
        });
        return;
      }
      const canonicalId = registered.driverId;
      const tokenDriver = verifyDriverSession(bearerOf(req));
      if (!tokenDriver || tokenDriver.toLowerCase() !== canonicalId.toLowerCase()) {
        sendJson(res, 401, { error: 'Driver session required. Sign in again.' });
        return;
      }
      if (d.cityId !== registered.cityId) {
        sendJson(res, 403, {
          error: `Driver ${canonicalId} is registered in ${registered.cityId}, not ${d.cityId}.`,
        });
        return;
      }
      const vehicle = registered.assignedVehicleId
        ? state.vehicles.find((v) => v.vehicleId === registered.assignedVehicleId && v.active)
        : undefined;
      if (d.isOnline) {
        // Only real routes of this city may appear on rider maps, and a driver with an
        // assigned route cannot broadcast under another one.
        const cityPackForRoute = getCityPack(state, d.cityId);
        if (!cityPackForRoute?.routes.some((r) => r.id === d.routeId)) {
          sendJson(res, 400, { error: `Route ${d.routeId} does not exist in ${d.cityId}.` });
          return;
        }
        if (registered.assignedRouteId && registered.assignedRouteId !== d.routeId) {
          sendJson(res, 403, {
            error: `Driver ${canonicalId} is assigned to route ${registered.assignedRouteId}, not ${d.routeId}.`,
          });
          return;
        }
      }
      if (!d.isOnline) {
        liveDrivers.delete(canonicalId);
        const offlinePayload = {
          driverId: canonicalId,
          cityId: d.cityId,
          routeId: d.routeId,
        };
        emitAdminEvent('driver_offline', offlinePayload);
        pushRiderEvent('driver_offline', d.cityId, offlinePayload, d.routeId);
        sendJson(res, 200, { offline: true, driverId: canonicalId });
        return;
      }
      const marker: LiveBusMarker = {
        driverId: canonicalId,
        cityId: d.cityId,
        routeId: d.routeId,
        routeCode: d.routeCode,
        directionId: d.directionId,
        headsign: d.headsign,
        lat: d.lat,
        lon: d.lon,
        headingDeg: d.headingDeg ?? 0,
        speedKmh: d.speedKmh ?? 22,
        headingTowardRider: true,
        updatedAtIso: new Date().toISOString(),
        // Registered vehicle record wins over whatever the driver's phone declares.
        accessibility: vehicle?.accessibility ?? d.accessibility,
        accessibilitySource: vehicle
          ? resolveVehicleAccessibilitySource(vehicle)
          : d.accessibility
            ? 'driver_declared'
            : 'unknown',
        ...(vehicle ? { vehicleId: vehicle.vehicleId, vehiclePlate: vehicle.plate } : {}),
        // Riders see the first name only, so they know who to look for. Never the ID or PIN.
        driverName: registered.name.trim().split(/\s+/)[0],
      };
      liveDrivers.set(canonicalId, marker);
      emitAdminEvent('driver_position', marker);
      emitRiderDriverEvent(marker);
      sendJson(res, 200, { driver: marker });
      return;
    }

    if (req.method === 'POST' && path === '/v1/drivers/boarding-request') {
      const body = (await readJsonBody(req)) as {
        cityId?: string;
        driverId?: string;
        routeId?: string;
        stopId?: string;
        stopName?: string;
        profiles?: AccessibilityProfile[];
        note?: string;
      };
      if (!body.cityId || !body.stopId || !body.stopName) {
        sendJson(res, 400, { error: 'cityId, stopId, and stopName are required.' });
        return;
      }
      if (!getCityPack(state, body.cityId)) {
        sendJson(res, 404, { error: 'Unknown cityId.' });
        return;
      }
      const targetDriver = body.driverId?.trim().toLowerCase();
      if (targetDriver) {
        const live = [...liveDrivers.values()].find(
          (d) => d.driverId.toLowerCase() === targetDriver && d.cityId === body.cityId,
        );
        if (!live) {
          sendJson(res, 404, { error: 'That bus is not online in this city.' });
          return;
        }
      }
      // A rider tapping twice must not spam the driver: reuse the open request.
      const open = driverBoardingRequests.find(
        (r) =>
          r.status !== 'cancelled' &&
          r.cityId === body.cityId &&
          r.stopId === body.stopId &&
          (r.driverId ?? '') === (body.driverId ?? '') &&
          Date.now() - Date.parse(r.createdAtIso) < 2 * 60_000,
      );
      if (open) {
        sendJson(res, 200, { request: open, duplicate: true });
        return;
      }
      const entry: DriverBoardingRequest = {
        id: `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        cityId: body.cityId,
        driverId: body.driverId,
        routeId: body.routeId,
        stopId: body.stopId,
        stopName: body.stopName.slice(0, 120),
        profiles: Array.isArray(body.profiles) && body.profiles.length > 0 ? body.profiles : ['step_free'],
        note: body.note?.slice(0, 200),
        createdAtIso: new Date().toISOString(),
        status: 'pending',
      };
      driverBoardingRequests.unshift(entry);
      if (driverBoardingRequests.length > 40) {
        driverBoardingRequests.length = 40;
      }
      boardingCancelTokens.set(entry.id, crypto.randomUUID());
      emitAdminEvent('boarding_request', entry);
      sendJson(res, 201, { request: entry, cancelToken: boardingCancelTokens.get(entry.id) });
      return;
    }

    if (req.method === 'GET' && path === '/v1/drivers/boarding-requests') {
      const cityId = url.searchParams.get('cityId')?.trim() || '';
      const driverId = url.searchParams.get('driverId')?.trim().toLowerCase() || '';
      const cutoffMs = Date.now() - 15 * 60_000;
      const items = driverBoardingRequests.filter((r) => {
        if (r.status === 'cancelled') return false;
        if (Date.parse(r.createdAtIso) < cutoffMs) return false;
        if (cityId && r.cityId !== cityId) return false;
        if (driverId && r.driverId && r.driverId.toLowerCase() !== driverId) return false;
        return true;
      });
      sendJson(res, 200, { requests: items });
      return;
    }

    const boardingMatch = path.match(/^\/v1\/drivers\/boarding-requests\/([^/]+)(?:\/(ack|cancel))?$/);
    if (boardingMatch) {
      const reqId = decodeURIComponent(boardingMatch[1]);
      const action = boardingMatch[2];
      const entry = driverBoardingRequests.find((r) => r.id === reqId);
      if (!entry) {
        sendJson(res, 404, { error: 'Boarding request not found or expired.' });
        return;
      }
      if (req.method === 'GET' && !action) {
        sendJson(res, 200, { request: entry });
        return;
      }
      if (req.method === 'POST' && action === 'ack') {
        const body = (await readJsonBody(req)) as { driverId?: string; pin?: string };
        const tokenDriver = verifyDriverSession(bearerOf(req));
        const idNorm = (tokenDriver ?? body.driverId ?? '').trim().toLowerCase();
        const driver = state.registeredDrivers.find(
          (d) =>
            d.driverId.toLowerCase() === idNorm &&
            d.active &&
            (tokenDriver !== null || d.pin === (body.pin ?? '').trim()),
        );
        if (!driver) {
          sendJson(res, 401, { error: 'Invalid Driver ID or PIN.' });
          return;
        }
        if (driver.cityId !== entry.cityId || (entry.driverId && entry.driverId.toLowerCase() !== idNorm)) {
          sendJson(res, 403, { error: 'This request is not addressed to your bus.' });
          return;
        }
        if (entry.status === 'cancelled') {
          sendJson(res, 409, { error: 'The rider cancelled this request.' });
          return;
        }
        if (entry.status !== 'acknowledged') {
          entry.status = 'acknowledged';
          entry.acknowledgedAtIso = new Date().toISOString();
          entry.acknowledgedBy = driver.driverId;
          emitAdminEvent('boarding_request', entry);
          pushRiderEvent('boarding_ack', entry.cityId, entry, entry.routeId);
        }
        sendJson(res, 200, { request: entry });
        return;
      }
      if (req.method === 'POST' && action === 'cancel') {
        const body = (await readJsonBody(req)) as { cancelToken?: string };
        if (!body.cancelToken || body.cancelToken !== boardingCancelTokens.get(entry.id)) {
          sendJson(res, 403, { error: 'Invalid cancel token.' });
          return;
        }
        entry.status = 'cancelled';
        emitAdminEvent('boarding_request', entry);
        sendJson(res, 200, { request: entry });
        return;
      }
    }

    const driversMatch = path.match(/^\/v1\/cities\/([^/]+)\/drivers$/);
    if (req.method === 'GET' && driversMatch) {
      const cityId = decodeURIComponent(driversMatch[1]);
      const latParam = Number.parseFloat(url.searchParams.get('lat') ?? '');
      const lonParam = Number.parseFloat(url.searchParams.get('lon') ?? '');
      const hasRiderCoords = Number.isFinite(latParam) && Number.isFinite(lonParam);
      const now = Date.now();

      const active: LiveBusMarker[] = [];
      for (const [id, drv] of liveDrivers.entries()) {
        if (now - Date.parse(drv.updatedAtIso) > DRIVER_STALE_MS) {
          liveDrivers.delete(id);
          continue;
        }
        if (drv.cityId !== cityId) continue;
        if (hasRiderCoords) {
          const dist = Math.round(haversineMeters(drv.lat, drv.lon, latParam, lonParam));
          const speedMps = Math.max(3, (drv.speedKmh || 20) / 3.6);
          const etaMinutes = Math.max(1, Math.round(dist / speedMps / 60));
          const toward = isHeadingTowardTarget(
            drv.lat,
            drv.lon,
            drv.headingDeg,
            latParam,
            lonParam,
          );
          active.push({
            ...drv,
            distanceMeters: dist,
            etaMinutes,
            headingTowardRider: toward,
          });
        } else {
          active.push(drv);
        }
      }
      active.sort((a, b) => {
        if (a.headingTowardRider !== b.headingTowardRider) {
          return a.headingTowardRider ? -1 : 1;
        }
        return (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0);
      });
      sendJson(res, 200, { cityId, drivers: active });
      return;
    }

    if (req.method === 'POST' && path === '/v1/trips/share') {
      const body = (await readJsonBody(req).catch(() => ({}))) as {
        cityId?: string;
        routeCode?: string;
        currentStopName?: string;
        destinationName?: string;
        etaMinutes?: number;
        ttlMinutes?: number;
      };
      if (typeof body.cityId !== 'string' || !body.cityId.trim()) {
        sendJson(res, 400, { error: 'cityId is required' });
        return;
      }
      const now = Date.now();
      for (const [k, v] of sharedTripBeacons.entries()) {
        if (Date.parse(v.expiresAtIso) <= now) sharedTripBeacons.delete(k);
      }
      const ttlMinutes = Math.min(180, Math.max(5, Number(body.ttlMinutes) || 60));
      const token = crypto.randomBytes(12).toString('hex');
      const updatedAtIso = new Date(now).toISOString();
      const expiresAtIso = new Date(now + ttlMinutes * 60_000).toISOString();
      const beacon = {
        token,
        cityId: body.cityId.trim(),
        routeCode: body.routeCode ? String(body.routeCode) : undefined,
        currentStopName: String(body.currentStopName ?? 'Current Stop'),
        destinationName: body.destinationName ? String(body.destinationName) : undefined,
        etaMinutes: typeof body.etaMinutes === 'number' ? body.etaMinutes : undefined,
        updatedAtIso,
        expiresAtIso,
      };
      sharedTripBeacons.set(token, beacon);
      sendJson(res, 201, {
        token,
        sharePath: `/v1/trips/share/${token}`,
        expiresAtIso,
        beacon,
        piiStored: false,
      });
      return;
    }

    const shareBeaconMatch = path.match(/^\/v1\/trips\/share\/([a-zA-Z0-9_-]+)$/);
    if (req.method === 'GET' && shareBeaconMatch) {
      const token = shareBeaconMatch[1];
      const beacon = sharedTripBeacons.get(token);
      if (!beacon || Date.parse(beacon.expiresAtIso) <= Date.now()) {
        sharedTripBeacons.delete(token);
        sendJson(res, 404, { error: 'Trip share token not found or expired' });
        return;
      }
      sendJson(res, 200, {
        ...beacon,
        active: true,
        piiStored: false,
      });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });
}
