import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CityConfigSchema, CityPackSchema, planAccessibleTrip, SAMPLE_CITY_PACKS } from '../index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../../../..');

async function loadImporter() {
  const mod = await import(path.join(ROOT_DIR, 'scripts/import-corridor.mjs'));
  return mod.importCorridorCsv as (csv: string) => unknown;
}

test('importCorridorCsv preserves unaudited defaults and attaches per-field provenance', async () => {
  const importCorridorCsv = await loadImporter();
  const csvPath = path.join(ROOT_DIR, 'data/addis-corridor-template.csv');
  const csvText = fs.readFileSync(csvPath, 'utf8');
  const pack = CityPackSchema.parse(importCorridorCsv(csvText));

  assert.equal(pack.city.id, 'addis-piassa-corridor');
  assert.equal(pack.city.demo, false);
  assert.equal(pack.stops.length, 10);
  assert.equal(pack.routes.length, 2);

  const piassa = pack.stops[0];
  assert.equal(piassa.lat, null);
  assert.equal(piassa.lon, null);
  assert.equal(piassa.accessibility.curbRampSlopeOk, 'unaudited');
  assert.equal(piassa.accessibility.tactilePavingStatus, 'unaudited');
  assert.equal(piassa.accessibility.provenance?.coordinates.audited, false);
  assert.equal(piassa.accessibility.provenance?.coordinates.confidence, 'unaudited');
});

test('importCorridorCsv records audited evidence when field values are provided', async () => {
  const importCorridorCsv = await loadImporter();
  const sampleCsv = [
    'stop_id,stop_name,route_id,lat,lon,wheelchair_boarding,curb_ramp_ok,tactile_paving,has_shelter,has_seating,has_lighting,safety_rating,announcements,landmark_audio_cue,source,audit_date,confidence,audited',
    'addis-piassa,Piassa,sheger-piassa-jemo,9.0331,38.7501,partial,true,intact,true,false,true,4,none,10m east of crosswalk,Field Audit - Team,2026-12-03,high,true',
    'addis-jemo,Jemo Terminus,sheger-piassa-jemo,8.9601,38.7102,unaudited,unaudited,unaudited,unaudited,unaudited,unaudited,unaudited,unaudited,Unaudited,Field Audit - Team,2026-12-03,unaudited,false',
  ].join('\n');

  const pack = CityPackSchema.parse(importCorridorCsv(sampleCsv));
  const stop = pack.stops[0];
  assert.equal(stop.lat, 9.0331);
  assert.equal(stop.lon, 38.7501);
  assert.equal(stop.accessibility.curbRampSlopeOk, true);
  assert.equal(stop.accessibility.provenance?.curbRampSlopeOk.audited, true);
  assert.equal(stop.accessibility.provenance?.curbRampSlopeOk.confidence, 'high');
  assert.equal(stop.accessibility.provenance?.curbRampSlopeOk.source, 'Field Audit - Team');
});

test('importCorridorCsv flips provenance flags from unaudited to field-audited for addis-corridor-audited.csv', async () => {
  const importCorridorCsv = await loadImporter();
  const auditedCsvPath = path.join(ROOT_DIR, 'data/addis-corridor-audited.csv');
  const csvText = fs.readFileSync(auditedCsvPath, 'utf8');
  const pack = CityPackSchema.parse(importCorridorCsv(csvText));

  assert.equal(pack.stops.length, 10);
  for (const stop of pack.stops) {
    assert.notEqual(stop.lat, null);
    assert.notEqual(stop.lon, null);
    assert.equal(stop.accessibility.opdVerified, true);
    assert.equal(stop.accessibility.provenance?.coordinates.audited, true);
    assert.equal(stop.accessibility.provenance?.coordinates.confidence, 'high');
    assert.notEqual(stop.accessibility.wheelchairBoarding, 'unaudited');
  }
});

