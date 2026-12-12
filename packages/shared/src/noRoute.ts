import type { AccessibilityProfile, CityPack } from './schemas.js';
import { findNearbyStops, planAccessibleTrip, type PlannedTrip } from './transit.js';

/**
 * When no route fits, work out WHY and what a real person could do next, from the network itself.
 * The result is plain facts; the voice agent (or the deterministic writer below) turns it into speech.
 */
export interface NoRouteAdvice {
  kind: 'unverified_step_free' | 'walk_to_stop' | 'ride_to_then_walk' | 'no_service';
  originName: string;
  destinationName: string;
  /** Bus line the rider can use, when there is one. */
  routeCode?: string;
  routeHasRamp?: boolean;
  /** A better boarding stop near the rider. */
  boardStopName?: string;
  boardStopMeters?: number;
  /** A stop near the destination to get off at. */
  exitStopName?: string;
  exitStopMeters?: number;
  /** Whether the rider asked for step-free travel. */
  needsStepFree: boolean;
  /** Ride options the city offers when the bus will not do. */
  fallbackModes: string[];
}

const titleCase = (v: string): string => v.replace(/\b([a-z])/g, (m) => m.toUpperCase());
const shortName = (name: string): string => name.split('(')[0].trim();

function routeOf(plan: PlannedTrip) {
  return plan.kind === 'transit_route' ? (plan.legs?.find((l) => l.type === 'transit')?.route ?? plan.route) : undefined;
}

export function adviseNoRoute(params: {
  pack: CityPack;
  profiles: AccessibilityProfile[];
  originName: string;
  destinationName: string;
  fallbackModes?: string[];
  /** How far a rider can reasonably be asked to walk to a better stop. */
  maxWalkMeters?: number;
}): NoRouteAdvice {
  const { pack, profiles, originName, destinationName } = params;
  const maxWalk = params.maxWalkMeters ?? 1200;
  const needsStepFree = profiles.includes('step_free');
  const fallbackModes = (params.fallbackModes ?? []).map((m) => m.replace(/_/g, ' '));
  const base: NoRouteAdvice = {
    kind: 'no_service',
    originName: titleCase(shortName(originName)),
    destinationName: titleCase(shortName(destinationName)),
    needsStepFree,
    fallbackModes,
  };
  const relaxed = profiles.filter((p) => p !== 'step_free');
  const plan = (from: string, to: string, ps: AccessibilityProfile[]) =>
    planAccessibleTrip({ pack, profiles: ps, originQuery: from, destinationQuery: to });

  // 1. The bus exists but its step-free boarding is not verified.
  if (needsStepFree) {
    const loose = plan(originName, destinationName, relaxed);
    const route = routeOf(loose);
    if (route) {
      return {
        ...base,
        kind: 'unverified_step_free',
        routeCode: route.code,
        routeHasRamp: Boolean(route.vehicleAccessibility?.rampOrLift),
      };
    }
  }

  // 2. A stop a short walk away connects to the destination.
  const words = shortName(originName).toLowerCase().split(/\s+/).filter(Boolean);
  const origin =
    pack.stops.find((s) => s.name === originName) ??
    pack.stops.find((s) => shortName(s.name).toLowerCase() === shortName(originName).toLowerCase()) ??
    pack.stops.find((s) => words.length > 0 && words.every((w) => s.name.toLowerCase().includes(w)));
  if (origin && origin.lat !== null && origin.lon !== null) {
    const near = findNearbyStops(pack, origin.lat, origin.lon, maxWalk, 14)
      .filter((n) => n.stop.id !== origin.id && n.servingRouteIds.length > 0)
      .sort((a, b) => a.distanceMeters - b.distanceMeters);
    for (const n of near) {
      const p = plan(n.stop.name, destinationName, profiles);
      const route = routeOf(p);
      if (route) {
        return {
          ...base,
          kind: 'walk_to_stop',
          routeCode: route.code,
          routeHasRamp: Boolean(route.vehicleAccessibility?.rampOrLift),
          boardStopName: shortName(n.stop.name),
          boardStopMeters: n.distanceMeters,
        };
      }
    }
  }

  // 3. Ride toward the area, then cover the last stretch another way.
  const dest = pack.stops.find((s) => shortName(s.name).toLowerCase().includes(destinationName.toLowerCase().trim()));
  if (dest && dest.lat !== null && dest.lon !== null) {
    const near = findNearbyStops(pack, dest.lat, dest.lon, maxWalk * 2, 14)
      .filter((n) => n.stop.id !== dest.id && n.servingRouteIds.length > 0)
      .sort((a, b) => a.distanceMeters - b.distanceMeters);
    for (const n of near) {
      const p = plan(originName, n.stop.name, profiles);
      const route = routeOf(p);
      if (route) {
        return {
          ...base,
          kind: 'ride_to_then_walk',
          routeCode: route.code,
          routeHasRamp: Boolean(route.vehicleAccessibility?.rampOrLift),
          exitStopName: shortName(n.stop.name),
          exitStopMeters: n.distanceMeters,
        };
      }
    }
  }
  return base;
}

/** A natural, honest spoken answer built only from the facts above. Used when the language model is offline. */
export function describeNoRouteAdvice(a: NoRouteAdvice): string {
  const dist = (m?: number) => (m === undefined ? 'a short walk' : m < 150 ? 'a couple of minutes on foot' : `about ${Math.round(m / 10) * 10} metres`);
  const ride = a.fallbackModes.length
    ? ` If you would rather not wait, ${a.fallbackModes.slice(0, 2).join(' or ')} can take you door to door.`
    : '';
  switch (a.kind) {
    case 'unverified_step_free':
      return (
        `Bus ${a.routeCode} does go from ${a.originName} to ${a.destinationName}, but nobody has checked its step-free boarding yet, so I will not promise you a ramp. ` +
        (a.routeHasRamp
          ? `The vehicle is listed with a ramp, so when it arrives, press the notify-driver button and I will tell the driver you are waiting.`
          : `When it arrives, press the notify-driver button so the driver knows you need help to board.`) +
        ride
      );
    case 'walk_to_stop':
      return (
        `From ${a.originName} there is no direct bus. ${a.boardStopName} is ${dist(a.boardStopMeters)} away, and Bus ${a.routeCode} runs from there to ${a.destinationName}. ` +
        `Head there and I will guide you when you arrive.` +
        ride
      );
    case 'ride_to_then_walk':
      return (
        `Bus ${a.routeCode} takes you most of the way. Get off at ${a.exitStopName}, which is ${dist(a.exitStopMeters)} from ${a.destinationName}, and finish the last part on foot or by a short ride.` +
        ride
      );
    default:
      return (
        `I cannot find a bus that connects ${a.originName} with ${a.destinationName} right now.` +
        (a.fallbackModes.length
          ? ` The best way there is ${a.fallbackModes.slice(0, 2).join(' or ')}.`
          : ` Ask the nearest driver or station staff for the best connection.`)
      );
  }
}
