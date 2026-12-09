import assert from 'node:assert/strict';
import test from 'node:test';
import { CityPackSchema } from '../schemas.js';
import { SAMPLE_CITY_PACKS } from '../samplePack.js';
import {
  buildGlobalCityPackForLocation,
  detectCountryFromCoords,
  resolveCityOrGlobalPack,
} from '../worldLocation.js';

test('detectCountryFromCoords detects country, currency, and distanceUnit across continents', () => {
  const eth = detectCountryFromCoords(9.0331, 38.7501);
  assert.equal(eth.countryCode, 'ET');
  assert.equal(eth.currency, 'ETB');
  assert.equal(eth.distanceUnit, 'km');

  const usa = detectCountryFromCoords(45.5231, -122.6765);
  assert.equal(usa.countryCode, 'US');
  assert.equal(usa.currency, 'USD');
  assert.equal(usa.distanceUnit, 'miles');

  const uk = detectCountryFromCoords(51.5074, -0.1278);
  assert.equal(uk.countryCode, 'GB');
  assert.equal(uk.currency, 'GBP');
  assert.equal(uk.distanceUnit, 'miles');

  const jp = detectCountryFromCoords(35.6762, 139.6503);
  assert.equal(jp.countryCode, 'JP');
  assert.equal(jp.currency, 'JPY');
  assert.equal(jp.distanceUnit, 'km');

  const br = detectCountryFromCoords(-23.5505, -46.6333);
  assert.equal(br.countryCode, 'BR');
  assert.equal(br.currency, 'BRL');
  assert.equal(br.distanceUnit, 'km');
});

test('resolveCityOrGlobalPack snaps to preloaded packs within 50km and synthesizes valid global CityPacks anywhere else', () => {
  // Within 50km of Portland -> matches preloaded portland-transit-mall
  const nearPortland = resolveCityOrGlobalPack({
    lat: 45.52,
    lon: -122.68,
    packs: SAMPLE_CITY_PACKS,
  });
  assert.equal(nearPortland.matchedPreloaded, true);
  assert.equal(nearPortland.pack.city.id, 'portland-transit-mall');
  assert.equal(nearPortland.pack.city.distanceUnit, 'miles');

  // Tokyo -> synthesizes schema-valid global CityPack
  const tokyo = resolveCityOrGlobalPack({
    lat: 35.6812,
    lon: 139.7671,
    packs: SAMPLE_CITY_PACKS,
    cityName: 'Tokyo',
  });
  assert.equal(tokyo.matchedPreloaded, false);
  assert.equal(tokyo.country.countryCode, 'JP');
  assert.equal(tokyo.pack.city.country, 'Japan');
  assert.equal(tokyo.pack.city.currency, 'JPY');
  assert.equal(tokyo.pack.city.distanceUnit, 'km');
  assert.equal(CityPackSchema.safeParse(tokyo.pack).success, true);

  // Arbitrary remote coordinate -> still produces valid CityPack
  const remote = buildGlobalCityPackForLocation({ lat: -41.2865, lon: 174.7762, cityName: 'Wellington' });
  assert.equal(CityPackSchema.safeParse(remote).success, true);
});