test('default addis-piassa-corridor pack is non-demo while synthetic packs remain demo:true', () => {
  assert.equal(SAMPLE_CITY_PACKS['addis-central-spine'].city.demo, false);
  assert.equal(SAMPLE_CITY_PACKS['addis-piassa-corridor'].city.demo, false);
  assert.equal(SAMPLE_CITY_PACKS['metro-corridor'].city.demo, true);
  assert.equal(SAMPLE_CITY_PACKS['regional-hub'].city.demo, true);
});

test('addis-central-spine GTFS pack has directional patterns, ODbL attribution, and unaudited stops', () => {
  const pack = SAMPLE_CITY_PACKS['addis-central-spine'];
  assert.ok(pack.routes.length >= 70);
  assert.ok(pack.stops.length >= 700);
  assert.ok(pack.city.attribution?.includes('ODbL'));
  assert.ok(pack.routes.some((r) => (r.patterns?.length ?? 0) === 2));
  assert.ok(pack.stops.every((s) => s.lat !== null && s.lon !== null));
  assert.ok(pack.stops.every((s) => s.accessibility.wheelchairBoarding === 'unaudited'));
});

test('importGtfsToCityPack is city-independent and preserves audited fields across refreshes', async () => {
  const mod = await import(path.join(ROOT_DIR, 'scripts/import-gtfs.mjs'));
  const importGtfsToCityPack = mod.importGtfsToCityPack as (p: unknown) => unknown;

  const pack = CityPackSchema.parse(
    importGtfsToCityPack({
      config: {
        id: 'kigali-pilot',
        name: 'Kigali Pilot',
        country: 'Rwanda',
        languages: ['en'],
        enabledModes: ['bus', 'wav_ride'],
        currency: 'RWF',
        demo: true,
        defaultFare: 300,
        sourceLabel: 'Kigali GTFS Test',
      },
      stopsTxt: [
        'stop_id,stop_name,stop_lat,stop_lon',
        'k1,Nyabugogo,-1.9397,30.0444',
        'k2,Kimironko,-1.9492,30.1264',
      ].join('\n'),
      routesTxt: [
        'route_id,route_short_name,route_long_name,route_type',
        'r1,101,Nyabugogo - Kimironko,3',
      ].join('\n'),
      tripsTxt: [
        'trip_id,route_id,direction_id,trip_headsign',
        't1,r1,0,Kimironko',
      ].join('\n'),
      stopTimesTxt: [
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
        't1,06:00:00,06:00:00,k1,1',
        't1,06:25:00,06:25:00,k2,2',
      ].join('\n'),
      auditCsvText: [
        'stop_id,wheelchair_boarding,curb_ramp_ok,tactile_paving,has_shelter,has_seating,has_lighting,safety_rating,announcements,landmark_audio_cue,source,audit_date,confidence,audited',
        'k1,full,true,intact,true,true,true,4.5,audio_visual,Main bay ramp,Rwanda OPD,2026-12-03,high,true',
      ].join('\n'),
    }),
  );

  assert.equal(pack.city.currency, 'RWF');
  assert.equal(pack.stops[0].accessibility.opdVerified, true);
  assert.equal(pack.stops[0].accessibility.wheelchairBoarding, 'full');
  assert.equal(pack.stops[1].accessibility.opdVerified, false);
  assert.equal(pack.stops[1].accessibility.wheelchairBoarding, 'unaudited');

  const plan = planAccessibleTrip({
    pack,
    profiles: [],
    originQuery: 'Nyabugogo',
    destinationQuery: 'Kimironko',
  });
  assert.equal(plan.kind, 'transit_route');
  assert.equal(plan.totalFare, 300);
  assert.equal(plan.currency, 'RWF');
});

