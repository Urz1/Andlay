import crypto from 'node:crypto';
import {
  AccessibilityProfileSchema,
  assessRouteAndFleet,
  createOutboxMutation,
  enqueueOutboxMutation,
  findNearbyStops,
  formatDistanceForUnit,
  HazardReportSchema,
  haversineMeters,
  isHeadingTowardTarget,
  paginateUssdPayload,
  planAccessibleTrip,
  resolveCityDistanceUnit,
  type AccessibilityProfile,
  type CityPack,
  type EtaEstimate,
  type HazardReport,
  type LiveBusMarker,
  type OutboxMutation,
} from '@inclusive-mobility/shared';
import { z } from 'zod';

export const FindAccessibleRoutesArgsSchema = z.object({
  cityId: z.string().min(1),
  originStopId: z.string().min(1).optional(),
  originQuery: z.string().min(1).optional(),
  destinationQuery: z.string().min(1),
  accessibilityProfile: AccessibilityProfileSchema,
});

/** Either a stopId, or the rider's coordinates (explicit or from request context). */
export const GetApproachingFleetArgsSchema = z.object({
  cityId: z.string().min(1),
  routeIds: z.array(z.string()).default([]),
  stopId: z.string().min(1).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  accessibilityProfile: AccessibilityProfileSchema,
});

export const FindNearbyStopsArgsSchema = z.object({
  cityId: z.string().min(1),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  radiusMeters: z.number().positive().max(5000).default(800),
  accessibilityProfile: AccessibilityProfileSchema.optional(),
});

export const ReportCorridorHazardArgsSchema = z.object({
  cityId: z.string().min(1),
  stopId: z.string().min(1),
  hazardType: HazardReportSchema.shape.category,
  severity: z.enum(['low', 'medium', 'high']).default('high'),
});

export const TriggerCaregiverBeaconArgsSchema = z.object({
  cityId: z.string().min(1),
  routeId: z.string().min(1),
  currentStopId: z.string().min(1),
  etaMinutes: z.number().nonnegative(),
});

export const ResolveUssdQueryArgsSchema = z.object({
  cityId: z.string().min(1),
  destinationQuery: z.string().min(1),
  page: z.number().int().nonnegative().default(0),
});

export interface ToolExecutionContext {
  tenantCityId?: string;
  /** Rider GPS for this request: lets tools work without the model knowing stop IDs. */
  rider?: { lat: number; lon: number };
  /** Primary accessibility profile, used when the model omits it. */
  defaultProfile?: AccessibilityProfile;
  /** Called after a hazard is stored so the host can persist and broadcast it. */
  onHazardReported?: (hazard: HazardReport) => void;
  getCityPack: (cityId: string) => CityPack | undefined;
  liveDrivers: Map<string, LiveBusMarker>;
  etasByCity?: Map<string, EtaEstimate[]>;
  hazardStore: HazardReport[];
  outboxQueue: OutboxMutation[];
  sharedBeacons?: Map<
    string,
    {
      token: string;
      cityId: string;
      routeCode?: string;
      currentStopName: string;
      etaMinutes?: number;
      updatedAtIso: string;
      expiresAtIso: string;
    }
  >;
}

export type ToolExecutionResult =
  | { ok: true; tool: string; data: Record<string, unknown> }
  | {
      ok: false;
      tool: string;
      error: 'validation_error' | 'not_found' | 'unknown_tool' | 'tenant_isolation_violation';
      message: string;
      issues?: Array<{ path: string; message: string }>;
    };

function validationError(tool: string, zodErr: z.ZodError): ToolExecutionResult {
  return {
    ok: false,
    tool,
    error: 'validation_error',
    message: `Invalid arguments for ${tool}`,
    issues: zodErr.issues.map((i) => ({
      path: i.path.join('.') || '(root)',
      message: i.message,
    })),
  };
}

const PROFILE_ENUM = ['voice_first', 'visual_haptic', 'step_free', 'cognitive', 'simplified'];
const HAZARD_CATEGORIES = [
  'broken_ramp',
  'degraded_tactile',
  'missing_lighting',
  'dangerous_crossing',
  'missing_sidewalk',
  'unsafe_transfer',
  'overcrowding',
  'driver_refusal',
];

