import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CityPackSchema, SAMPLE_CITY_PACKS } from '../index.js';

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

test('default addis-piassa-corridor pack is non-demo while synthetic packs remain demo:true', () => {
  assert.equal(SAMPLE_CITY_PACKS['addis-piassa-corridor'].city.demo, false);
  assert.equal(SAMPLE_CITY_PACKS['metro-corridor'].city.demo, true);
  assert.equal(SAMPLE_CITY_PACKS['regional-hub'].city.demo, true);
});
