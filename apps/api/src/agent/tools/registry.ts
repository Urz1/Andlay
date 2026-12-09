import crypto from 'node:crypto';
import {
  AccessibilityProfileSchema,
  assessRouteAndFleet,
  createOutboxMutation,
  enqueueOutboxMutation,
  formatDistanceForUnit,
  HazardReportSchema,
  haversineMeters,
  isHeadingTowardTarget,
  paginateUssdPayload,
  planAccessibleTrip,
  resolveCityDistanceUnit,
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
  destinationQuery: z.string().min(1),
  accessibilityProfile: AccessibilityProfileSchema,
});

export const GetApproachingFleetArgsSchema = z.object({
  cityId: z.string().min(1),
  routeIds: z.array(z.string()).default([]),
  stopId: z.string().min(1),
  accessibilityProfile: AccessibilityProfileSchema,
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
      const { cityId, originStopId, destinationQuery, accessibilityProfile } = parsed.data;
      const pack = ctx.getCityPack(cityId);
      if (!pack) {
        return { ok: false, tool: toolName, error: 'not_found', message: `CityPack "${cityId}" not found` };
      }
      const originStop = originStopId
        ? pack.stops.find((s) => s.id === originStopId)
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
        originQuery: originStop?.name,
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
      const stop = pack.stops.find((s) => s.id === stopId);
      if (!stop) {
        return { ok: false, tool: toolName, error: 'not_found', message: `Stop "${stopId}" not found` };
      }
      const unit = resolveCityDistanceUnit(pack.city);
      const routeIdSet = new Set(routeIds);
      const routeMap = new Map(pack.routes.map((r) => [r.id, r]));

      const matchingDrivers: LiveBusMarker[] = [];
      for (const drv of ctx.liveDrivers.values()) {
        if (drv.cityId !== cityId) continue;
        if (routeIdSet.size > 0 && !routeIdSet.has(drv.routeId)) continue;
        const routeObj = routeMap.get(drv.routeId);
        if (
          accessibilityProfile === 'step_free' &&
          routeObj &&
          routeObj.vehicleAccessibility.floorType === 'high_step'
        ) {
          continue;
        }
        const dist =
          stop.lat !== null && stop.lon !== null
            ? Math.round(haversineMeters(drv.lat, drv.lon, stop.lat, stop.lon))
            : (drv.distanceMeters ?? 0);
        const speedMps = Math.max(3, (drv.speedKmh || 20) / 3.6);
        const etaMinutes = Math.max(1, Math.round(dist / speedMps / 60));
        const toward =
          stop.lat !== null && stop.lon !== null
            ? isHeadingTowardTarget(drv.lat, drv.lon, drv.headingDeg, stop.lat, stop.lon)
            : Boolean(drv.headingTowardRider);
        matchingDrivers.push({
          ...drv,
          distanceMeters: dist,
          etaMinutes,
          headingTowardRider: toward,
        });
      }

      matchingDrivers.sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0));
      const approaching = matchingDrivers.filter((d) => d.headingTowardRider);
      const lowFloorVerifiedCount = matchingDrivers.filter((d) => {
        const r = routeMap.get(d.routeId);
        return Boolean(r && r.vehicleAccessibility.floorType !== 'high_step' && r.vehicleAccessibility.rampOrLift);
      }).length;
      const nearest = approaching[0] ?? matchingDrivers[0] ?? null;

      return {
        ok: true,
        tool: toolName,
        data: {
          cityId,
          stopId,
          distanceUnit: unit,
          approachingCount: approaching.length,
          lowFloorVerifiedCount,
          nearestBus: nearest
            ? {
                routeCode: nearest.routeCode,
                distanceMeters: nearest.distanceMeters ?? 0,
                distanceFormatted: formatDistanceForUnit(nearest.distanceMeters ?? 0, unit),
                etaMinutes: nearest.etaMinutes ?? 1,
                headingTowardRider: Boolean(nearest.headingTowardRider),
              }
            : null,
        },
      };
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
