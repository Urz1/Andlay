import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function parseBoolOrUnaudited(val) {
  const v = (val ?? '').trim().toLowerCase();
  if (v === 'true' || v === 'yes' || v === '1') return true;
  if (v === 'false' || v === 'no' || v === '0') return false;
  return 'unaudited';
}

function parseNumberOrNull(val) {
  const v = (val ?? '').trim();
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function parseSafetyOrUnaudited(val) {
  const v = (val ?? '').trim().toLowerCase();
  if (!v || v === 'unaudited') return 'unaudited';
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : 'unaudited';
}

function parseEnumOrUnaudited(val, allowed) {
  const v = (val ?? '').trim().toLowerCase();
  return allowed.includes(v) ? v : 'unaudited';
}

export function importCorridorCsv(csvText) {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error('CSV must contain a header row and at least one stop row.');
  }

  const headers = lines[0].split(',').map((h) => h.trim());
  const rows = lines.slice(1).map((line) => {
    const cells = line.split(',');
    const record = {};
    headers.forEach((h, i) => {
      record[h] = (cells[i] ?? '').trim();
    });
    return record;
  });

  const routeStops = {
    'sheger-piassa-yeka-abado': [],
    'sheger-piassa-jemo': [],
  };

  const stops = rows.map((row) => {
    const lat = parseNumberOrNull(row.lat);
    const lon = parseNumberOrNull(row.lon);
    const audited = row.audited?.toLowerCase() === 'true';
    const source = row.source || 'Field Audit CSV';
    const date = row.audit_date || new Date().toISOString().slice(0, 10);
    const confidence = parseEnumOrUnaudited(row.confidence, ['high', 'medium', 'low', 'unaudited']);

    const makeProv = (isSet) => ({
      source,
      date,
      confidence: isSet ? (confidence === 'unaudited' && audited ? 'high' : confidence) : 'unaudited',
      audited: isSet && audited,
    });

    const wheelchairBoarding = parseEnumOrUnaudited(row.wheelchair_boarding, [
      'none',
      'partial',
      'full',
      'unaudited',
    ]);
    const curbRampSlopeOk = parseBoolOrUnaudited(row.curb_ramp_ok);
    const tactilePavingStatus = parseEnumOrUnaudited(row.tactile_paving, [
      'intact',
      'degraded',
      'absent',
      'unaudited',
    ]);
    const hasShelter = parseBoolOrUnaudited(row.has_shelter);
    const hasSeating = parseBoolOrUnaudited(row.has_seating);
    const hasLighting = parseBoolOrUnaudited(row.has_lighting);
    const safetyRating = parseSafetyOrUnaudited(row.safety_rating);
    const announcements = parseEnumOrUnaudited(row.announcements, [
      'audio_visual',
      'audio_only',
      'visual_only',
      'none',
      'unaudited',
    ]);

    const routesForStop = (row.route_id || '')
      .split(';')
      .map((r) => r.trim())
      .filter(Boolean);
    for (const rId of routesForStop) {
      if (routeStops[rId]) routeStops[rId].push(row.stop_id);
    }

    return {
      id: row.stop_id,
      cityId: 'addis-piassa-corridor',
      name: row.stop_name,
      lat,
      lon,
      accessibility: {
        wheelchairBoarding,
        curbRampSlopeOk,
        tactilePavingStatus,
        hasShelter,
        hasSeating,
        hasLighting,
        safetyRating,
        announcements,
        landmarkAudioCue:
          row.landmark_audio_cue || 'Unaudited — record landmark cue during field audit.',
        opdVerified: audited,
        provenance: {
          coordinates: makeProv(lat !== null && lon !== null),
          wheelchairBoarding: makeProv(wheelchairBoarding !== 'unaudited'),
          curbRampSlopeOk: makeProv(curbRampSlopeOk !== 'unaudited'),
          tactilePavingStatus: makeProv(tactilePavingStatus !== 'unaudited'),
          hasShelter: makeProv(hasShelter !== 'unaudited'),
          hasSeating: makeProv(hasSeating !== 'unaudited'),
          hasLighting: makeProv(hasLighting !== 'unaudited'),
          safetyRating: makeProv(safetyRating !== 'unaudited'),
          announcements: makeProv(announcements !== 'unaudited'),
        },
      },
      dataSource: audited ? 'scheduled_estimate' : 'simulated',
      dataQuality: audited
        ? `Field-audited on ${date} (${source}).`
        : `Unaudited corridor template (${source}); do not treat accessibility fields as verified.`,
    };
  });

  const routes = [
    {
      id: 'sheger-piassa-yeka-abado',
      cityId: 'addis-piassa-corridor',
      code: 'SH-YA',
      name: 'Piassa — Yeka Abado (Sheger Corridor)',
      mode: 'bus',
      operator: 'Sheger Mass Transit',
      colorHex: '#0F766E',
      stopIds: routeStops['sheger-piassa-yeka-abado'],
      headwayMinutes: 15,
      vehicleAccessibility: {
        floorType: 'standard_step',
        rampOrLift: false,
        audioStopAnnouncements: false,
        visualStopDisplays: false,
        crowdingLevel: 'high',
      },
      fareEstimateLocal: 10,
      currency: 'ETB',
      dataSource: 'scheduled_estimate',
      dataQuality:
        'Route corridor cited in Sheger GIS Audit (2023); headway is a static estimate without live agency GPS.',
    },
    {
      id: 'sheger-piassa-jemo',
      cityId: 'addis-piassa-corridor',
      code: 'SH-JM',
      name: 'Piassa — Jemo (Sheger Corridor)',
      mode: 'bus',
      operator: 'Sheger Mass Transit',
      colorHex: '#1D4ED8',
      stopIds: routeStops['sheger-piassa-jemo'],
      headwayMinutes: 15,
      vehicleAccessibility: {
        floorType: 'standard_step',
        rampOrLift: false,
        audioStopAnnouncements: false,
        visualStopDisplays: false,
        crowdingLevel: 'high',
      },
      fareEstimateLocal: 10,
      currency: 'ETB',
      dataSource: 'scheduled_estimate',
      dataQuality:
        'Route corridor cited in Sheger GIS Audit (2023); headway is a static estimate without live agency GPS.',
    },
  ].filter((r) => r.stopIds.length >= 2);

  return {
    city: {
      id: 'addis-piassa-corridor',
      name: 'Addis Ababa (Piassa–Yeka Abado & Piassa–Jemo)',
      country: 'Ethiopia',
      languages: ['am', 'en', 'om', 'ti'],
      enabledModes: ['bus', 'ev_bus', 'brt_lrt', 'assist_ride', 'wav_ride'],
      currency: 'ETB',
      supportsLiveGtfsRt: false,
      demo: false,
    },
    stops,
    routes,
    hazards: [],
    generatedAtIso: new Date().toISOString(),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inputCsv = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(ROOT_DIR, 'data/addis-corridor-template.csv');
  const outJson = path.join(ROOT_DIR, 'packages/shared/src/addisCorridor.json');

  const csvText = fs.readFileSync(inputCsv, 'utf8');
  const pack = importCorridorCsv(csvText);
  fs.writeFileSync(outJson, JSON.stringify(pack, null, 2) + '\n', 'utf8');
  console.log(
    `Imported ${pack.stops.length} stops and ${pack.routes.length} routes to ${path.relative(ROOT_DIR, outJson)}`,
  );
}