export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required: string[];
  };
}

/**
 * Single source of truth for the tools an agent may call. The Ollama executor,
 * the MCP/OpenClaw server and `POST /v1/agent/tools/:name` all use this list.
 * `cityId` and `accessibilityProfile` default to the request's tenant and profile,
 * so a small local model does not have to supply them.
 */
export const AGENT_TOOL_DEFINITIONS: AgentToolDefinition[] = [
  {
    name: 'find_accessible_routes',
    description:
      'Plan an accessible route to a destination (step-free under 8% grade, fewest transfers for cognitive/simplified). Returns route code, fare, accessibility status and guidance steps.',
    parameters: {
      type: 'object',
      properties: {
        cityId: { type: 'string', description: 'City ID (defaults to the rider city)' },
        originQuery: { type: 'string', description: 'Origin stop or area name (optional; defaults to the nearest stop)' },
        originStopId: { type: 'string' },
        destinationQuery: { type: 'string', description: 'Destination stop, area or landmark name' },
        accessibilityProfile: { type: 'string', enum: PROFILE_ENUM },
      },
      required: ['destinationQuery'],
    },
  },
  {
    name: 'get_approaching_fleet',
    description:
      'Live buses heading toward the rider: count, nearest bus distance and ETA, and whether it is verified step-free. Uses the rider GPS unless a stopId is given.',
    parameters: {
      type: 'object',
      properties: {
        cityId: { type: 'string' },
        stopId: { type: 'string', description: 'Stop to wait at (optional; defaults to rider GPS)' },
        lat: { type: 'number' },
        lon: { type: 'number' },
        routeIds: { type: 'array', items: { type: 'string' } },
        accessibilityProfile: { type: 'string', enum: PROFILE_ENUM },
      },
      required: [],
    },
  },
  {
    name: 'find_nearby_stops',
    description: 'Find the closest stops to the rider (or given coordinates) with their accessibility audit status.',
    parameters: {
      type: 'object',
      properties: {
        cityId: { type: 'string' },
        lat: { type: 'number' },
        lon: { type: 'number' },
        radiusMeters: { type: 'number' },
      },
      required: [],
    },
  },
  {
    name: 'report_corridor_hazard',
    description: 'Report an accessibility barrier at a stop so routing avoids it and an auditor can verify it.',
    parameters: {
      type: 'object',
      properties: {
        cityId: { type: 'string' },
        stopId: { type: 'string' },
        hazardType: { type: 'string', enum: HAZARD_CATEGORIES },
        severity: { type: 'string', enum: ['low', 'medium', 'high'] },
      },
      required: ['stopId', 'hazardType'],
    },
  },
  {
    name: 'trigger_caregiver_beacon',
    description: 'Create a one-hour, personal-data-free trip share link for a caregiver.',
    parameters: {
      type: 'object',
      properties: {
        cityId: { type: 'string' },
        routeId: { type: 'string' },
        currentStopId: { type: 'string' },
        etaMinutes: { type: 'number' },
      },
      required: ['routeId', 'currentStopId', 'etaMinutes'],
    },
  },
  {
    name: 'resolve_ussd_query',
    description: 'Short text answer for a feature-phone (USSD) route and fleet query, paginated.',
    parameters: {
      type: 'object',
      properties: {
        cityId: { type: 'string' },
        destinationQuery: { type: 'string' },
        page: { type: 'number' },
      },
      required: ['destinationQuery'],
    },
  },
];

/** Ollama / OpenAI-style function schemas derived from the shared definitions. */
export function toOllamaToolSchemas(defs: AgentToolDefinition[] = AGENT_TOOL_DEFINITIONS) {
  return defs.map((d) => ({
    type: 'function' as const,
    function: { name: d.name, description: d.description, parameters: d.parameters },
  }));
}