test('importGtfsToCityPack reads agency, fare_attributes/fare_rules, historical calendar, and unknown stop names', async () => {
  const mod = await import(path.join(ROOT_DIR, 'scripts/import-gtfs.mjs'));
  const importGtfsToCityPack = mod.importGtfsToCityPack as (p: unknown) => unknown;

  const pack = CityPackSchema.parse(
    importGtfsToCityPack({
      config: {
        id: 'kigali-std-test',
        name: 'Kigali Test',
        country: 'Rwanda',
        languages: ['en'],
        enabledModes: ['bus'],
        currency: 'RWF',
        demo: true,
        sourceLabel: 'DT4A Kigali',
      },
      agencyTxt: 'agency_id,agency_name\n1,KBS\n',
      stopsTxt: [
        'stop_id,stop_name,stop_lat,stop_lon',
        's1,Unknown,-1.9438,30.0615',
        's2,Remera,-1.9571,30.1120',
      ].join('\n'),
      routesTxt: 'route_id,agency_id,route_short_name,route_long_name,route_type\nr10,1,101,KBS 101,3\n',
      tripsTxt: 'trip_id,route_id,direction_id\nt1,r10,0\n',
      stopTimesTxt: 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nt1,06:00:00,06:00:00,s1,1\nt1,06:20:00,06:20:00,s2,2\n',
      fareAttributesTxt: 'fare_id,price,currency_type\nf1,341,RWF\n',
      fareRulesTxt: 'fare_id,route_id\nf1,r10\n',
      calendarTxt: 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n0,1,1,1,1,1,0,0,20190225,20210225\n',
      importDate: '2026-12-03',
    }),
  );

  assert.equal(pack.routes[0].operator, 'KBS');
  assert.equal(pack.routes[0].fareEstimateLocal, 341);
  assert.equal(pack.routes[0].fareSource, 'verified');
  assert.equal(pack.routes[0].currency, 'RWF');
  assert.ok(pack.routes[0].dataQuality?.includes('Historical GTFS calendar'));
  assert.equal(pack.stops[0].nameStatus, 'unknown');
  assert.equal(pack.stops[1].nameStatus, 'named');
});

test('importGtfsToCityPack handles multi-agency, single-agency without agency_id, and missing agency metadata', async () => {
  const mod = await import(path.join(ROOT_DIR, 'scripts/import-gtfs.mjs'));
  const importGtfsToCityPack = mod.importGtfsToCityPack as (p: unknown) => unknown;

  const baseGeo = {
    stopsTxt: 'stop_id,stop_name,stop_lat,stop_lon\ns1,Stop A,-1.94,30.05\ns2,Stop B,-1.95,30.06\n',
    tripsTxt: 'trip_id,route_id,direction_id\nt1,r1,0\nt2,r2,0\nt3,r3,0\n',
    stopTimesTxt:
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
      't1,08:00:00,08:00:00,s1,1\nt1,08:10:00,08:10:00,s2,2\n' +
      't2,08:00:00,08:00:00,s1,1\nt2,08:10:00,08:10:00,s2,2\n' +
      't3,08:00:00,08:00:00,s1,1\nt3,08:10:00,08:10:00,s2,2\n',
  };

  // Multi-agency (KBS, RFTC, Royal Express)
  const multi = CityPackSchema.parse(
    importGtfsToCityPack({
      ...baseGeo,
      config: { id: 'multi-ag', name: 'Multi', country: 'RW', languages: ['en'], enabledModes: ['bus'], currency: 'RWF' },
      agencyTxt:
        'agency_id,agency_name,agency_url,agency_timezone\n' +
        '1,KBS,https://kbs.rw,Africa/Kigali\n' +
        '2,Royal Express,https://royal.rw,Africa/Kigali\n' +
        '3,RFTC,,Africa/Kigali\n',
      routesTxt:
        'route_id,agency_id,route_short_name,route_long_name,route_type\n' +
        'r1,1,101,Route 101,3\n' +
        'r2,2,201,Route 201,3\n' +
        'r3,3,301,Route 301,3\n',
    }),
  );
  assert.equal(multi.agencies?.length, 3);
  assert.equal(multi.routes[0].operator, 'KBS');
  assert.equal(multi.routes[0].agencyUrl, 'https://kbs.rw');
  assert.equal(multi.routes[0].agencyTimezone, 'Africa/Kigali');
  assert.equal(multi.routes[1].operator, 'Royal Express');
  assert.equal(multi.routes[2].operator, 'RFTC');

  // Single-agency GTFS without agency_id
  const singleNoId = CityPackSchema.parse(
    importGtfsToCityPack({
      ...baseGeo,
      config: { id: 'single-ag', name: 'Single', country: 'ET', languages: ['en'], enabledModes: ['bus'], currency: 'ETB' },
      agencyTxt: 'agency_name,agency_url,agency_timezone\nSole Transit,https://sole.example,Africa/Addis_Ababa\n',
      routesTxt: 'route_id,route_short_name,route_long_name,route_type\nr1,1,Line 1,3\n',
    }),
  );
  assert.equal(singleNoId.routes[0].operator, 'Sole Transit');
  assert.equal(singleNoId.routes[0].agencyTimezone, 'Africa/Addis_Ababa');

  // Missing agency.txt entirely
  const missingAgency = CityPackSchema.parse(
    importGtfsToCityPack({
      ...baseGeo,
      config: { id: 'no-ag', name: 'NoAg', country: 'ET', languages: ['en'], enabledModes: ['bus'], currency: 'ETB' },
      routesTxt: 'route_id,route_short_name,route_long_name,route_type\nr1,1,Line 1,3\n',
    }),
  );
  assert.equal(missingAgency.routes[0].operator, 'Transit Operator');
  // Missing fare files must NEVER invent a fare
  assert.equal(missingAgency.routes[0].fareSource, 'unavailable');
  assert.equal(missingAgency.routes[0].fareEstimateLocal, 0);
});

