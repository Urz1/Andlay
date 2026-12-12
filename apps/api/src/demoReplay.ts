import { SAMPLE_CITY_PACKS, type CityPack, type TransitStop } from '@inclusive-mobility/shared';
import { DEMO_REPLAY_DRIVERS } from './store.js';

const DEMO_DRIVER_NAME = 'Abebe (demo driver)';

const API_URL = process.env.EXPO_PUBLIC_API_URL ?? process.env.API_URL ?? 'http://localhost:4000';
const ADMIN_TOKEN = process.env.IM_ADMIN_TOKEN ?? '';

function parseArgs(argv: string[]) {
  let cityId = process.env.CITY_ID ?? 'addis-piassa-corridor';
  let intervalMs = Number(process.env.REPLAY_INTERVAL_MS ?? 1200);
  let once = false;
  for (const arg of argv) {
    if (arg.startsWith('--city=')) cityId = arg.slice('--city='.length);
    else if (arg === '--fast') intervalMs = 200;
    else if (arg === '--once') once = true;
  }
  return { cityId, intervalMs, once };
}

function interpolateCoords(a: TransitStop, b: TransitStop, steps: number): Array<{ lat: number; lon: number; label: string }> {
  const lat1 = a.lat ?? 0;
  const lon1 = a.lon ?? 0;
  const lat2 = b.lat ?? lat1;
  const lon2 = b.lon ?? lon1;
  const pts: Array<{ lat: number; lon: number; label: string }> = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    pts.push({
      lat: Number((lat1 + (lat2 - lat1) * t).toFixed(6)),
      lon: Number((lon1 + (lon2 - lon1) * t).toFixed(6)),
      label: i === 0 ? a.name : i === steps ? b.name : `${a.name} -> ${b.name} (${Math.round(t * 100)}%)`,
    });
  }
  return pts;
}

function computeHeadingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const rLat1 = (lat1 * Math.PI) / 180;
  const rLat2 = (lat2 * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(rLat2);
  const x = Math.cos(rLat1) * Math.sin(rLat2) - Math.sin(rLat1) * Math.cos(rLat2) * Math.cos(dLon);
  return (Math.round((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
}

/**
 * Returns a registered, active driver for the replay. Seeded cities use a stable
 * demo driver (see DEMO_REPLAY_DRIVERS in store.ts) bound to a verified
 * step-free vehicle; other cities get one registered on first run and reused.
 */
async function ensureDemoDriver(
  cityId: string,
  routeId: string,
): Promise<{ driverId: string; pin: string }> {
  const seededPin = process.env.DEMO_DRIVER_PIN ?? '1234';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (ADMIN_TOKEN) headers['x-admin-token'] = ADMIN_TOKEN;
  const seededId = DEMO_REPLAY_DRIVERS[cityId];

  const listRes = await fetch(`${API_URL}/v1/admin/drivers?cityId=${encodeURIComponent(cityId)}`, { headers });
  if (listRes.ok) {
    const body = (await listRes.json()) as {
      drivers?: Array<{ driverId: string; name: string; active: boolean }>;
    };
    const candidates = (body.drivers ?? []).filter(
      (d) => d.active && (d.driverId === seededId || d.name === DEMO_DRIVER_NAME),
    );
    for (const existing of candidates) {
      // Non-seeded demo drivers get a random PIN when registered; only reuse one we can sign in as.
      if (existing.driverId === seededId) return { driverId: existing.driverId, pin: seededPin };
      const probe = await fetch(`${API_URL}/v1/drivers/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driverId: existing.driverId, pin: seededPin }),
      });
      if (probe.ok) return { driverId: existing.driverId, pin: seededPin };
    }
  } else if (seededId) {
    // Admin list needs auth in strict mode; seeded drivers exist regardless.
    return { driverId: seededId, pin: seededPin };
  }

  const regRes = await fetch(`${API_URL}/v1/admin/drivers`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      cityId,
      name: DEMO_DRIVER_NAME,
      assignedRouteId: routeId,
      pin: seededPin,
    }),
  });
  if (!regRes.ok) {
    console.error(
      `[demo:replay] Could not register a demo driver for ${cityId} (HTTP ${regRes.status}). ` +
        'Set IM_ADMIN_TOKEN if the API requires admin auth.',
    );
    process.exit(1);
  }
  const created = (await regRes.json()) as { driver: { driverId: string; pin?: string } };
  return { driverId: created.driver.driverId, pin: created.driver.pin ?? seededPin };
}

async function runReplay() {
  const { cityId, intervalMs, once } = parseArgs(process.argv.slice(2));
  let pack: CityPack | undefined = SAMPLE_CITY_PACKS[cityId];

  try {
    const res = await fetch(`${API_URL}/v1/cities/${encodeURIComponent(cityId)}/pack`);
    if (res.ok) pack = (await res.json()) as CityPack;
  } catch {
    // Fall back to bundled pack metadata if API not yet warmed
  }

  if (!pack || pack.routes.length === 0) {
    console.error(`City pack "${cityId}" not found or has no routes.`);
    process.exit(1);
  }

  const route = pack.routes[0];
  const stopsById = new Map(pack.stops.map((s) => [s.id, s]));
  const corridorStops = route.stopIds
    .map((id) => stopsById.get(id))
    .filter((s): s is TransitStop => Boolean(s && s.lat !== null && s.lon !== null));

  if (corridorStops.length < 2) {
    console.error(`Route ${route.code} in ${cityId} needs at least 2 geocoded stops.`);
    process.exit(1);
  }

  const demoDriver = await ensureDemoDriver(cityId, route.id);
  const driverId = demoDriver.driverId;
  const loginRes = await fetch(`${API_URL}/v1/drivers/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ driverId, pin: demoDriver.pin }),
  });
  if (!loginRes.ok) {
    console.error(`[demo:replay] Driver sign-in failed (HTTP ${loginRes.status}). Set DEMO_DRIVER_PIN.`);
    process.exit(1);
  }
  const sessionToken = ((await loginRes.json()) as { sessionToken?: string }).sessionToken ?? '';
  const waypoints: Array<{ lat: number; lon: number; label: string }> = [];
  for (let i = 0; i < corridorStops.length - 1; i += 1) {
    waypoints.push(...interpolateCoords(corridorStops[i], corridorStops[i + 1], 4));
  }

  console.log(
    `[demo:replay] Streaming ${waypoints.length} deterministic GPS points for ${cityId} (${route.code}) -> ${API_URL}/v1/drivers/position`,
  );

  do {
    for (let i = 0; i < waypoints.length; i += 1) {
      const curr = waypoints[i];
      const next = waypoints[Math.min(waypoints.length - 1, i + 1)];
      const headingDeg = computeHeadingDeg(curr.lat, curr.lon, next.lat, next.lon);

      const res = await fetch(`${API_URL}/v1/drivers/position`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` },
        body: JSON.stringify({
          driverId,
          cityId,
          routeId: route.id,
          routeCode: route.code,
          directionId: '0',
          headsign: route.name,
          lat: curr.lat,
          lon: curr.lon,
          headingDeg,
          speedKmh: 24,
          isOnline: true,
        }),
      });
      if (!res.ok) {
        console.warn(`[demo:replay] POST /v1/drivers/position -> HTTP ${res.status}`);
      } else {
        console.log(`[demo:replay] (${i + 1}/${waypoints.length}) ${curr.label} [${curr.lat}, ${curr.lon}]`);
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  } while (!once);
}

void runReplay();