function isStepFreeCapable(drv: LiveBusMarker): boolean | undefined {
  if (!drv.accessibility) return undefined;
  return drv.accessibility.wheelchairRamp || drv.accessibility.lowFloor;
}

/**
 * Live buses near a point, nearest first, headed toward it first. Shared by the
 * agent tools and the chat endpoint so both report identical distances and ETAs.
 */
export function computeLiveBusesForRider(
  liveDrivers: Map<string, LiveBusMarker>,
  cityId: string,
  lat?: number,
  lon?: number,
  routeCode?: string,
): LiveBusMarker[] {
  const hasCoords =
    typeof lat === 'number' && Number.isFinite(lat) && typeof lon === 'number' && Number.isFinite(lon);
  const filterCode = routeCode?.trim().toLowerCase();
  const list: LiveBusMarker[] = [];
  for (const drv of liveDrivers.values()) {
    if (drv.cityId !== cityId) continue;
    if (filterCode && drv.routeCode.toLowerCase() !== filterCode) continue;
    if (hasCoords) {
      const dist = Math.round(haversineMeters(drv.lat, drv.lon, lat!, lon!));
      const speedMps = Math.max(3, (drv.speedKmh || 20) / 3.6);
      list.push({
        ...drv,
        distanceMeters: dist,
        etaMinutes: Math.max(1, Math.round(dist / speedMps / 60)),
        headingTowardRider: isHeadingTowardTarget(drv.lat, drv.lon, drv.headingDeg, lat!, lon!),
      });
    } else {
      list.push(drv);
    }
  }
  return list.sort((a, b) => {
    if (a.headingTowardRider !== b.headingTowardRider) return a.headingTowardRider ? -1 : 1;
    return (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0);
  });
}