test('importGtfsToCityPack supports multiple fare products, seasonal/weekday/weekend calendars, and stop identity resolution', async () => {
  const mod = await import(path.join(ROOT_DIR, 'scripts/import-gtfs.mjs'));
  const importGtfsToCityPack = mod.importGtfsToCityPack as (p: unknown) => unknown;

  const pack = CityPackSchema.parse(
    importGtfsToCityPack({
      config: {
        id: 'full-gtfs-test',
        name: 'Full GTFS Test',
        country: 'RW',
        languages: ['en'],
        enabledModes: ['bus'],
        currency: 'RWF',
        maxTransferWalkMeters: 250,
      },
      agencyTxt: 'agency_id,agency_name,agency_timezone\n1,KBS,Africa/Kigali\n',
      stopsTxt: [
        'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,wheelchair_boarding',
        'st_hub,Kimironko Terminal,-1.94920,30.12640,1,,1',
        'bay_a,Unknown,-1.94922,30.12642,0,st_hub,0',
        'bay_b,Unknown,-1.94925,30.12645,0,st_hub,',
        's_end,Nyabugogo,-1.93970,30.04440,0,,',
      ].join('\n'),
      routesTxt: 'route_id,agency_id,route_short_name,route_long_name,route_type\nr1,1,101,Kimironko - Nyabugogo,3\n',
      tripsTxt: [
        'trip_id,route_id,service_id,direction_id',
        't_wk,r1,wk_season,0',
        't_we,r1,we_expired,0',
      ].join('\n'),
      stopTimesTxt: [
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
        't_wk,07:00:00,07:00:00,bay_a,1',
        't_wk,07:25:00,07:25:00,s_end,2',
        't_we,08:00:00,08:00:00,bay_b,1',
        't_we,08:25:00,08:25:00,s_end,2',
      ].join('\n'),
      fareAttributesTxt: [
        'fare_id,price,currency_type,payment_method,transfers,agency_id',
        'f_std,220,RWF,0,0,1',
        'f_exp,517,RWF,1,1,1',
      ].join('\n'),
      fareRulesTxt: 'fare_id,route_id\nf_std,r1\nf_exp,r1\n',
      calendarTxt: [
        'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
        'wk_season,1,1,1,1,1,0,0,20260101,20271231',
        'we_expired,0,0,0,0,0,1,1,20190101,20200101',
      ].join('\n'),
      calendarDatesTxt: 'service_id,date,exception_type\nwk_season,20261225,2\n',
      importDate: '2026-12-03',
    }),
  );

  // Configurable transfer threshold preserved
  assert.equal(pack.city.maxTransferWalkMeters, 250);

  // Multiple fare products preserved
  assert.equal(pack.routes[0].fareProducts?.length, 2);
  assert.equal(pack.routes[0].fareSource, 'verified');
  assert.equal(pack.routes[0].fareEstimateLocal, 220);

  // Weekday vs weekend patterns are NOT merged
  assert.equal(pack.routes[0].patterns?.length, 2);
  const classes = pack.routes[0].patterns?.map((p) => p.serviceClass).sort();
  assert.deepEqual(classes, ['weekday', 'weekend']);
  assert.equal(pack.serviceValidity?.status, 'partial');

  // Parent station inheritance preserves gtfsStopId & never auto-merges physical bays
  const bayA = pack.stops.find((s) => s.id === 'bay_a');
  const bayB = pack.stops.find((s) => s.id === 'bay_b');
  assert.ok(bayA && bayB);
  assert.equal(bayA.name, 'Kimironko Terminal');
  assert.equal(bayA.nameSource, 'parent_station');
  assert.equal(bayA.accessibility.wheelchairBoarding, 'full');
  assert.ok((pack.stopConsolidationCandidates?.length ?? 0) >= 1);
  assert.equal(pack.stopConsolidationCandidates?.[0].status, 'candidate');
  assert.equal(pack.stopConsolidationCandidates?.[0].parentStationId, 'st_hub');
});

