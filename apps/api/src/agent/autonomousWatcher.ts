import {
  haversineMeters,
  type AccessibilityProfile,
  type AgentActionResponse,
  type CityPack,
  type HazardReport,
  type LiveBusMarker,
} from '@inclusive-mobility/shared';
import { runOpenClawAgentLoop } from './executor.js';
import type { OllamaPool } from './ollamaPool.js';
import { executeOpenClawTool, type ToolExecutionContext } from './tools/index.js';

export interface ActiveRiderTrip {
  sessionId: string;
  cityId: string;
  routeId?: string;
  stopId?: string;
  destinationQuery?: string;
  profile: AccessibilityProfile;
  boarded?: boolean;
  lastDriverDistances: Map<string, number>;
}

export interface ProactiveReroutePayload {
  type: 'proactive_reroute';
  hazardId: string;
  category: HazardReport['category'];
  stopId?: string;
  routeId?: string;
  response: AgentActionResponse;
  latencyMs: number;
}

export interface MissedBusRecoveryPayload {
  type: 'missed_bus_recovery';
  missedDriverId: string;
  routeCode: string;
  stopId: string;
  fleet: Record<string, unknown> | null;
  spokenSummary: string;
}

export class AutonomousAgentWatcher {
  private readonly activeTrips = new Map<string, ActiveRiderTrip>();
  private readonly getCityPack: (cityId: string) => CityPack | undefined;
  private readonly toolCtx: ToolExecutionContext;
  private readonly emitRiderEvent: (
    event: 'proactive_reroute' | 'missed_bus_recovery',
    cityId: string,
    data: ProactiveReroutePayload | MissedBusRecoveryPayload,
    routeId?: string,
  ) => void;
  private readonly pool?: OllamaPool;
  private readonly budgetMs: number;

  constructor(params: {
    getCityPack: (cityId: string) => CityPack | undefined;
    toolCtx: ToolExecutionContext;
    emitRiderEvent: (
      event: 'proactive_reroute' | 'missed_bus_recovery',
      cityId: string,
      data: ProactiveReroutePayload | MissedBusRecoveryPayload,
      routeId?: string,
    ) => void;
    pool?: OllamaPool;
    budgetMs?: number;
  }) {
    this.getCityPack = params.getCityPack;
    this.toolCtx = params.toolCtx;
    this.emitRiderEvent = params.emitRiderEvent;
    this.pool = params.pool;
    this.budgetMs = params.budgetMs ?? 1500;
  }

  registerRiderTrip(trip: Omit<ActiveRiderTrip, 'lastDriverDistances'>): void {
    this.activeTrips.set(trip.sessionId, {
      ...trip,
      lastDriverDistances: new Map(),
    });
  }

  unregisterRiderTrip(sessionId: string): void {
    this.activeTrips.delete(sessionId);
  }

  getActiveTripCount(): number {
    return this.activeTrips.size;
  }

  async onCorridorHazard(hazard: HazardReport): Promise<ProactiveReroutePayload[]> {
    const emitted: ProactiveReroutePayload[] = [];
    const pack = this.getCityPack(hazard.cityId);
    if (!pack) return emitted;

    for (const trip of this.activeTrips.values()) {
      if (trip.cityId !== hazard.cityId) continue;

      // Check whether hazard stop lies on the rider's active route (or no route filter)
      if (trip.routeId && hazard.stopId) {
        const route = pack.routes.find((r) => r.id === trip.routeId);
        if (route && !route.stopIds.includes(hazard.stopId)) {
          continue;
        }
      }

      const t0 = Date.now();
      const dest =
        trip.destinationQuery?.trim() ||
        pack.city.demoRoutePresets?.[0]?.[1] ||
        pack.stops[pack.stops.length - 1]?.name ||
        'destination';

      const loopRes = await runOpenClawAgentLoop({
        pack: {
          ...pack,
          hazards: [hazard, ...pack.hazards],
        },
        message: `Barrier "${hazard.category}" reported at stop ${hazard.stopId ?? 'corridor'}. Compute accessible detour to ${dest}.`,
        profiles: [trip.profile],
        language: pack.city.defaultLanguage ?? 'en',
        toolCtx: this.toolCtx,
        pool: this.pool,
        budgetMs: this.budgetMs,
      });

      const payload: ProactiveReroutePayload = {
        type: 'proactive_reroute',
        hazardId: hazard.id,
        category: hazard.category,
        stopId: hazard.stopId,
        routeId: trip.routeId,
        response: loopRes.response,
        latencyMs: Date.now() - t0,
      };
      this.emitRiderEvent('proactive_reroute', trip.cityId, payload, trip.routeId);
      emitted.push(payload);
    }

    return emitted;
  }

  async onDriverPosition(marker: LiveBusMarker): Promise<MissedBusRecoveryPayload[]> {
    const emitted: MissedBusRecoveryPayload[] = [];
    const pack = this.getCityPack(marker.cityId);
    if (!pack) return emitted;

    for (const trip of this.activeTrips.values()) {
      if (trip.cityId !== marker.cityId || trip.boarded) continue;
      if (trip.routeId && marker.routeId !== trip.routeId) continue;
      const stopId = trip.stopId;
      if (!stopId) continue;
      const stop = pack.stops.find((s) => s.id === stopId);
      if (!stop || stop.lat === null || stop.lon === null) continue;

      const dist = Math.round(haversineMeters(marker.lat, marker.lon, stop.lat, stop.lon));
      const prevDist = trip.lastDriverDistances.get(marker.driverId);
      trip.lastDriverDistances.set(marker.driverId, dist);

      // Missed-bus geofence: vehicle was <= 120m from stop and moved > 180m away without boarding
      if (prevDist !== undefined && prevDist <= 120 && dist > 180) {
        const fleetRes = executeOpenClawTool(
          'get_approaching_fleet',
          {
            cityId: marker.cityId,
            routeIds: trip.routeId ? [trip.routeId] : [],
            stopId: stop.id,
            accessibilityProfile: trip.profile,
          },
          this.toolCtx,
        );

        const fleetData = fleetRes.ok ? fleetRes.data : null;
        const nearest = (fleetData?.nearestBus as { routeCode?: string; distanceFormatted?: string; etaMinutes?: number } | null) ?? null;
        const spokenSummary = nearest
          ? `Bus ${marker.routeCode} passed ${stop.name}. Next accessible bus ${nearest.routeCode} is ${nearest.distanceFormatted} away (${nearest.etaMinutes} min).`
          : `Bus ${marker.routeCode} passed ${stop.name}. Checking next accessible bus.`;

        const payload: MissedBusRecoveryPayload = {
          type: 'missed_bus_recovery',
          missedDriverId: marker.driverId,
          routeCode: marker.routeCode,
          stopId: stop.id,
          fleet: fleetData,
          spokenSummary,
        };
        this.emitRiderEvent('missed_bus_recovery', trip.cityId, payload, trip.routeId);
        emitted.push(payload);
      }
    }

    return emitted;
  }
}
