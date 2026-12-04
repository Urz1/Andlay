import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import {
  buildEtaEstimate,
  calculateConcessionFare,
  CONCESSION_CONFIG,
  EligibilityTierSchema,
  filterRoutesForProfiles,
  findNearbyStops,
  getRoutePatterns,
  HazardReportSchema,
  INITIAL_SDG_METRICS,
  JourneyPreferenceSchema,
  parseTransitIntent,
  planAccessibleTrip,
  SimulatedProvider,
  StopAccessibilitySchema,
  type AccessibilityProfile,
  type EligibilityTier,
  type HazardReport,
  type JourneyPreference,
} from '@inclusive-mobility/shared';
import { getCityPack, loadApiState, saveApiState } from './store.js';

export interface AppServerOptions {
  dataFilePath?: string;
  adminToken?: string;
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, If-None-Match, Authorization, x-admin-token',
    'Access-Control-Expose-Headers': 'ETag',
    ...extraHeaders,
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
  const requiredAdminToken = options.adminToken ?? process.env.IM_ADMIN_TOKEN;
  const paymentProvider = new SimulatedProvider();
  const crowdBeaconStore = new Map<
    string,
    { minutesAway: number; updatedAtMs: number }
  >();
  const persist = () => saveApiState(state, options.dataFilePath);
  const isAdminAuthorized = (req: IncomingMessage): boolean => {
    if (!requiredAdminToken) return true;
    const headerToken = req.headers['x-admin-token'];
    const authHeader = req.headers.authorization;
    return (
      headerToken === requiredAdminToken ||
      authHeader === `Bearer ${requiredAdminToken}`
    );
  };

