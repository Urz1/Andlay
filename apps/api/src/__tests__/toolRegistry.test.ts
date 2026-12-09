import assert from 'node:assert/strict';
import test from 'node:test';
import { SAMPLE_CITY_PACKS, type HazardReport, type LiveBusMarker, type OutboxMutation } from '@inclusive-mobility/shared';
import { executeOpenClawTool, type ToolExecutionContext } from '../agent/tools/index.js';

function createTestContext(): ToolExecutionContext {
  const pdx = SAMPLE_CITY_PACKS['portland-transit-mall'];
  const kgl = SAMPLE_CITY_PACKS['kigali-green-corridor'];
  const liveDrivers = new Map<string, LiveBusMarker>([
    [
      'drv-pdx-1',
      {
        driverId: 'drv-pdx-1',
        cityId: pdx.city.id,
        routeId: pdx.routes[0].id,
        routeCode: pdx.routes[0].code,
        directionId: '0',
        headsign: pdx.routes[0].name,
        lat: 45.5189,
        lon: -122.6793,
        headingDeg: 0,
        speedKmh: 28,
        headingTowardRider: true,
        updatedAtIso: new Date().toISOString(),
      },
    ],
    [
      'drv-kgl-1',
      {
        driverId: 'drv-kgl-1',
        cityId: kgl.city.id,
        routeId: kgl.routes[0].id,
        routeCode: kgl.routes[0].code,
        directionId: '0',
        headsign: kgl.routes[0].name,
        lat: -1.9441,
        lon: 30.0619,
        headingDeg: 275,
        speedKmh: 24,
        headingTowardRider: true,
        updatedAtIso: new Date().toISOString(),
      },
    ],
  ]);

  return {
    getCityPack: (cityId: string) => SAMPLE_CITY_PACKS[cityId],
    liveDrivers,
    hazardStore: [] as HazardReport[],
    outboxQueue: [] as OutboxMutation[],
    sharedBeacons: new Map(),
  };
}

test('OpenClaw tool registry executes all 5 transit tools in memory and switches km/miles by tenant', () => {
  const ctx = createTestContext();

  // 1. find_accessible_routes (certainty-first for cognitive)
  const routeRes = executeOpenClawTool(
    'find_accessible_routes',
    {
      cityId: 'portland-transit-mall',
      originStopId: 'pdx-union-station',
      destinationQuery: 'OHSU',
      accessibilityProfile: 'cognitive',
    },
    ctx,
  );
  assert.equal(routeRes.ok, true);
  if (routeRes.ok) {
    assert.equal(routeRes.data.distanceUnit, 'miles');
    assert.equal(routeRes.data.transferCount, 0);
    assert.equal(routeRes.data.routeCode, 'MAX-G');
  }

  // 2. get_approaching_fleet: imperial (miles) vs metric (km)
  const pdxFleet = executeOpenClawTool(
    'get_approaching_fleet',
    {
      cityId: 'portland-transit-mall',
      routeIds: ['pdx-max-green'],
      stopId: 'pdx-union-station',
      accessibilityProfile: 'step_free',
    },
    ctx,
  );
  assert.equal(pdxFleet.ok, true);
  if (pdxFleet.ok) {
    assert.equal(pdxFleet.data.distanceUnit, 'miles');
    assert.equal(pdxFleet.data.lowFloorVerifiedCount, 1);
    const nearest = pdxFleet.data.nearestBus as { distanceFormatted: string };
    assert.ok(nearest.distanceFormatted.includes('miles'));
  }

  const kglFleet = executeOpenClawTool(
    'get_approaching_fleet',
    {
      cityId: 'kigali-green-corridor',
      routeIds: ['kgl-r101'],
      stopId: 'kgl-nyabugogo',
      accessibilityProfile: 'voice_first',
    },
    ctx,
  );
  assert.equal(kglFleet.ok, true);
  if (kglFleet.ok) {
    assert.equal(kglFleet.data.distanceUnit, 'km');
    const nearest = kglFleet.data.nearestBus as { distanceFormatted: string };
    assert.ok(nearest.distanceFormatted.includes('km'));
  }

  // 3. report_corridor_hazard queues outbox + flags immediately
  const hazRes = executeOpenClawTool(
    'report_corridor_hazard',
    {
      cityId: 'portland-transit-mall',
      stopId: 'pdx-pioneer-sq',
      hazardType: 'broken_ramp',
      severity: 'high',
    },
    ctx,
  );
  assert.equal(hazRes.ok, true);
  assert.equal(ctx.hazardStore.length, 1);
  assert.equal(ctx.outboxQueue.length, 1);

  // 4. trigger_caregiver_beacon
  const beaconRes = executeOpenClawTool(
    'trigger_caregiver_beacon',
    {
      cityId: 'portland-transit-mall',
      routeId: 'pdx-max-green',
      currentStopId: 'pdx-union-station',
      etaMinutes: 4,
    },
    ctx,
  );
  assert.equal(beaconRes.ok, true);
  if (beaconRes.ok) {
    assert.equal(beaconRes.data.piiStored, false);
    assert.equal(ctx.sharedBeacons?.size, 1);
  }

  // 5. resolve_ussd_query
  const ussdRes = executeOpenClawTool(
    'resolve_ussd_query',
    {
      cityId: 'kigali-green-corridor',
      destinationQuery: 'Kimironko',
      page: 0,
    },
    ctx,
  );
  assert.equal(ussdRes.ok, true);
  if (ussdRes.ok) {
    assert.equal(ussdRes.data.distanceUnit, 'km');
    assert.ok((ussdRes.data.totalPages as number) >= 1);
  }
});

test('OpenClaw tool registry returns structured Zod validation errors for hallucinated LLM arguments', () => {
  const ctx = createTestContext();

  const badProfile = executeOpenClawTool(
    'find_accessible_routes',
    {
      cityId: 'portland-transit-mall',
      destinationQuery: 'OHSU',
      accessibilityProfile: 'telepathic_mode',
    },
    ctx,
  );
  assert.equal(badProfile.ok, false);
  if (!badProfile.ok) {
    assert.equal(badProfile.error, 'validation_error');
    assert.ok((badProfile.issues?.length ?? 0) > 0);
  }

  const badEta = executeOpenClawTool(
    'trigger_caregiver_beacon',
    {
      cityId: 'portland-transit-mall',
      routeId: 'pdx-max-green',
      currentStopId: 'pdx-union-station',
      etaMinutes: -5,
    },
    ctx,
  );
  assert.equal(badEta.ok, false);
  if (!badEta.ok) {
    assert.equal(badEta.error, 'validation_error');
  }

  const unknown = executeOpenClawTool('hack_the_bus', {}, ctx);
  assert.equal(unknown.ok, false);
  if (!unknown.ok) {
    assert.equal(unknown.error, 'unknown_tool');
  }
});
