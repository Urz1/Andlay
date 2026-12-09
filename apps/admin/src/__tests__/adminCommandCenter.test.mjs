import assert from 'node:assert/strict';
import test from 'node:test';
import { paginateUssdPayload, SAMPLE_CITY_PACKS } from '@inclusive-mobility/shared';
import {
  applyOptimisticHazardUpdate,
  buildUssdSessionRequest,
  resolveHazardMutationFailure,
} from '../../.test-dist/commandCenterHelpers.js';

test('Admin hazard verification applies optimistic update and rolls back cleanly on 409 conflict', () => {
  const basePack = SAMPLE_CITY_PACKS['addis-central-spine'];
  const hazard = {
    id: 'haz-admin-1',
    cityId: basePack.city.id,
    stopId: basePack.stops[0].id,
    severity: 'high',
    category: 'broken_ramp',
    description: 'Broken curb ramp at boarding bay',
    status: 'reported',
    createdAtIso: new Date().toISOString(),
  };
  const previousPack = { ...basePack, hazards: [hazard] };

  const optimistic = applyOptimisticHazardUpdate(previousPack, hazard.id, 'opd_verified');
  assert.equal(optimistic.hazards[0].status, 'opd_verified');

  const rolledBack = resolveHazardMutationFailure({
    previousPack,
    hazardId: hazard.id,
    httpStatus: 409,
  });
  assert.equal(rolledBack.pack.hazards[0].status, 'reported');
  assert.ok(rolledBack.conflictNotice.includes('409 Conflict'));
});

test('Admin USSD simulator builds stateful session requests and handles UCS-2 pagination', () => {
  const menuReq = buildUssdSessionRequest({
    cityId: 'portland-transit-mall',
    sessionId: 'sim-100',
    input: '',
  });
  assert.deepEqual(menuReq, {
    cityId: 'portland-transit-mall',
    sessionId: 'sim-100',
    input: '',
  });

  const nextReq = buildUssdSessionRequest({
    cityId: 'addis-central-spine',
    sessionId: 'sim-100',
    input: ' 9 ',
  });
  assert.equal(nextReq.input, '9');

  // Verify UCS-2 (Ge'ez) 80-char pagination used by the simulator
  const geezText = 'አውቶቡስ ቁጥር 42 ወደ መገናኛ እየመጣ ነው። '.repeat(4);
  const paginated = paginateUssdPayload(geezText, { includePageIndicator: true });
  assert.equal(paginated.encoding, 'UCS-2');
  assert.ok(paginated.pages.length >= 2);
  for (const page of paginated.pages) {
    assert.ok(page.length <= 80, `UCS-2 page exceeded 80 chars: ${page.length}`);
  }
});
