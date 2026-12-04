import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * RFC-4180-compatible CSV parser for GTFS .txt and audit .csv files.
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, '');

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);

  if (rows.length === 0) return [];
  const headers = rows[0];
  return rows.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cells[idx] ?? '';
    });
    return obj;
  });
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function simplifyDouglasPeucker(pts, toleranceDeg = 0.00015) {
  if (pts.length <= 2) return pts;
  const [ax, ay] = pts[0];
  const [bx, by] = pts[pts.length - 1];
  const dx = bx - ax;
  const dy = by - ay;
  const denom = Math.hypot(dx, dy);
  let maxDist = 0;
  let splitIdx = 0;

  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i];
    const d =
      denom === 0
        ? Math.hypot(px - ax, py - ay)
        : Math.abs(dy * px - dx * py + bx * ay - by * ax) / denom;
    if (d > maxDist) {
      maxDist = d;
      splitIdx = i;
    }
  }

  if (maxDist > toleranceDeg) {
    const left = simplifyDouglasPeucker(pts.slice(0, splitIdx + 1), toleranceDeg);
    const right = simplifyDouglasPeucker(pts.slice(splitIdx), toleranceDeg);
    return [...left.slice(0, -1), ...right];
  }
  return [pts[0], pts[pts.length - 1]];
}

function mapRouteTypeToMode(routeType) {
  const code = Number(String(routeType).trim());
  if (
    code === 0 ||
    code === 1 ||
    code === 2 ||
    (code >= 100 && code <= 109) ||
    (code >= 400 && code <= 405) ||
    code === 900
  ) {
    return 'brt_lrt';
  }
  return 'bus';
}

function sanitizeId(raw) {
  return String(raw).replace(/[^a-zA-Z0-9_-]/g, '-');
}

function mapLocationType(raw) {
  switch (String(raw ?? '').trim()) {
    case '1':
      return 'station';
    case '2':
      return 'entrance_exit';
    case '3':
      return 'generic_node';
    case '4':
      return 'boarding_area';
    default:
      return 'stop_platform';
  }
}

function classifyServiceDays(calRow, addedDates) {
  if (!calRow) {
    return addedDates.length > 0 ? 'custom' : 'unknown';
  }
  const hasWeekday =
    calRow.monday === '1' ||
    calRow.tuesday === '1' ||
    calRow.wednesday === '1' ||
    calRow.thursday === '1' ||
    calRow.friday === '1';
  const hasWeekend = calRow.saturday === '1' || calRow.sunday === '1';
  if (hasWeekday && hasWeekend) return 'daily';
  if (hasWeekday) return 'weekday';
  if (hasWeekend) return 'weekend';
  return 'custom';
}

function parseOptionalInt(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
  const n = Number(raw);
  return Number.isInteger(n) ? n : undefined;
}

/**
 * City-independent GTFS + field-audit overlay compiler.
 * Produces a CityPack object ready for CityPackSchema validation.
 */