export function executeOpenClawTool(
  toolName: string,
  rawArgs: unknown,
  ctx: ToolExecutionContext,
): ToolExecutionResult {
  const argsObj =
    typeof rawArgs === 'string'
      ? (() => {
          try {
            return JSON.parse(rawArgs || '{}') as unknown;
          } catch {
            return {};
          }
        })()
      : (rawArgs ?? {});

  // Defaults from the request so the model only supplies what it actually knows.
  if (typeof argsObj === 'object' && argsObj !== null && !Array.isArray(argsObj)) {
    const a = argsObj as Record<string, unknown>;
    if ((a.cityId === undefined || a.cityId === '') && ctx.tenantCityId) a.cityId = ctx.tenantCityId;
    if (a.accessibilityProfile === undefined && ctx.defaultProfile) {
      a.accessibilityProfile = ctx.defaultProfile;
    }
  }

  // Cross-tenant isolation: restrict tool execution strictly to active request's tenantCityId
  if (
    ctx.tenantCityId &&
    typeof argsObj === 'object' &&
    argsObj !== null &&
    'cityId' in argsObj &&
    typeof (argsObj as { cityId?: unknown }).cityId === 'string' &&
    (argsObj as { cityId: string }).cityId.trim() !== '' &&
    (argsObj as { cityId: string }).cityId.trim() !== ctx.tenantCityId
  ) {
    return {
      ok: false,
      tool: toolName,
      error: 'tenant_isolation_violation',
      message: `Cross-tenant access denied: tool cityId "${(argsObj as { cityId: string }).cityId}" does not match active tenant "${ctx.tenantCityId}".`,
    };
  }

  switch (toolName) {
    case 'find_accessible_routes': {
      const parsed = FindAccessibleRoutesArgsSchema.safeParse(argsObj);
      if (!parsed.success) return validationError(toolName, parsed.error);
      const { cityId, originStopId, originQuery, destinationQuery, accessibilityProfile } = parsed.data;
      const pack = ctx.getCityPack(cityId);
      if (!pack) {
        return { ok: false, tool: toolName, error: 'not_found', message: `CityPack "${cityId}" not found` };
      }
      const originStop = originStopId
        ? pack.stops.find((s) => s.id === originStopId)
        : ctx.rider && !originQuery
          ? findNearbyStops(pack, ctx.rider.lat, ctx.rider.lon, 1500, 1)[0]?.stop
          : undefined;
      const effectivePack: CityPack = {
        ...pack,
        hazards: [
          ...ctx.hazardStore.filter((h) => h.cityId === cityId),
          ...pack.hazards,
        ],
      };
      const preference =
        accessibilityProfile === 'step_free'
          ? 'accessibility'
          : accessibilityProfile === 'cognitive' || accessibilityProfile === 'simplified'
            ? 'min_transfers'
            : 'balanced';

      const plan = planAccessibleTrip({
        pack: effectivePack,
        profiles: [accessibilityProfile],
        originQuery: originStop?.name ?? originQuery,
        destinationQuery,
        preference,
      });

      return {
        ok: true,
        tool: toolName,
        data: {
          cityId,
          distanceUnit: resolveCityDistanceUnit(pack.city),
          kind: plan.kind,
          routeCode: plan.route?.code ?? null,
          routeName: plan.route?.name ?? null,
          transferCount: (plan.legs ?? []).filter((l) => l.type === 'transfer_walk').length,
          accessibilityStatus: plan.accessibilityStatus,
          totalFare: plan.totalFare ?? null,
          currency: plan.currency ?? pack.city.currency,
          guidanceSteps: plan.guidanceSteps,
        },
      };
    }

    case 'get_approaching_fleet': {
      const parsed = GetApproachingFleetArgsSchema.safeParse(argsObj);
      if (!parsed.success) return validationError(toolName, parsed.error);
      const { cityId, routeIds, stopId, accessibilityProfile } = parsed.data;
      const pack = ctx.getCityPack(cityId);
      if (!pack) {
        return { ok: false, tool: toolName, error: 'not_found', message: `CityPack "${cityId}" not found` };
      }
      let target: { lat: number; lon: number; stopId?: string } | undefined;
      if (stopId) {
        const stop = pack.stops.find((s) => s.id === stopId);
        if (!stop) {
          return { ok: false, tool: toolName, error: 'not_found', message: `Stop "${stopId}" not found` };
        }
        if (stop.lat !== null && stop.lon !== null) target = { lat: stop.lat, lon: stop.lon, stopId };
      } else {
        const lat = parsed.data.lat ?? ctx.rider?.lat;
        const lon = parsed.data.lon ?? ctx.rider?.lon;
        if (lat === undefined || lon === undefined) {
          return {
            ok: false,
            tool: toolName,
            error: 'validation_error',
            message: 'Provide stopId or rider coordinates (lat, lon); no GPS fix is available.',
          };
        }
        target = { lat, lon };
      }
      const unit = resolveCityDistanceUnit(pack.city);
      const routeIdSet = new Set(routeIds);
      const routeMap = new Map(pack.routes.map((r) => [r.id, r]));
      const needsStepFree = accessibilityProfile === 'step_free';

      let skippedNotStepFree = 0;
      const matchingDrivers: LiveBusMarker[] = [];
      for (const drv of ctx.liveDrivers.values()) {
        if (drv.cityId !== cityId) continue;
        if (routeIdSet.size > 0 && !routeIdSet.has(drv.routeId)) continue;
        if (needsStepFree) {
          // Registered vehicle features win; fall back to the route's published floor type.
          const vehicleStepFree = isStepFreeCapable(drv);
          const routeObj = routeMap.get(drv.routeId);
          const routeHighStep = routeObj?.vehicleAccessibility.floorType === 'high_step';
          if (vehicleStepFree === false || (vehicleStepFree === undefined && routeHighStep)) {
            skippedNotStepFree += 1;
            continue;
          }
        }
        const dist = target
          ? Math.round(haversineMeters(drv.lat, drv.lon, target.lat, target.lon))
          : (drv.distanceMeters ?? 0);
        const speedMps = Math.max(3, (drv.speedKmh || 20) / 3.6);
        matchingDrivers.push({
          ...drv,
          distanceMeters: dist,
          etaMinutes: Math.max(1, Math.round(dist / speedMps / 60)),
          headingTowardRider: target
            ? isHeadingTowardTarget(drv.lat, drv.lon, drv.headingDeg, target.lat, target.lon)
            : Boolean(drv.headingTowardRider),
        });
      }

      matchingDrivers.sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0));
      const approaching = matchingDrivers.filter((d) => d.headingTowardRider);
      const lowFloorVerifiedCount = matchingDrivers.filter((d) => {
        if (d.accessibilitySource === 'verified') return isStepFreeCapable(d) === true;
        const r = routeMap.get(d.routeId);
        return Boolean(
          !d.accessibilitySource &&
            r &&
            r.vehicleAccessibility.floorType !== 'high_step' &&
            r.vehicleAccessibility.rampOrLift,
        );
      }).length;
      const nearest = approaching[0] ?? matchingDrivers[0] ?? null;

      return {
        ok: true,
        tool: toolName,
        data: {
          cityId,
          ...(target?.stopId ? { stopId: target.stopId } : {}),
          distanceUnit: unit,
          approachingCount: approaching.length,
          lowFloorVerifiedCount,
          ...(needsStepFree ? { excludedNotStepFreeCount: skippedNotStepFree } : {}),
          nearestBus: nearest
            ? {
                routeCode: nearest.routeCode,
                distanceMeters: nearest.distanceMeters ?? 0,
                distanceFormatted: formatDistanceForUnit(nearest.distanceMeters ?? 0, unit),
                etaMinutes: nearest.etaMinutes ?? 1,
                headingTowardRider: Boolean(nearest.headingTowardRider),
                stepFree: isStepFreeCapable(nearest) ?? null,
                accessibilitySource: nearest.accessibilitySource ?? 'unknown',
                ...(nearest.vehiclePlate ? { vehiclePlate: nearest.vehiclePlate } : {}),
              }
            : null,
        },
      };
    }

    case 'find_nearby_stops': {
      const parsed = FindNearbyStopsArgsSchema.safeParse(argsObj);
      if (!parsed.success) return validationError(toolName, parsed.error);
      const { cityId, radiusMeters } = parsed.data;
      const pack = ctx.getCityPack(cityId);
      if (!pack) {
        return { ok: false, tool: toolName, error: 'not_found', message: `CityPack "${cityId}" not found` };
      }
      const lat = parsed.data.lat ?? ctx.rider?.lat;
      const lon = parsed.data.lon ?? ctx.rider?.lon;
      if (lat === undefined || lon === undefined) {
        return {
          ok: false,
          tool: toolName,
          error: 'validation_error',
          message: 'Provide lat and lon; no GPS fix is available.',
        };
      }
      const unit = resolveCityDistanceUnit(pack.city);
      const stops = findNearbyStops(pack, lat, lon, radiusMeters, 6).map((r) => ({
        stopId: r.stop.id,
        name: r.stop.name,
        distanceMeters: r.distanceMeters,
        distanceFormatted: formatDistanceForUnit(r.distanceMeters, unit),
        wheelchairBoarding: r.stop.accessibility.wheelchairBoarding ?? 'unaudited',
        opdVerified: Boolean(r.stop.accessibility.opdVerified),
        routeCount: r.servingRouteIds.length,
      }));
      return { ok: true, tool: toolName, data: { cityId, distanceUnit: unit, stops } };
    }

    case 'report_corridor_hazard': {
      const parsed = ReportCorridorHazardArgsSchema.safeParse(argsObj);
      if (!parsed.success) return validationError(toolName, parsed.error);
      const { cityId, stopId, hazardType, severity } = parsed.data;
      const pack = ctx.getCityPack(cityId);
      if (!pack) {
        return { ok: false, tool: toolName, error: 'not_found', message: `CityPack "${cityId}" not found` };
      }
      const stop = pack.stops.find((s) => s.id === stopId);
      const createdAtIso = new Date().toISOString();
      const hazard: HazardReport = {
        id: `haz-mcp-${crypto.randomBytes(4).toString('hex')}`,
        cityId,
        stopId,
        lat: stop?.lat ?? undefined,
        lon: stop?.lon ?? undefined,
        severity,
        category: hazardType,
        description: `${hazardType.replace(/_/g, ' ')} flagged at ${stop?.name ?? stopId}`,
        status: 'reported',
        createdAtIso,
      };
      ctx.hazardStore.unshift(hazard);
      ctx.onHazardReported?.(hazard);
      const mutation = createOutboxMutation({
        type: 'hazard_report',
        cityId,
        payload: hazard as unknown as Record<string, unknown>,
        versionVector: { 'openclaw-api': ctx.outboxQueue.length + 1 },
        createdAtIso,
      });
      const nextQueue = enqueueOutboxMutation(ctx.outboxQueue, mutation);
      ctx.outboxQueue.splice(0, ctx.outboxQueue.length, ...nextQueue);

      return {
        ok: true,
        tool: toolName,
        data: {
          hazardId: hazard.id,
          idempotencyKey: mutation.idempotencyKey,
          queuedOutboxCount: ctx.outboxQueue.length,
          flaggedImmediately: true,
        },
      };
    }

    case 'trigger_caregiver_beacon': {
      const parsed = TriggerCaregiverBeaconArgsSchema.safeParse(argsObj);
      if (!parsed.success) return validationError(toolName, parsed.error);
      const { cityId, routeId, currentStopId, etaMinutes } = parsed.data;
      const pack = ctx.getCityPack(cityId);
      if (!pack) {
        return { ok: false, tool: toolName, error: 'not_found', message: `CityPack "${cityId}" not found` };
      }
      const route = pack.routes.find((r) => r.id === routeId);
      const stop = pack.stops.find((s) => s.id === currentStopId);
      const token = crypto.randomBytes(12).toString('hex');
      const now = Date.now();
      const updatedAtIso = new Date(now).toISOString();
      const expiresAtIso = new Date(now + 60 * 60_000).toISOString();
      ctx.sharedBeacons?.set(token, {
        token,
        cityId,
        routeCode: route?.code ?? routeId,
        currentStopName: stop?.name ?? currentStopId,
        etaMinutes,
        updatedAtIso,
        expiresAtIso,
      });
      return {
        ok: true,
        tool: toolName,
        data: {
          token,
          sharePath: `/v1/trips/share/${token}`,
          expiresAtIso,
          piiStored: false,
        },
      };
    }

    case 'resolve_ussd_query': {
      const parsed = ResolveUssdQueryArgsSchema.safeParse(argsObj);
      if (!parsed.success) return validationError(toolName, parsed.error);
      const { cityId, destinationQuery, page } = parsed.data;
      const pack = ctx.getCityPack(cityId);
      if (!pack) {
        return { ok: false, tool: toolName, error: 'not_found', message: `CityPack "${cityId}" not found` };
      }
      const cityDrivers = Array.from(ctx.liveDrivers.values()).filter((d) => d.cityId === cityId);
      const assessment = assessRouteAndFleet({
        pack,
        profiles: ['simplified'],
        originQuery: '',
        destinationQuery,
        liveDrivers: cityDrivers,
        etas: ctx.etasByCity?.get(cityId) ?? [],
      });
      const paginated = paginateUssdPayload(
        `${assessment.spokenSummary}\n${assessment.ussdPages.join(' ')}`,
        { includePageIndicator: true },
      );
      const pages = paginated.pages.length > 0 ? paginated.pages : assessment.ussdPages;
      const safePage = Math.min(page, Math.max(0, pages.length - 1));
      return {
        ok: true,
        tool: toolName,
        data: {
          cityId,
          distanceUnit: assessment.routine.distanceUnit,
          encoding: paginated.encoding,
          pageIndex: safePage,
          totalPages: pages.length,
          pageText: pages[safePage] ?? '',
          matchingRouteCodes: assessment.matchingRouteCodes,
          approachingCount: assessment.approachingCount,
        },
      };
    }

    default:
      return {
        ok: false,
        tool: toolName,
        error: 'unknown_tool',
        message: `Unknown OpenClaw tool "${toolName}"`,
      };
  }
}
