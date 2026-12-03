import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import {
  buildEtaEstimate,
  filterRoutesForProfiles,
  HazardReportSchema,
  INITIAL_SDG_METRICS,
  parseTransitIntent,
  StopAccessibilitySchema,
  type AccessibilityProfile,
  type HazardReport,
} from '@inclusive-mobility/shared';
import { loadApiState, saveApiState } from './store.js';

export interface AppServerOptions {
  dataFilePath?: string;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

export function createAppServer(options: AppServerOptions = {}) {
  const state = loadApiState(options.dataFilePath);
  const cityPackStore = state.cityPacks;
  const hazardStore = state.hazards;
  const crowdBeaconStore = new Map<
    string,
    { minutesAway: number; updatedAtMs: number }
  >();
  const persist = () => saveApiState(state, options.dataFilePath);

  return http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;

    if (req.method === 'GET' && path === '/health') {
      sendJson(res, 200, { status: 'ok', service: 'inclusive-mobility-api' });
      return;
    }

    if (req.method === 'GET' && path === '/v1/cities') {
      sendJson(
        res,
        200,
        Object.values(cityPackStore).map((p) => p.city),
      );
      return;
    }

    const packMatch = path.match(/^\/v1\/cities\/([^/]+)\/pack$/);
    if (req.method === 'GET' && packMatch) {
      const pack = cityPackStore[packMatch[1]];
      if (!pack) {
        sendJson(res, 404, { error: 'City pack not found' });
        return;
      }
      const isDemo = Boolean((pack.city as { demo?: boolean }).demo);
      const source = isDemo ? 'simulated' : 'scheduled_estimate';
      const stopQuality = isDemo
        ? 'Simulated demo stop profile; not a live municipal GIS feed.'
        : 'Static stop accessibility profile.';
      const routeQuality = isDemo
        ? 'Simulated demo route and headway; not a live agency feed.'
        : 'Static route schedule and headway.';

      sendJson(res, 200, {
        ...pack,
        stops: pack.stops.map((s) => ({
          ...s,
          dataSource: s.dataSource ?? source,
          dataQuality: s.dataQuality ?? stopQuality,
        })),
        routes: pack.routes.map((r) => ({
          ...r,
          dataSource: r.dataSource ?? source,
          dataQuality: r.dataQuality ?? routeQuality,
        })),
        hazards: hazardStore.filter((h) => h.cityId === pack.city.id),
      });
      return;
    }

    const stopAuditMatch = path.match(/^\/v1\/cities\/([^/]+)\/stops\/([^/]+)$/);
    if (req.method === 'PATCH' && stopAuditMatch) {
      const pack = cityPackStore[stopAuditMatch[1]];
      const stop = pack?.stops.find((s) => s.id === stopAuditMatch[2]);
      if (!stop) {
        sendJson(res, 404, { error: 'Stop not found' });
        return;
      }
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const parsed = StopAccessibilitySchema.partial().safeParse(body);
      if (!parsed.success) {
        sendJson(res, 400, { error: parsed.error.flatten() });
        return;
      }
      stop.accessibility = { ...stop.accessibility, ...parsed.data };
      const isDemo = Boolean((pack.city as { demo?: boolean }).demo);
      stop.dataSource = stop.dataSource ?? (isDemo ? 'simulated' : 'scheduled_estimate');
      stop.dataQuality =
        stop.dataQuality ??
        (isDemo
          ? 'Simulated demo stop profile updated via OPD audit.'
          : 'OPD-audited stop accessibility profile.');
      persist();
      sendJson(res, 200, stop);
      return;
    }

    const beaconMatch = path.match(/^\/v1\/cities\/([^/]+)\/beacon$/);
    if (req.method === 'POST' && beaconMatch) {
      const pack = cityPackStore[beaconMatch[1]];
      if (!pack) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      const body = (await readJsonBody(req)) as {
        routeId?: string;
        minutesAway?: number;
      };
      const route = pack.routes.find((r) => r.id === body.routeId);
      if (!route || typeof body.minutesAway !== 'number' || body.minutesAway < 0) {
        sendJson(res, 400, { error: 'Valid routeId and non-negative minutesAway required' });
        return;
      }
      crowdBeaconStore.set(`${pack.city.id}:${route.id}`, {
        minutesAway: body.minutesAway,
        updatedAtMs: Date.now(),
      });
      sendJson(res, 201, {
        cityId: pack.city.id,
        routeId: route.id,
        minutesAway: body.minutesAway,
      });
      return;
    }

    const etaMatch = path.match(/^\/v1\/cities\/([^/]+)\/eta$/);
    if (req.method === 'GET' && etaMatch) {
      const pack = cityPackStore[etaMatch[1]];
      if (!pack) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      const profileParam = url.searchParams.get('profile') as AccessibilityProfile | null;
      const stopsById = new Map(pack.stops.map((s) => [s.id, s]));
      const routes = profileParam
        ? filterRoutesForProfiles(pack.routes, stopsById, [profileParam])
        : pack.routes;

      const isDemo = Boolean((pack.city as { demo?: boolean }).demo);
      const etas = routes.map((route) => {
        const beacon = crowdBeaconStore.get(`${pack.city.id}:${route.id}`);
        const freshBeaconMinutes =
          beacon && Date.now() - beacon.updatedAtMs < 15 * 60 * 1000
            ? beacon.minutesAway
            : undefined;
        // No live agency GTFS-RT feed is connected yet; never fabricate liveMinutes.
        return buildEtaEstimate({
          route,
          stopId: route.stopIds[0],
          crowdMinutes: freshBeaconMinutes,
          isDemo,
        });
      });
      sendJson(res, 200, { cityId: pack.city.id, etas });
      return;
    }

    if (req.method === 'POST' && path === '/v1/voice/query') {
      const body = (await readJsonBody(req)) as {
        cityId?: string;
        text?: string;
      };
      const pack = cityPackStore[body.cityId ?? 'addis-piassa-corridor'];
      if (!pack) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      const parsed = parseTransitIntent(body.text ?? '');
      sendJson(res, 200, { cityId: pack.city.id, parsed });
      return;
    }

    if (req.method === 'POST' && path === '/v1/hazards') {
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const parsed = HazardReportSchema.safeParse({
        ...body,
        id: `haz-${Date.now()}`,
        status: 'reported',
        createdAtIso: new Date().toISOString(),
      });
      if (!parsed.success) {
        sendJson(res, 400, { error: parsed.error.flatten() });
        return;
      }
      hazardStore.unshift(parsed.data);
      persist();
      sendJson(res, 201, parsed.data);
      return;
    }

    const hazardPatchMatch = path.match(/^\/v1\/hazards\/([^/]+)$/);
    if (req.method === 'PATCH' && hazardPatchMatch) {
      const hazard = hazardStore.find((h) => h.id === hazardPatchMatch[1]);
      if (!hazard) {
        sendJson(res, 404, { error: 'Hazard not found' });
        return;
      }
      const body = (await readJsonBody(req)) as { status?: HazardReport['status'] };
      if (
        body.status !== 'reported' &&
        body.status !== 'opd_verified' &&
        body.status !== 'resolved'
      ) {
        sendJson(res, 400, { error: 'Invalid hazard status' });
        return;
      }
      hazard.status = body.status;
      persist();
      sendJson(res, 200, hazard);
      return;
    }

    if (req.method === 'POST' && path === '/v1/sdg/trips') {
      state.extraAccessibleTrips += 1;
      persist();
      sendJson(res, 201, {
        sdg11AccessibleTripsCompleted:
          INITIAL_SDG_METRICS.sdg11AccessibleTripsCompleted +
          state.extraAccessibleTrips,
      });
      return;
    }

    if (req.method === 'GET' && path === '/v1/sdg/metrics') {
      const allStops = Object.values(cityPackStore).flatMap((p) => p.stops);
      const verifiedStops = allStops.filter((s) => s.accessibility.opdVerified).length;
      const verifiedPct =
        allStops.length > 0 ? Math.round((verifiedStops / allStops.length) * 100) : 0;

      sendJson(res, 200, {
        ...INITIAL_SDG_METRICS,
        sdg11VerifiedAccessibleStopsPct: verifiedPct,
        sdg11AccessibleTripsCompleted:
          INITIAL_SDG_METRICS.sdg11AccessibleTripsCompleted +
          state.extraAccessibleTrips,
        sdg9HazardsReported: hazardStore.length,
        sdg9HazardsResolved: hazardStore.filter((h) => h.status === 'resolved').length,
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/ussd') {
      const body = (await readJsonBody(req)) as { cityId?: string };
      const pack = cityPackStore[body.cityId ?? 'addis-piassa-corridor'];
      const topRoute = pack?.routes[0];
      const text = topRoute
        ? `CON ${pack.city.name} Transit\n1. ${topRoute.code}: ${topRoute.headwayMinutes}m headway (${topRoute.fareEstimateLocal} ${topRoute.currency})`
        : 'END City not available';
      sendJson(res, 200, { ussdResponse: text });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });
}