  return http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, If-None-Match, Authorization, x-admin-token',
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
      sendJson(res, 200, Object.values(state.cityRegistry));
      return;
    }

    const cityMetaMatch = path.match(/^\/v1\/cities\/([^/]+)$/);
    if (req.method === 'GET' && cityMetaMatch) {
      const meta = state.cityRegistry[cityMetaMatch[1]];
      if (!meta) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      sendJson(res, 200, meta);
      return;
    }

    const packMatch = path.match(/^\/v1\/cities\/([^/]+)\/pack$/);
    if (req.method === 'GET' && packMatch) {
      const pack = getCityPack(state, packMatch[1]);
      if (!pack) {
        sendJson(res, 404, { error: 'City pack not found' });
        return;
      }
      const cityHazards = hazardStore.filter((h) => h.cityId === pack.city.id);
      const etag = `"${pack.city.packVersion ?? pack.generatedAtIso}-${pack.stops.length}-${cityHazards.length}"`;
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, {
          ETag: etag,
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'ETag',
        });
        res.end();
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

      sendJson(
        res,
        200,
        {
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
          hazards: cityHazards,
        },
        {
          ETag: etag,
          'Cache-Control': 'public, max-age=300',
        },
      );
      return;
    }

    const stopAuditMatch = path.match(/^\/v1\/cities\/([^/]+)\/stops\/([^/]+)$/);
    if (req.method === 'PATCH' && stopAuditMatch) {
      if (!isAdminAuthorized(req)) {
        sendJson(res, 401, { error: 'Admin authorization required' });
        return;
      }
      const pack = getCityPack(state, stopAuditMatch[1]);
      const stop = pack?.stops.find((s) => s.id === stopAuditMatch[2]);
      if (!pack || !stop) {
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
      if (parsed.data.opdVerified) {
        const auditDate = new Date().toISOString().slice(0, 10);
        stop.accessibility.provenance = {
          ...(stop.accessibility.provenance ?? {}),
          wheelchairBoarding: {
            source: 'OPD Admin Portal',
            date: auditDate,
            confidence: 'high',
            audited: true,
          },
        };
      }
      const isDemo = Boolean((pack.city as { demo?: boolean }).demo);
      stop.dataSource = stop.dataSource ?? (isDemo ? 'simulated' : 'scheduled_estimate');
      stop.dataQuality =
        stop.dataQuality ??
        (isDemo
          ? 'Simulated demo stop profile updated via OPD audit.'
          : 'OPD-audited stop accessibility profile.');
      state.stopAudits[pack.city.id] = state.stopAudits[pack.city.id] ?? {};
      state.stopAudits[pack.city.id][stop.id] = stop.accessibility;
      persist();
      sendJson(res, 200, stop);
      return;
    }

    const beaconMatch = path.match(/^\/v1\/cities\/([^/]+)\/beacon$/);
    if (req.method === 'POST' && beaconMatch) {
      const pack = getCityPack(state, beaconMatch[1]);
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
      const pack = getCityPack(state, etaMatch[1]);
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
        const primaryStopId =
          getRoutePatterns(route)[0]?.stopIds[0] ?? route.stopIds[0];
        return buildEtaEstimate({
          route,
          stopId: primaryStopId,
          crowdMinutes: freshBeaconMinutes,
          isDemo,
        });
      });
      sendJson(res, 200, { cityId: pack.city.id, etas });
      return;
    }

    const nearbyMatch = path.match(/^\/v1\/cities\/([^/]+)\/nearby$/);
    if (req.method === 'GET' && nearbyMatch) {
      const pack = getCityPack(state, nearbyMatch[1]);
      if (!pack) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      const lat = Number(url.searchParams.get('lat'));
      const lon = Number(url.searchParams.get('lon'));
      const radius = Number(url.searchParams.get('radius') ?? '600');
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        sendJson(res, 400, { error: 'Valid numeric lat and lon query params required' });
        return;
      }
      const stops = findNearbyStops(
        pack,
        lat,
        lon,
        Number.isFinite(radius) && radius > 0 ? radius : 600,
      );
      sendJson(res, 200, { cityId: pack.city.id, stops });
      return;
    }

    const planMatch = path.match(/^\/v1\/cities\/([^/]+)\/plan$/);
    if (req.method === 'POST' && planMatch) {
      const pack = getCityPack(state, planMatch[1]);
      if (!pack) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      const body = (await readJsonBody(req)) as {
        profiles?: AccessibilityProfile[];
        originQuery?: string;
        destinationQuery?: string;
        originCoords?: { lat: number; lon: number };
        destCoords?: { lat: number; lon: number };
        preference?: string;
        maxWalkingMeters?: number;
      };
      const prefParsed = JourneyPreferenceSchema.safeParse(body.preference);
      const preference: JourneyPreference = prefParsed.success
        ? prefParsed.data
        : 'balanced';
      const cityPackWithLiveHazards = {
        ...pack,
        hazards: hazardStore.filter((h) => h.cityId === pack.city.id),
      };
      const plan = planAccessibleTrip({
        pack: cityPackWithLiveHazards,
        profiles: Array.isArray(body.profiles) ? body.profiles : [],
        originQuery: body.originQuery,
        destinationQuery: body.destinationQuery,
        originCoords: body.originCoords,
        destCoords: body.destCoords,
        preference,
        maxWalkingMeters: body.maxWalkingMeters,
      });
      sendJson(res, 200, { cityId: pack.city.id, preference, plan });
      return;
    }

    if (req.method === 'POST' && path === '/v1/voice/query') {
      const body = (await readJsonBody(req)) as {
        cityId?: string;
        text?: string;
      };
      const fallbackId = Object.keys(state.cityRegistry)[0] ?? 'addis-central-spine';
      const pack = getCityPack(state, body.cityId ?? fallbackId);
      if (!pack) {
        sendJson(res, 404, { error: 'City not found' });
        return;
      }
      const parsed = parseTransitIntent(body.text ?? '', pack.city.stopAliases);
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
      if (!isAdminAuthorized(req)) {
        sendJson(res, 401, { error: 'Admin authorization required' });
        return;
      }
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
      const safetyRatedStops = allStops.filter(
        (s) => typeof s.accessibility.safetyRating === 'number',
      ).length;
      const safetyRatedPct =
        allStops.length > 0 ? Math.round((safetyRatedStops / allStops.length) * 100) : 0;

      sendJson(res, 200, {
        ...INITIAL_SDG_METRICS,
        sdg11VerifiedAccessibleStopsPct: verifiedPct,
        sdg5SafetyRatedStopsPct: safetyRatedPct,
        sdg11AccessibleTripsCompleted:
          INITIAL_SDG_METRICS.sdg11AccessibleTripsCompleted +
          state.extraAccessibleTrips,
        sdg9HazardsReported: hazardStore.length,
        sdg9HazardsResolved: hazardStore.filter((h) => h.status === 'resolved').length,
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/vouchers/issue') {
      if (!isAdminAuthorized(req)) {
        sendJson(res, 401, { error: 'Admin authorization required' });
        return;
      }
      const body = (await readJsonBody(req)) as {
        cityId?: string;
        riderId?: string;
        tier?: string;
        currency?: string;
        amount?: number;
        amountEtb?: number;
        monthlyCap?: number;
        monthlyCapEtb?: number;
      };
      const tierParsed = EligibilityTierSchema.safeParse(body.tier);
      const rawAmount = body.amount ?? body.amountEtb;
      const rawCap = body.monthlyCap ?? body.monthlyCapEtb;
      const cityPack = body.cityId ? getCityPack(state, body.cityId) : undefined;
      const currency = body.currency ?? cityPack?.city.currency ?? 'ETB';
      if (
        !body.riderId?.trim() ||
        !tierParsed.success ||
        typeof rawAmount !== 'number' ||
        rawAmount <= 0
      ) {
        sendJson(res, 400, {
          error: 'Valid riderId, tier, and positive amount required',
        });
        return;
      }

      const riderId = body.riderId.trim();
      const tier = tierParsed.data;
      const credit = await paymentProvider.issueCredit({
        riderId,
        amount: rawAmount,
        amountEtb: rawAmount,
        currency,
      });
      if (!credit.ok) {
        sendJson(res, 400, { error: 'Payment provider rejected credit' });
        return;
      }

      const cityRule = cityPack?.city.concessionRules?.[tier];
      const existing = state.vouchers.find(
        (v) => v.riderId === riderId && v.tier === tier,
      );
      const nowIso = new Date().toISOString();
      const resolvedCap =
        typeof rawCap === 'number' && rawCap >= 0
          ? rawCap
          : cityRule?.monthlyCap === null
            ? null
            : (cityRule?.monthlyCap ?? CONCESSION_CONFIG[tier].monthlyCapEtb);
      const voucher = existing
        ? (() => {
            const nextBal = Math.round(((existing.balance ?? existing.balanceEtb) + rawAmount) * 100) / 100;
            existing.balance = nextBal;
            existing.balanceEtb = nextBal;
            if (typeof rawCap === 'number' && rawCap >= 0) {
              existing.monthlyCap = rawCap;
              existing.monthlyCapEtb = rawCap;
            }
            return existing;
          })()
        : {
            id: `vch-${Date.now()}`,
            riderId,
            tier,
            currency,
            balance: Math.round(rawAmount * 100) / 100,
            monthlyCap: resolvedCap,
            subsidyUsedThisMonth: 0,
            balanceEtb: Math.round(rawAmount * 100) / 100,
            monthlyCapEtb: resolvedCap ?? 0,
            subsidyUsedThisMonthEtb: 0,
            simulated: true as const,
            createdAtIso: nowIso,
          };

      if (!existing) {
        state.vouchers.unshift(voucher);
      }

      const roundedAmt = Math.round(rawAmount * 100) / 100;
      const entry = {
        id: `led-${Date.now()}`,
        voucherId: voucher.id,
        riderId,
        tier,
        currency: voucher.currency ?? currency,
        type: 'issue' as const,
        amount: roundedAmt,
        subsidy: 0,
        riderPaid: 0,
        amountEtb: roundedAmt,
        subsidyEtb: 0,
        riderPaidEtb: 0,
        provider: paymentProvider.name,
        simulated: true as const,
        createdAtIso: nowIso,
      };
      state.voucherLedger.unshift(entry);
      persist();
      sendJson(res, 201, { voucher, entry, simulated: true });
      return;
    }

    if (req.method === 'POST' && path === '/v1/vouchers/redeem') {
      if (!isAdminAuthorized(req)) {
        sendJson(res, 401, { error: 'Admin authorization required' });
        return;
      }
      const body = (await readJsonBody(req)) as {
        riderId?: string;
        baseFare?: number;
        baseFareEtb?: number;
        idempotencyKey?: string;
      };
      const headerKey = req.headers['idempotency-key'];
      const idempotencyKey =
        body.idempotencyKey?.trim() ||
        (typeof headerKey === 'string' ? headerKey.trim() : undefined);
      const rawBaseFare = body.baseFare ?? body.baseFareEtb;
      if (
        !body.riderId?.trim() ||
        typeof rawBaseFare !== 'number' ||
        rawBaseFare < 0
      ) {
        sendJson(res, 400, {
          error: 'Valid riderId and non-negative baseFare required',
        });
        return;
      }

      const riderId = body.riderId.trim();
      const voucher = state.vouchers.find((v) => v.riderId === riderId);
      if (!voucher) {
        sendJson(res, 404, { error: 'Voucher not found for riderId' });
        return;
      }

      if (idempotencyKey) {
        const existingEntry = state.voucherLedger.find(
          (e) =>
            e.type === 'redeem' &&
            e.riderId === riderId &&
            e.idempotencyKey === idempotencyKey,
        );
        if (existingEntry) {
          sendJson(res, 200, {
            voucher,
            entry: existingEntry,
            idempotentReplay: true,
            simulated: true,
          });
          return;
        }
      }

      const calc = calculateConcessionFare({
        baseFare: rawBaseFare,
        currency: voucher.currency ?? 'ETB',
        tier: voucher.tier,
        subsidyUsedThisMonth: voucher.subsidyUsedThisMonth ?? voucher.subsidyUsedThisMonthEtb,
        monthlyCapOverride: voucher.monthlyCap === null ? null : (voucher.monthlyCap ?? voucher.monthlyCapEtb),
      });

      const currentBal = voucher.balance ?? voucher.balanceEtb;
      if (currentBal < calc.subsidy) {
        sendJson(res, 400, { error: 'Insufficient voucher balance' });
        return;
      }

      await paymentProvider.settleFare({
        riderId,
        amount: calc.riderPays,
        amountEtb: calc.riderPaysEtb,
        currency: voucher.currency ?? 'ETB',
      });

      const nextBal = Math.round((currentBal - calc.subsidy) * 100) / 100;
      const nextUsed =
        Math.round(((voucher.subsidyUsedThisMonth ?? voucher.subsidyUsedThisMonthEtb) + calc.subsidy) * 100) / 100;
      voucher.balance = nextBal;
      voucher.balanceEtb = nextBal;
      voucher.subsidyUsedThisMonth = nextUsed;
      voucher.subsidyUsedThisMonthEtb = nextUsed;

      const entry = {
        id: `led-${Date.now()}`,
        voucherId: voucher.id,
        riderId,
        tier: voucher.tier,
        currency: voucher.currency ?? 'ETB',
        type: 'redeem' as const,
        amount: calc.baseFare,
        subsidy: calc.subsidy,
        riderPaid: calc.riderPays,
        amountEtb: calc.baseFareEtb,
        subsidyEtb: calc.subsidyEtb,
        riderPaidEtb: calc.riderPaysEtb,
        provider: paymentProvider.name,
        ...(idempotencyKey ? { idempotencyKey } : {}),
        simulated: true as const,
        createdAtIso: new Date().toISOString(),
      };
      state.voucherLedger.unshift(entry);
      persist();
      sendJson(res, 200, { voucher, calculation: calc, entry, simulated: true });
      return;
    }

    const balanceMatch = path.match(/^\/v1\/vouchers\/([^/]+)\/balance$/);
    if (req.method === 'GET' && balanceMatch) {
      const riderId = decodeURIComponent(balanceMatch[1]);
      const voucher = state.vouchers.find((v) => v.riderId === riderId);
      if (!voucher) {
        sendJson(res, 404, { error: 'Voucher not found' });
        return;
      }
      sendJson(res, 200, {
        voucher,
        capRemainingEtb: Math.max(
          0,
          Math.round((voucher.monthlyCapEtb - voucher.subsidyUsedThisMonthEtb) * 100) / 100,
        ),
        simulated: true,
      });
      return;
    }

    if (req.method === 'GET' && path === '/v1/vouchers') {
      const redemptions = state.voucherLedger.filter((e) => e.type === 'redeem');
      const totalSubsidy = redemptions.reduce((sum, e) => sum + (e.subsidy ?? e.subsidyEtb), 0);
      const uniqueRiders = new Set(state.vouchers.map((v) => v.riderId)).size;
      const subsidyCostPerTrip =
        redemptions.length > 0
          ? Math.round((totalSubsidy / redemptions.length) * 100) / 100
          : 0;
      const subsidyCostPerRiderPerMonth =
        uniqueRiders > 0
          ? Math.round((totalSubsidy / uniqueRiders) * 100) / 100
          : 0;

      sendJson(res, 200, {
        simulated: true,
        provider: paymentProvider.name,
        vouchers: state.vouchers,
        ledger: state.voucherLedger,
        metrics: {
          totalSubsidy: Math.round(totalSubsidy * 100) / 100,
          totalSubsidyEtb: Math.round(totalSubsidy * 100) / 100,
          totalRedeemedTrips: redemptions.length,
          subsidyCostPerTrip,
          subsidyCostPerTripEtb: subsidyCostPerTrip,
          subsidyCostPerRiderPerMonth,
          subsidyCostPerRiderPerMonthEtb: subsidyCostPerRiderPerMonth,
        },
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/ussd') {
      const body = (await readJsonBody(req)) as {
        cityId?: string;
        action?: 'menu' | 'balance' | 'fare';
        riderId?: string;
        tier?: EligibilityTier;
        baseFare?: number;
        baseFareEtb?: number;
      };
      const fallbackId = Object.keys(state.cityRegistry)[0] ?? 'addis-central-spine';
      const pack = getCityPack(state, body.cityId ?? fallbackId);
      const cityCurrency = pack?.city.currency ?? 'ETB';
      if (body.action === 'balance') {
        const voucher = body.riderId
          ? state.vouchers.find((v) => v.riderId === body.riderId)
          : undefined;
        const vCurr = voucher?.currency ?? cityCurrency;
        const ussdResponse = voucher
          ? `END [Simulated payments] Rider ${voucher.riderId} (${voucher.tier}): Balance ${voucher.balanceEtb} ${vCurr}, Monthly cap used ${voucher.subsidyUsedThisMonthEtb}/${voucher.monthlyCapEtb} ${vCurr}`
          : 'END [Simulated payments] No voucher found for this rider ID.';
        sendJson(res, 200, { ussdResponse, simulated: true });
        return;
      }

      if (body.action === 'fare') {
        const tier = EligibilityTierSchema.safeParse(body.tier).success
          ? (body.tier as EligibilityTier)
          : 'person_with_disability';
        const rawFare = body.baseFare ?? body.baseFareEtb;
        const baseFare = typeof rawFare === 'number' ? rawFare : (pack?.routes[0]?.fareEstimateLocal ?? 10);
        const cityRule = pack?.city.concessionRules?.[tier];
        const calc = calculateConcessionFare({
          baseFare,
          currency: cityCurrency,
          tier,
          subsidyUsedThisMonth: 0,
          discountPctOverride: cityRule?.discountPct,
          monthlyCapOverride: cityRule?.monthlyCap,
        });
        sendJson(res, 200, {
          ussdResponse: `END [Simulated payments] ${tier}: Base ${calc.baseFare} ${calc.currency} -> Rider pays ${calc.riderPays} ${calc.currency} (Subsidy ${calc.subsidy} ${calc.currency})`,
          simulated: true,
        });
        return;
      }

      const topRoute = pack?.routes[0];
      const text = topRoute
        ? `CON ${pack!.city.name} Transit\n1. ${topRoute.code}: ${topRoute.headwayMinutes}m headway (${topRoute.fareEstimateLocal} ${topRoute.currency})\n2. Voucher Balance\n3. Concession Fare Check`
        : 'END City not available';
      sendJson(res, 200, { ussdResponse: text, simulated: true });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });
}