test('Addis Central Spine and Kigali Dry packs validate with upgraded multi-agency and fare metadata', () => {
  const addis = CityPackSchema.parse(SAMPLE_CITY_PACKS['addis-central-spine']);
  assert.ok(addis.routes.some((r) => r.operator === 'Anbessa'));
  assert.ok(addis.routes.some((r) => r.operator === 'Sheger'));
  assert.ok(addis.routes.some((r) => r.operator === 'Addis Light Rail'));

  const kigaliPath = path.join(ROOT_DIR, 'data/fixtures/kigali.json');
  if (fs.existsSync(kigaliPath)) {
    const kigali = CityPackSchema.parse(JSON.parse(fs.readFileSync(kigaliPath, 'utf8')));
    assert.equal(kigali.city.id, 'kigali');
    assert.equal(kigali.city.countryCode, 'RW');
    assert.equal(kigali.city.timezone, 'Africa/Kigali');
    assert.equal(kigali.stops.length, 2607);
    assert.equal(kigali.routes.length, 55);
    assert.equal(kigali.transfers?.length ?? 0, 0);
    assert.equal(kigali.serviceValidity?.status, 'historical');
    const ops = new Set(kigali.routes.map((r) => r.operator));
    assert.ok(ops.has('KBS'));
    assert.ok(ops.has('Royal Express'));
    assert.ok(kigali.routes.some((r) => r.fareSource === 'verified' && r.fareEstimateLocal >= 220 && r.fareEstimateLocal <= 517));
  }
});

test('CityConfigSchema accepts minimal optional config and rejects invalid city config', () => {
  const minimal = CityConfigSchema.safeParse({
    id: 'kampala-min',
    name: 'Kampala Minimal',
    country: 'Uganda',
    languages: ['en'],
    enabledModes: ['bus'],
    currency: 'UGX',
    supportsLiveGtfsRt: false,
  });
  assert.equal(minimal.success, true);

  const missingCurrency = CityConfigSchema.safeParse({
    id: 'bad-city',
    name: 'Bad City',
    country: 'Test',
    languages: ['en'],
    enabledModes: ['bus'],
    supportsLiveGtfsRt: false,
  });
  assert.equal(missingCurrency.success, false);

  const badWalkCap = CityConfigSchema.safeParse({
    id: 'bad-walk',
    name: 'Bad Walk',
    country: 'Test',
    languages: ['en'],
    enabledModes: ['bus'],
    currency: 'USD',
    supportsLiveGtfsRt: false,
    maxTransferWalkMeters: -50,
  });
  assert.equal(badWalkCap.success, false);
});
