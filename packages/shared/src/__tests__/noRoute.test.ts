import test from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_CITY_PACKS, adviseNoRoute, describeNoRouteAdvice } from '../index.js';

test('adviseNoRoute never invents a route and always gives a spoken answer', () => {
  const pack = Object.values(SAMPLE_CITY_PACKS)[0];
  const advice = adviseNoRoute({
    pack,
    profiles: ['step_free'],
    originName: pack.stops[0].name,
    destinationName: 'nowhere in particular',
    fallbackModes: ['assist_ride'],
  });
  assert.equal(advice.kind, 'no_service');
  assert.equal(advice.routeCode, undefined);
  const text = describeNoRouteAdvice(advice);
  assert.match(text, /assist ride/);
  assert.match(text, /Nowhere In Particular/);
});

test('describeNoRouteAdvice names the stop to walk to', () => {
  const text = describeNoRouteAdvice({
    kind: 'walk_to_stop',
    originName: 'Alemayehu',
    destinationName: 'Kality',
    routeCode: 'AB130',
    boardStopName: 'Condominium',
    boardStopMeters: 1160,
    needsStepFree: false,
    fallbackModes: [],
  });
  assert.match(text, /Condominium/);
  assert.match(text, /AB130/);
});