export function importGtfsToCityPack(params) {
  const {
    config,
    stopsTxt,
    routesTxt,
    tripsTxt,
    stopTimesTxt,
    shapesTxt = '',
    frequenciesTxt = '',
    agencyTxt = '',
    fareAttributesTxt = '',
    fareRulesTxt = '',
    calendarTxt = '',
    calendarDatesTxt = '',
    operatorRouteMaps = {},
    auditCsvText = '',
    importDate = new Date().toISOString().slice(0, 10),
  } = params;

  const rawStops = parseCsv(stopsTxt);
  const rawRoutes = parseCsv(routesTxt);
  const rawTrips = parseCsv(tripsTxt);
  const rawStopTimes = parseCsv(stopTimesTxt);
  const rawShapes = shapesTxt ? parseCsv(shapesTxt) : [];
  const rawFreqs = frequenciesTxt ? parseCsv(frequenciesTxt) : [];
  const rawAgencies = agencyTxt ? parseCsv(agencyTxt) : [];
  const rawFareAttrs = fareAttributesTxt ? parseCsv(fareAttributesTxt) : [];
  const rawFareRules = fareRulesTxt ? parseCsv(fareRulesTxt) : [];
  const rawCalendar = calendarTxt ? parseCsv(calendarTxt) : [];
  const rawCalDates = calendarDatesTxt ? parseCsv(calendarDatesTxt) : [];
  const auditRows = auditCsvText ? parseCsv(auditCsvText) : [];

  // 1. Standard GTFS Agency Ingestion (supports multi-agency & single-agency without agency_id)
  const agencies = [];
  const agencyById = new Map();
  for (const a of rawAgencies) {
    const name = (a.agency_name || '').trim();
    if (!name) continue;
    const id = (a.agency_id || '').trim() || `agency-${agencies.length + 1}`;
    const info = {
      id,
      name,
      ...(a.agency_url ? { url: a.agency_url.trim() } : {}),
      ...(a.agency_timezone ? { timezone: a.agency_timezone.trim() } : {}),
      ...(a.agency_lang ? { lang: a.agency_lang.trim() } : {}),
    };
    agencies.push(info);
    agencyById.set(id, info);
  }

  // 2. Standard GTFS Fare Ingestion (supports multiple fare products & route/agency/network rules)
  const makeFareProduct = (fa) => {
    const price = Number(fa.price);
    if (!Number.isFinite(price) || price < 0) return null;
    return {
      fareId: String(fa.fare_id),
      price,
      currency: (fa.currency_type || config.currency || 'USD').trim(),
      ...(parseOptionalInt(fa.payment_method) !== undefined
        ? { paymentMethod: parseOptionalInt(fa.payment_method) }
        : {}),
      ...(parseOptionalInt(fa.transfers) !== undefined
        ? { transfers: parseOptionalInt(fa.transfers) }
        : {}),
      ...(fa.agency_id ? { agencyId: fa.agency_id.trim() } : {}),
      fareSource: 'verified',
      provenance: {
        source: `${config.sourceLabel ?? 'GTFS'} (fare_attributes.txt)`,
        date: importDate,
        confidence: 'high',
        audited: false,
      },
    };
  };

  const fareAttrById = new Map();
  for (const fa of rawFareAttrs) {
    if (!fa.fare_id) continue;
    const product = makeFareProduct(fa);
    if (product) fareAttrById.set(fa.fare_id, product);
  }

  const fareProductsByRouteId = new Map();
  const agencyDefaultFares = new Map();
  const networkDefaultFares = [];
  const addUniqueFare = (list, product) => {
    if (!list.some((p) => p.fareId === product.fareId)) {
      list.push(product);
    }
  };

  for (const fr of rawFareRules) {
    const product = fr.fare_id ? fareAttrById.get(fr.fare_id) : undefined;
    if (!product) continue;
    if (fr.route_id) {
      const list = fareProductsByRouteId.get(fr.route_id) ?? [];
      addUniqueFare(list, product);
      fareProductsByRouteId.set(fr.route_id, list);
    } else if (product.agencyId) {
      const list = agencyDefaultFares.get(product.agencyId) ?? [];
      addUniqueFare(list, product);
      agencyDefaultFares.set(product.agencyId, list);
    } else {
      addUniqueFare(networkDefaultFares, product);
    }
  }

  if (rawFareRules.length === 0 && fareAttrById.size > 0) {
    for (const product of fareAttrById.values()) {
      if (product.agencyId) {
        const list = agencyDefaultFares.get(product.agencyId) ?? [];
        addUniqueFare(list, product);
        agencyDefaultFares.set(product.agencyId, list);
      } else {
        addUniqueFare(networkDefaultFares, product);
      }
    }
  }

  // 3. Service Calendar Intelligence (calendar.txt + calendar_dates.txt)
  const todayCompact = importDate.replace(/-/g, '');
  const calByServiceId = new Map();
  for (const c of rawCalendar) {
    if (c.service_id) calByServiceId.set(c.service_id, c);
  }
  const exceptionsByServiceId = new Map();
  for (const cd of rawCalDates) {
    if (!cd.service_id || !cd.date) continue;
    const entry = exceptionsByServiceId.get(cd.service_id) ?? { added: [], removed: [] };
    if (cd.exception_type === '1') entry.added.push(cd.date);
    else if (cd.exception_type === '2') entry.removed.push(cd.date);
    exceptionsByServiceId.set(cd.service_id, entry);
  }

  const allServiceIds = new Set([
    ...calByServiceId.keys(),
    ...exceptionsByServiceId.keys(),
  ]);
  const serviceCalendars = [];
  const serviceCalendarMap = new Map();

  for (const serviceId of allServiceIds) {
    const cal = calByServiceId.get(serviceId);
    const exc = exceptionsByServiceId.get(serviceId) ?? { added: [], removed: [] };
    const startDate = cal?.start_date || undefined;
    const endDate = cal?.end_date || undefined;
    const serviceClass = classifyServiceDays(cal, exc.added);

    const hasActiveAdded = exc.added.some((d) => d >= todayCompact);
    const baseActive = cal
      ? Boolean(endDate && endDate >= todayCompact && (!startDate || startDate <= endDate))
      : false;
    const isExpired = !(baseActive || hasActiveAdded);

    const seasonalLabel =
      startDate && endDate && endDate !== '20991231'
        ? `${startDate}-${endDate}`
        : undefined;

    const record = {
      serviceId,
      serviceClass,
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
      ...(exc.added.length > 0 ? { addedDates: exc.added } : {}),
      ...(exc.removed.length > 0 ? { removedDates: exc.removed } : {}),
      isExpired,
      ...(seasonalLabel ? { seasonalLabel } : {}),
    };
    serviceCalendars.push(record);
    serviceCalendarMap.set(serviceId, record);
  }

  const activeServiceIds = serviceCalendars.filter((c) => !c.isExpired).map((c) => c.serviceId);
  const expiredServiceIds = serviceCalendars.filter((c) => c.isExpired).map((c) => c.serviceId);
  const startDates = serviceCalendars.map((c) => c.startDate).filter(Boolean).sort();
  const endDates = serviceCalendars.map((c) => c.endDate).filter(Boolean).sort();

  let calendarStatus = 'unknown';
  if (serviceCalendars.length > 0) {
    if (activeServiceIds.length > 0 && expiredServiceIds.length === 0) calendarStatus = 'active';
    else if (activeServiceIds.length === 0 && expiredServiceIds.length > 0) calendarStatus = 'historical';
    else calendarStatus = 'partial';
  }

  const serviceValidity = {
    status: calendarStatus,
    importDate,
    ...(startDates[0] ? { earliestStartDate: startDates[0] } : {}),
    ...(endDates[endDates.length - 1] ? { latestEndDate: endDates[endDates.length - 1] } : {}),
    ...(activeServiceIds.length > 0 ? { activeServiceIds } : {}),
    ...(expiredServiceIds.length > 0 ? { expiredServiceIds } : {}),
  };

  const auditByStopId = new Map();
  for (const row of auditRows) {
    if (row.stop_id) auditByStopId.set(row.stop_id, row);
  }

  // 4. Parse stops & parent stations for non-destructive Stop Identity Resolution
  const bounds = config.bounds;
  const allRawStopsById = new Map();
  const stopsMap = new Map();
  for (const s of rawStops) {
    const rawName = (s.stop_name || '').trim();
    const isUnknownName = !rawName || rawName.toLowerCase() === 'unknown';
    const rawEntry = {
      gtfsStopId: s.stop_id,
      name: isUnknownName ? 'Unknown' : rawName,
      isUnknownName,
      parentStationId: (s.parent_station || '').trim() || undefined,
      locationType: mapLocationType(s.location_type),
      wheelchairBoardingRaw: (s.wheelchair_boarding ?? '').trim(),
      lat: Number(s.stop_lat),
      lon: Number(s.stop_lon),
    };
    allRawStopsById.set(s.stop_id, rawEntry);

    if (!Number.isFinite(rawEntry.lat) || !Number.isFinite(rawEntry.lon) || (rawEntry.lat === 0 && rawEntry.lon === 0)) {
      continue;
    }
    if (
      bounds &&
      (rawEntry.lat < bounds.minLat ||
        rawEntry.lat > bounds.maxLat ||
        rawEntry.lon < bounds.minLon ||
        rawEntry.lon > bounds.maxLon)
    ) {
      continue;
    }
    stopsMap.set(s.stop_id, rawEntry);
  }

  // Group stop_times by trip_id
  const stByTrip = new Map();
  for (const st of rawStopTimes) {
    if (!stopsMap.has(st.stop_id)) continue;
    const list = stByTrip.get(st.trip_id) ?? [];
    list.push({
      stopId: st.stop_id,
      seq: Number(st.stop_sequence) || 0,
    });
    stByTrip.set(st.trip_id, list);
  }
  for (const list of stByTrip.values()) {
    list.sort((a, b) => a.seq - b.seq);
  }

  // Group shapes by shape_id
  const shapesById = new Map();
  for (const sh of rawShapes) {
    const lat = Number(sh.shape_pt_lat);
    const lon = Number(sh.shape_pt_lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const list = shapesById.get(sh.shape_id) ?? [];
    list.push({
      seq: Number(sh.shape_pt_sequence) || 0,
      lat,
      lon,
    });
    shapesById.set(sh.shape_id, list);
  }
  for (const [shId, pts] of shapesById.entries()) {
    pts.sort((a, b) => a.seq - b.seq);
    shapesById.set(
      shId,
      pts.map((p) => [p.lat, p.lon]),
    );
  }

  const freqsByTrip = new Map();
  for (const f of rawFreqs) {
    const secs = Number(f.headway_secs);
    if (Number.isFinite(secs) && secs > 0) {
      const list = freqsByTrip.get(f.trip_id) ?? [];
      list.push(Math.max(1, Math.round(secs / 60)));
      freqsByTrip.set(f.trip_id, list);
    }
  }

  const tripsByRoute = new Map();
  for (const t of rawTrips) {
    const list = tripsByRoute.get(t.route_id) ?? [];
    list.push(t);
    tripsByRoute.set(t.route_id, list);
  }

  const maxStopToShapeMeters = config.maxStopToShapeMeters ?? 500;
  const hubKeywords = (config.hubKeywords ?? []).map((k) => k.toLowerCase());
  const allowedOperators = config.allowedOperators ? new Set(config.allowedOperators) : null;

  const resolveAgency = (route) => {
    for (const [opName, routeSet] of Object.entries(operatorRouteMaps)) {
      if (routeSet.has(route.route_id)) {
        const matched = route.agency_id ? agencyById.get(route.agency_id) : agencies[0];
        return {
          operator: opName,
          agencyId: matched?.id,
          agencyUrl: matched?.url,
          agencyTimezone: matched?.timezone,
        };
      }
    }
    if (String(route.route_type) === '0' && config.lrtOperatorName) {
      const matched = route.agency_id ? agencyById.get(route.agency_id) : agencies[0];
      return {
        operator: config.lrtOperatorName,
        agencyId: matched?.id,
        agencyUrl: matched?.url,
        agencyTimezone: matched?.timezone,
      };
    }
    if (route.agency_id && agencyById.has(route.agency_id)) {
      const a = agencyById.get(route.agency_id);
      return {
        operator: a.name,
        agencyId: a.id,
        agencyUrl: a.url,
        agencyTimezone: a.timezone,
      };
    }
    if (!route.agency_id && agencies.length === 1) {
      const a = agencies[0];
      return {
        operator: a.name,
        agencyId: a.id,
        agencyUrl: a.url,
        agencyTimezone: a.timezone,
      };
    }
    if (String(route.route_type) === '0') {
      return { operator: 'Light Rail' };
    }
    return { operator: config.defaultOperatorName ?? 'Transit Operator' };
  };

  const selectedRoutes = [];
  const usedStopIds = new Set();
  const routesByRawStop = new Map();

  for (const r of rawRoutes) {
    const resolvedAgency = resolveAgency(r);
    const operator = resolvedAgency.operator;
    if (allowedOperators && !allowedOperators.has(operator)) continue;

    const rTrips = tripsByRoute.get(r.route_id) ?? [];
    if (rTrips.length === 0) continue;

    // Deduplicate patterns by (direction_id, serviceClass, stopIds) so weekday/weekend are never merged
    const patternMap = new Map();
    let routeMaxShapeDist = 0;
    let routeHasAnyShape = false;
    const routeHeadways = [];

    for (const t of rTrips) {
      const sts = stByTrip.get(t.trip_id) ?? [];
      if (sts.length < 2) continue;
      const stopIds = sts.map((x) => x.stopId);
      const dir = t.direction_id === '1' ? '1' : '0';
      const calInfo = t.service_id ? serviceCalendarMap.get(t.service_id) : undefined;
      const serviceClass = calInfo?.serviceClass ?? 'unknown';
      const patCalStatus = calInfo ? (calInfo.isExpired ? 'historical' : 'active') : 'unknown';
      const patKey = `${dir}:${serviceClass}:${stopIds.join('|')}`;

      const tripFreqs = freqsByTrip.get(t.trip_id);
      if (tripFreqs) routeHeadways.push(...tripFreqs);

      const shapePts = t.shape_id ? shapesById.get(t.shape_id) : undefined;
      let shapeQuality = 'none';
      let simplifiedPolyline;

      if (shapePts && shapePts.length >= 2) {
        routeHasAnyShape = true;
        let maxDist = 0;
        for (const sid of stopIds) {
          const s = stopsMap.get(sid);
          if (!s) continue;
          let minD = Infinity;
          for (const [plat, plon] of shapePts) {
            const d = haversineMeters(s.lat, s.lon, plat, plon);
            if (d < minD) minD = d;
          }
          if (minD > maxDist) maxDist = minD;
        }
        if (maxDist > routeMaxShapeDist) routeMaxShapeDist = maxDist;

        if (maxDist <= 100) shapeQuality = 'ok';
        else if (maxDist <= 500) shapeQuality = 'marginal';
        else shapeQuality = 'broken';

        if (shapeQuality !== 'broken') {
          simplifiedPolyline = simplifyDouglasPeucker(
            shapePts,
            config.simplifyToleranceDeg ?? 0.00015,
          ).map(([lat, lon]) => [Number(lat.toFixed(5)), Number(lon.toFixed(5))]);
        }
      }

      const existing = patternMap.get(patKey);
      if (existing) {
        existing.tripCount = (existing.tripCount ?? 1) + 1;
      } else {
        patternMap.set(patKey, {
          id: `${sanitizeId(r.route_id)}:dir${dir}:${patternMap.size}`,
          directionId: dir,
          ...(t.trip_headsign ? { headsign: t.trip_headsign } : {}),
          ...(t.service_id ? { serviceId: t.service_id } : {}),
          serviceClass,
          calendarStatus: patCalStatus,
          stopIds: stopIds.map((id) => sanitizeId(id)),
          ...(simplifiedPolyline ? { polyline: simplifiedPolyline } : {}),
          shapeQuality,
          tripCount: 1,
          _rawStopIds: stopIds,
        });
      }
    }

    const patterns = Array.from(patternMap.values());
    if (patterns.length === 0) continue;

    if (routeHasAnyShape && routeMaxShapeDist > maxStopToShapeMeters) {
      continue;
    }

    if (hubKeywords.length > 0) {
      const touchesHub = patterns.some((p) =>
        p._rawStopIds.some((sid) => {
          const name = (stopsMap.get(sid)?.name ?? '').toLowerCase();
          return hubKeywords.some((kw) => name.includes(kw));
        }),
      );
      if (!touchesHub) continue;
    }

    const routeIdOut = `gtfs-${sanitizeId(r.route_id)}`;
    for (const p of patterns) {
      for (const sid of p._rawStopIds) {
        usedStopIds.add(sid);
        const rset = routesByRawStop.get(sid) ?? new Set();
        rset.add(routeIdOut);
        routesByRawStop.set(sid, rset);
      }
      delete p._rawStopIds;
    }

    let headwayMinutes = config.defaultHeadwayMinutes ?? 15;
    if (routeHeadways.length > 0) {
      routeHeadways.sort((a, b) => a - b);
      headwayMinutes = routeHeadways[Math.floor(routeHeadways.length / 2)];
    }

    const mode = mapRouteTypeToMode(r.route_type);
    const routeFareProducts =
      fareProductsByRouteId.get(r.route_id) ??
      (resolvedAgency.agencyId ? agencyDefaultFares.get(resolvedAgency.agencyId) : undefined) ??
      (networkDefaultFares.length > 0 ? networkDefaultFares : undefined);

    let fareEstimateLocal = 0;
    let fareSource = 'unavailable';
    let currency = config.currency;
    let fareProvenance = {
      source: 'GTFS (fare_attributes absent)',
      date: importDate,
      confidence: 'unaudited',
      audited: false,
    };

    if (routeFareProducts && routeFareProducts.length > 0) {
      const primary = routeFareProducts[0];
      fareEstimateLocal = primary.price;
      fareSource = 'verified';
      currency = primary.currency || config.currency;
      fareProvenance = primary.provenance;
    } else if (
      config.defaultFaresByMode?.[mode] !== undefined ||
      config.defaultFare !== undefined
    ) {
      fareEstimateLocal = config.defaultFaresByMode?.[mode] ?? config.defaultFare;
      fareSource = 'estimated';
      fareProvenance = {
        source: `${config.id} config estimate`,
        date: importDate,
        confidence: 'low',
        audited: false,
      };
    }

    const routeHasExpired = patterns.every((p) => p.calendarStatus === 'historical');
    const calNote =
      routeHasExpired || calendarStatus === 'historical'
        ? 'Historical GTFS calendar (expired); '
        : calendarStatus === 'partial'
          ? 'Partial GTFS calendar (contains expired services); '
          : '';

    const tripWheelchairAccessible = rTrips.some(
      (t) => String(t.wheelchair_accessible ?? '').trim() === '1',
    );
    selectedRoutes.push({
      id: routeIdOut,
      gtfsRouteId: r.route_id,
      cityId: config.id,
      code: r.route_short_name || r.route_id,
      name: r.route_long_name || r.route_short_name || r.route_id,
      mode,
      operator,
      ...(resolvedAgency.agencyId ? { agencyId: resolvedAgency.agencyId } : {}),
      ...(resolvedAgency.agencyUrl ? { agencyUrl: resolvedAgency.agencyUrl } : {}),
      ...(resolvedAgency.agencyTimezone ? { agencyTimezone: resolvedAgency.agencyTimezone } : {}),
      colorHex: r.route_color ? `#${r.route_color.replace(/^#/, '')}` : '#0F766E',
      stopIds: patterns[0].stopIds,
      patterns,
      headwayMinutes,
      vehicleAccessibility: {
        floorType:
          mode === 'brt_lrt' || tripWheelchairAccessible
            ? 'low_floor_kneeling'
            : 'standard_step',
        rampOrLift: tripWheelchairAccessible,
        audioStopAnnouncements: false,
        visualStopDisplays: false,
        crowdingLevel: 'high',
      },
      fareEstimateLocal,
      fareSource,
      ...(routeFareProducts && routeFareProducts.length > 0
        ? { fareProducts: routeFareProducts }
        : {}),
      fareProvenance,
      currency,
      dataSource: 'scheduled_estimate',
      dataQuality: `${calNote}${config.sourceLabel ?? 'GTFS import'} (${importDate}); schedules/headways are static estimates without live GPS.`,
    });
    if (config.maxRoutes && selectedRoutes.length >= config.maxRoutes) {
      break;
    }
  }

  // 5. Build TransitStop array with parent_station inheritance & audit overlay
  const stops = [];
  for (const rawSid of usedStopIds) {
    const s = stopsMap.get(rawSid);
    if (!s) continue;
    const sid = sanitizeId(rawSid);
    const parent = s.parentStationId ? allRawStopsById.get(s.parentStationId) : undefined;

    let resolvedName = s.name;
    let nameStatus = s.isUnknownName ? 'unknown' : 'named';
    let nameSource = s.isUnknownName ? 'unknown' : 'gtfs_stop';
    if (s.isUnknownName && parent && !parent.isUnknownName) {
      resolvedName = parent.name;
      nameStatus = 'named';
      nameSource = 'parent_station';
    }

    const audit = auditByStopId.get(rawSid) ?? auditByStopId.get(sid);
    const isAudited = audit?.audited?.toLowerCase() === 'true';

    const makeProv = (auditedField, src = config.sourceLabel ?? 'GTFS', conf = 'medium') => ({
      source: src,
      date: importDate,
      confidence: conf,
      audited: auditedField,
    });

    let effectiveWbRaw = s.wheelchairBoardingRaw;
    let wbInheritedFromParent = false;
    if ((!effectiveWbRaw || effectiveWbRaw === '0') && parent && (parent.wheelchairBoardingRaw === '1' || parent.wheelchairBoardingRaw === '2')) {
      effectiveWbRaw = parent.wheelchairBoardingRaw;
      wbInheritedFromParent = true;
    }

    const gtfsWb =
      effectiveWbRaw === '1'
        ? 'full'
        : effectiveWbRaw === '2'
          ? 'none'
          : 'unaudited';
    const resolvedWb =
      isAudited && audit.wheelchair_boarding ? audit.wheelchair_boarding : gtfsWb;

    stops.push({
      id: sid,
      gtfsStopId: rawSid,
      cityId: config.id,
      name: resolvedName,
      nameStatus,
      nameSource,
      ...(s.parentStationId ? { parentStationId: sanitizeId(s.parentStationId) } : {}),
      locationType: s.locationType,
      lat: Number(s.lat.toFixed(6)),
      lon: Number(s.lon.toFixed(6)),
      accessibility: {
        wheelchairBoarding: resolvedWb,
        curbRampSlopeOk: isAudited && audit.curb_ramp_ok === 'true' ? true : isAudited && audit.curb_ramp_ok === 'false' ? false : 'unaudited',
        tactilePavingStatus: isAudited && audit.tactile_paving ? audit.tactile_paving : 'unaudited',
        hasShelter: isAudited && audit.has_shelter === 'true' ? true : isAudited && audit.has_shelter === 'false' ? false : 'unaudited',
        hasSeating: isAudited && audit.has_seating === 'true' ? true : isAudited && audit.has_seating === 'false' ? false : 'unaudited',
        hasLighting: isAudited && audit.has_lighting === 'true' ? true : isAudited && audit.has_lighting === 'false' ? false : 'unaudited',
        safetyRating: isAudited && Number(audit.safety_rating) >= 1 ? Number(audit.safety_rating) : 'unaudited',
        announcements: isAudited && audit.announcements ? audit.announcements : 'unaudited',
        landmarkAudioCue:
          (isAudited && audit.landmark_audio_cue) ||
          'Unaudited stop — field landmark cue pending OPD verification.',
        opdVerified: Boolean(isAudited),
        provenance: {
          coordinates: makeProv(false, config.sourceLabel ?? 'GTFS (OSM)', 'medium'),
          wheelchairBoarding: isAudited
            ? makeProv(true, audit.source, audit.confidence || 'high')
            : gtfsWb !== 'unaudited'
              ? makeProv(
                  false,
                  wbInheritedFromParent
                    ? `${config.sourceLabel ?? 'GTFS'} (parent_station inheritance)`
                    : `${config.sourceLabel ?? 'GTFS'} (agency declaration)`,
                  'medium',
                )
              : makeProv(false, 'GTFS (absent)', 'unaudited'),
        },
      },
      dataSource: 'scheduled_estimate',
      dataQuality: isAudited
        ? `Coordinates from ${config.sourceLabel}; accessibility field-audited (${audit.audit_date}).`
        : gtfsWb !== 'unaudited'
          ? `Coordinates & wheelchair_boarding (${gtfsWb}) from ${config.sourceLabel}; curb/tactile/lighting pending OPD audit.`
          : `Coordinates from ${config.sourceLabel}; accessibility attributes are unaudited.`,
    });
  }

  // 6. Non-destructive Stop Consolidation Candidate Detection (never auto-merges by proximity)
  const stopConsolidationCandidates = [];
  const CAND_CELL_DEG = 0.001;
  const candGrid = new Map();
  for (const s of stops) {
    if (s.lat === null || s.lon === null) continue;
    const key = `${Math.floor(s.lat / CAND_CELL_DEG)},${Math.floor(s.lon / CAND_CELL_DEG)}`;
    const bucket = candGrid.get(key) ?? [];
    bucket.push(s);
    candGrid.set(key, bucket);
  }
  const seenPairs = new Set();
  for (const s of stops) {
    if (stopConsolidationCandidates.length >= 250) break;
    if (s.lat === null || s.lon === null) continue;
    const gx = Math.floor(s.lat / CAND_CELL_DEG);
    const gy = Math.floor(s.lon / CAND_CELL_DEG);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = candGrid.get(`${gx + dx},${gy + dy}`);
        if (!bucket) continue;
        for (const other of bucket) {
          if (other.id <= s.id || other.lat === null || other.lon === null) continue;
          const pairKey = `${s.id}::${other.id}`;
          if (seenPairs.has(pairKey)) continue;
          const dist = haversineMeters(s.lat, s.lon, other.lat, other.lon);
          if (dist > 50) continue;
          seenPairs.add(pairKey);

          const routesA = routesByRawStop.get(s.gtfsStopId ?? s.id) ?? new Set();
          const routesB = routesByRawStop.get(other.gtfsStopId ?? other.id) ?? new Set();
          const sharedRouteIds = Array.from(routesA).filter((rid) => routesB.has(rid));
          const sameParent = Boolean(
            s.parentStationId && other.parentStationId && s.parentStationId === other.parentStationId,
          );
          const sameName =
            s.nameStatus === 'named' &&
            other.nameStatus === 'named' &&
            s.name.trim().toLowerCase() === other.name.trim().toLowerCase();

          if (sameParent) {
            stopConsolidationCandidates.push({
              candidateId: `cand-${s.id}-${other.id}`,
              stopIds: [s.id, other.id],
              gtfsStopIds: [s.gtfsStopId ?? s.id, other.gtfsStopId ?? other.id],
              distanceMeters: Math.round(dist),
              reason: `Shared parent_station (${s.parentStationId}) within ${Math.round(dist)}m; kept separate per boarding bay.`,
              confidence: 'high',
              status: 'candidate',
              parentStationId: s.parentStationId,
              ...(sharedRouteIds.length > 0 ? { sharedRouteIds } : {}),
            });
          } else if (sameName && dist <= 35) {
            stopConsolidationCandidates.push({
              candidateId: `cand-${s.id}-${other.id}`,
              stopIds: [s.id, other.id],
              gtfsStopIds: [s.gtfsStopId ?? s.id, other.gtfsStopId ?? other.id],
              distanceMeters: Math.round(dist),
              reason: `Matching name "${s.name}" within ${Math.round(dist)}m; candidate only until physical bays verified.`,
              confidence: 'medium',
              status: 'candidate',
              ...(sharedRouteIds.length > 0 ? { sharedRouteIds } : {}),
            });
          } else if (dist <= 25) {
            stopConsolidationCandidates.push({
              candidateId: `cand-${s.id}-${other.id}`,
              stopIds: [s.id, other.id],
              gtfsStopIds: [s.gtfsStopId ?? s.id, other.gtfsStopId ?? other.id],
              distanceMeters: Math.round(dist),
              reason: `Within ${Math.round(dist)}m with unconfirmed/distinct names; kept_separate to preserve boarding bay identity.`,
              confidence: 'low',
              status: 'kept_separate',
              ...(sharedRouteIds.length > 0 ? { sharedRouteIds } : {}),
            });
          }
          if (stopConsolidationCandidates.length >= 250) break;
        }
      }
    }
  }

  // Synthesize CityPack.fareRules from GTFS fare_attributes if config.fareRules is omitted
  let fareRules = config.fareRules;
  if (!fareRules && fareAttrById.size > 0) {
    fareRules = Array.from(fareAttrById.values()).map((fp) => ({
      id: `gtfs-fare-${sanitizeId(fp.fareId)}`,
      mode: 'bus',
      ...(fp.agencyId && agencyById.has(fp.agencyId)
        ? { operator: agencyById.get(fp.agencyId).name }
        : {}),
      baseFare: fp.price,
      currency: fp.currency,
      fareSource: 'verified',
      provenance: fp.provenance,
    }));
  }

  // Walking transfer candidates are computed dynamically by getNetworkIndex()
  // in @inclusive-mobility/shared to avoid multi-megabyte JSON bloat.
  const transfers = [];
  const packVersion = `${config.id}-${importDate}-${stops.length}s-${selectedRoutes.length}r`;

  return {
    city: {
      id: config.id,
      name: config.name,
      country: config.country,
      ...(config.countryCode ? { countryCode: config.countryCode } : {}),
      ...(config.timezone ? { timezone: config.timezone } : {}),
      ...(config.defaultLanguage ? { defaultLanguage: config.defaultLanguage } : {}),
      languages: config.languages,
      enabledModes: config.enabledModes,
      currency: config.currency,
      supportsLiveGtfsRt: false,
      demo: Boolean(config.demo),
      packVersion,
      updatedAtIso: new Date().toISOString(),
      attribution: config.attribution,
      maxTransferWalkMeters: config.maxTransferWalkMeters ?? 200,
      ...(config.stopAliases ? { stopAliases: config.stopAliases } : {}),
      ...(config.demoRoutePresets ? { demoRoutePresets: config.demoRoutePresets } : {}),
      bounds: config.bounds,
    },
    stops,
    routes: selectedRoutes,
    hazards: [],
    transfers,
    ...(fareRules ? { fareRules } : {}),
    lastMileServices: config.lastMileServices,
    ...(agencies.length > 0 ? { agencies } : {}),
    ...(serviceCalendars.length > 0 ? { serviceCalendars } : {}),
    serviceValidity,
    ...(stopConsolidationCandidates.length > 0 ? { stopConsolidationCandidates } : {}),
    sourceProvenance: {
      source: config.sourceLabel ?? 'GTFS import',
      date: importDate,
      confidence: 'medium',
      audited: false,
    },
    generatedAtIso: new Date().toISOString(),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const configPath = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(ROOT_DIR, 'data/addis-central-spine.config.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const gtfsDir = path.resolve(ROOT_DIR, config.gtfsDir);

  const readOpt = (rel) => {
    const p = path.join(gtfsDir, rel);
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  };

  const operatorRouteMaps = {};
  for (const [opName, filePath] of Object.entries(config.operatorRouteTxtFiles ?? {})) {
    const abs = path.resolve(ROOT_DIR, filePath);
    if (fs.existsSync(abs)) {
      const rows = parseCsv(fs.readFileSync(abs, 'utf8'));
      operatorRouteMaps[opName] = new Set(rows.map((r) => r.route_id));
    }
  }

  const auditCsvText = config.auditCsvPath && fs.existsSync(path.resolve(ROOT_DIR, config.auditCsvPath))
    ? fs.readFileSync(path.resolve(ROOT_DIR, config.auditCsvPath), 'utf8')
    : '';

  const pack = importGtfsToCityPack({
    config,
    stopsTxt: readOpt('stops.txt'),
    routesTxt: readOpt('routes.txt'),
    tripsTxt: readOpt('trips.txt'),
    stopTimesTxt: readOpt('stop_times.txt'),
    shapesTxt: readOpt('shapes.txt'),
    frequenciesTxt: readOpt('frequencies.txt'),
    agencyTxt: readOpt('agency.txt'),
    fareAttributesTxt: readOpt('fare_attributes.txt'),
    fareRulesTxt: readOpt('fare_rules.txt'),
    calendarTxt: readOpt('calendar.txt'),
    calendarDatesTxt: readOpt('calendar_dates.txt'),
    operatorRouteMaps,
    auditCsvText,
  });

  const outPath = path.resolve(ROOT_DIR, config.outJsonPath);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const serialized = pack.stops.length > 50 ? JSON.stringify(pack) : JSON.stringify(pack, null, 2);
  fs.writeFileSync(outPath, serialized + '\n', 'utf8');
  console.log(
    `Imported ${pack.city.id}: ${pack.stops.length} stops, ${pack.routes.length} routes, ${pack.transfers.length} transfer candidates -> ${path.relative(ROOT_DIR, outPath)}`,
  );
}
