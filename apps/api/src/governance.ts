import {
  buildGlobalCityPackForLocation,
  getCountryCentroid,
  getCountryInfoByCode,
  type CityConfig,
  type CountryInclusivityOverview,
  type GovernanceCountry,
  type RegionInclusivityOverview,
  type RegisteredVehicle,
  type SubdivisionInclusivityOverview,
} from '@inclusive-mobility/shared';
import { applyCityPlacement, type PersistedApiState } from './store.js';

export interface CountryPlaceCandidate {
  cityId: string;
  name: string;
  regionOrState: string;
  countryCode: string;
  lat: number;
  lon: number;
}

const COUNTRY_PLACES_DIRECTORY: Record<string, CountryPlaceCandidate[]> = {
  ET: [
    { cityId: 'addis-central-spine', name: 'Addis Ababa (Central Spine)', regionOrState: 'Addis Ababa', countryCode: 'ET', lat: 9.03, lon: 38.75 },
    { cityId: 'et-adama', name: 'Adama', regionOrState: 'Oromia', countryCode: 'ET', lat: 8.54, lon: 39.27 },
    { cityId: 'et-hawassa', name: 'Hawassa', regionOrState: 'Sidama', countryCode: 'ET', lat: 7.05, lon: 38.48 },
    { cityId: 'et-bahir-dar', name: 'Bahir Dar', regionOrState: 'Amhara', countryCode: 'ET', lat: 11.59, lon: 37.39 },
    { cityId: 'et-mekelle', name: 'Mekelle', regionOrState: 'Tigray', countryCode: 'ET', lat: 13.49, lon: 39.47 },
    { cityId: 'et-dire-dawa', name: 'Dire Dawa', regionOrState: 'Dire Dawa', countryCode: 'ET', lat: 9.60, lon: 41.85 },
  ],
  US: [
    { cityId: 'portland-transit-mall', name: 'Portland', regionOrState: 'Oregon', countryCode: 'US', lat: 45.5152, lon: -122.6784 },
    { cityId: 'us-seattle', name: 'Seattle', regionOrState: 'Washington', countryCode: 'US', lat: 47.6062, lon: -122.3321 },
    { cityId: 'us-new-york', name: 'New York City', regionOrState: 'New York', countryCode: 'US', lat: 40.7128, lon: -74.006 },
    { cityId: 'us-chicago', name: 'Chicago', regionOrState: 'Illinois', countryCode: 'US', lat: 41.8781, lon: -87.6298 },
    { cityId: 'us-austin', name: 'Austin', regionOrState: 'Texas', countryCode: 'US', lat: 30.2672, lon: -97.7431 },
    { cityId: 'us-boston', name: 'Boston', regionOrState: 'Massachusetts', countryCode: 'US', lat: 42.3601, lon: -71.0589 },
    { cityId: 'us-denver', name: 'Denver', regionOrState: 'Colorado', countryCode: 'US', lat: 39.7392, lon: -104.9903 },
    { cityId: 'us-san-francisco', name: 'San Francisco', regionOrState: 'California', countryCode: 'US', lat: 37.7749, lon: -122.4194 },
  ],
  FI: [
    { cityId: 'helsinki-central', name: 'Helsinki', regionOrState: 'Uusimaa', countryCode: 'FI', lat: 60.1699, lon: 24.9384 },
    { cityId: 'fi-tampere', name: 'Tampere', regionOrState: 'Pirkanmaa', countryCode: 'FI', lat: 61.4978, lon: 23.761 },
    { cityId: 'fi-turku', name: 'Turku', regionOrState: 'Southwest Finland', countryCode: 'FI', lat: 60.4518, lon: 22.2666 },
    { cityId: 'fi-oulu', name: 'Oulu', regionOrState: 'North Ostrobothnia', countryCode: 'FI', lat: 65.0121, lon: 25.4651 },
  ],
  RW: [
    { cityId: 'kigali-green-corridor', name: 'Kigali', regionOrState: 'Kigali City', countryCode: 'RW', lat: -1.9441, lon: 30.0619 },
    { cityId: 'rw-huye', name: 'Huye', regionOrState: 'Southern Province', countryCode: 'RW', lat: -2.5969, lon: 29.7394 },
    { cityId: 'rw-rubavu', name: 'Rubavu', regionOrState: 'Western Province', countryCode: 'RW', lat: -1.7031, lon: 29.2562 },
  ],
  KE: [
    { cityId: 'ke-nairobi', name: 'Nairobi', regionOrState: 'Nairobi County', countryCode: 'KE', lat: -1.2921, lon: 36.8219 },
    { cityId: 'ke-mombasa', name: 'Mombasa', regionOrState: 'Mombasa County', countryCode: 'KE', lat: -4.0435, lon: 39.6682 },
    { cityId: 'ke-kisumu', name: 'Kisumu', regionOrState: 'Kisumu County', countryCode: 'KE', lat: -0.0917, lon: 34.768 },
  ],
  GB: [
    { cityId: 'gb-london', name: 'London', regionOrState: 'Greater London', countryCode: 'GB', lat: 51.5074, lon: -0.1278 },
    { cityId: 'gb-manchester', name: 'Manchester', regionOrState: 'Greater Manchester', countryCode: 'GB', lat: 53.4808, lon: -2.2426 },
  ],
};

export function searchPlacesWithinCountry(
  countryCode: string,
  query: string,
): CountryPlaceCandidate[] {
  const cc = countryCode.trim().toUpperCase();
  const list = COUNTRY_PLACES_DIRECTORY[cc] ?? [];
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      p.regionOrState.toLowerCase().includes(q) ||
      p.cityId.toLowerCase().includes(q),
  );
}

/** Country + subdivision a city belongs to, used for every RBAC scope check. */
export function getCityScope(
  state: PersistedApiState,
  cityId: string,
): { countryCode?: string; subdivisionId?: string } {
  const entry = state.cityRegistry[cityId];
  const pack = state.cityPacks[cityId];
  return {
    countryCode: (entry?.countryCode ?? pack?.city.countryCode)?.toUpperCase(),
    subdivisionId: state.citySubdivisions[cityId] ?? entry?.subdivisionId,
  };
}

/**
 * Coordinates for a new city: explicit lat/lon, else the country place
 * directory, else the country's centroid. Never a hard-coded city.
 */
export function resolveNewCityCoordinates(params: {
  countryCode: string;
  cityName: string;
  lat?: unknown;
  lon?: unknown;
}): { lat: number; lon: number; source: 'explicit' | 'directory' | 'country_centroid' } | null {
  if (
    typeof params.lat === 'number' &&
    Number.isFinite(params.lat) &&
    typeof params.lon === 'number' &&
    Number.isFinite(params.lon)
  ) {
    return { lat: params.lat, lon: params.lon, source: 'explicit' };
  }
  const name = params.cityName.trim().toLowerCase();
  const place = (COUNTRY_PLACES_DIRECTORY[params.countryCode.toUpperCase()] ?? []).find(
    (p) => p.name.toLowerCase() === name || p.name.toLowerCase().startsWith(`${name} `),
  );
  if (place) return { lat: place.lat, lon: place.lon, source: 'directory' };
  const centroid = getCountryCentroid(params.countryCode);
  if (centroid) return { ...centroid, source: 'country_centroid' };
  return null;
}

function buildPackForRegisteredCity(
  state: PersistedApiState,
  params: { cityId: string; cityName: string; country: GovernanceCountry; lat: number; lon: number },
): CityConfig {
  const info = getCountryInfoByCode(params.country.countryCode);
  const pack = buildGlobalCityPackForLocation({
    lat: params.lat,
    lon: params.lon,
    cityName: params.cityName,
    countryInfo: {
      countryName: params.country.countryName,
      countryCode: params.country.countryCode,
      currency: params.country.currency,
      distanceUnit: params.country.distanceUnit,
      defaultLanguage: info?.defaultLanguage ?? 'en',
      languages: info?.languages ?? ['en'],
      region: info?.region ?? params.country.countryName,
    },
  });
  pack.city.id = params.cityId;
  pack.city.name = params.cityName;
  pack.city.countryCode = params.country.countryCode;

  state.cityPacks[params.cityId] = pack;
  state.cityRegistry[params.cityId] = {
    ...pack.city,
    packVersion: pack.city.packVersion ?? pack.generatedAtIso,
    stopCount: pack.stops.length,
    routeCount: pack.routes.length,
    agencyCount: pack.agencies?.length ?? 1,
    unknownStopCount: 0,
    consolidationCandidateCount: 0,
  };
  applyCityPlacement(state, params.cityId);
  return state.cityRegistry[params.cityId];
}

/**
 * Registers a governance-created city (persisted in `registeredCities` so it
 * survives restarts) and places it in a subdivision when given.
 */
export function registerRegionPackIfMissing(
  state: PersistedApiState,
  params: {
    cityId: string;
    cityName: string;
    country: GovernanceCountry;
    lat: number;
    lon: number;
    subdivisionId?: string;
  },
): CityConfig {
  if (params.subdivisionId && !state.citySubdivisions[params.cityId]) {
    state.citySubdivisions[params.cityId] = params.subdivisionId;
  }
  const existing = state.cityRegistry[params.cityId];
  if (existing) {
    applyCityPlacement(state, params.cityId);
    return existing;
  }
  if (!state.registeredCities.some((c) => c.cityId === params.cityId)) {
    state.registeredCities.push({
      cityId: params.cityId,
      name: params.cityName,
      countryCode: params.country.countryCode,
      subdivisionId: params.subdivisionId,
      lat: params.lat,
      lon: params.lon,
      createdAtIso: new Date().toISOString(),
    });
  }
  return buildPackForRegisteredCity(state, params);
}

/** Rebuilds packs for portal-created cities after a restart. */
export function rehydrateRegisteredCities(state: PersistedApiState): void {
  for (const city of state.registeredCities) {
    if (state.cityRegistry[city.cityId]) continue;
    const country = state.registeredCountries.find(
      (c) => c.countryCode.toUpperCase() === city.countryCode.toUpperCase(),
    );
    if (!country) continue;
    buildPackForRegisteredCity(state, {
      cityId: city.cityId,
      cityName: city.name,
      country,
      lat: city.lat,
      lon: city.lon,
    });
  }
}

function isStepFreeVehicle(v: RegisteredVehicle): boolean {
  return v.accessibility.wheelchairRamp || v.accessibility.lowFloor;
}

function pct(part: number, whole: number, emptyValue = 0): number {
  return whole > 0 ? Math.round((part / whole) * 100) : emptyValue;
}

export function buildRegionOverviewList(
  state: PersistedApiState,
  countryCode: string,
  filter?: { subdivisionIds?: string[]; cityIds?: string[] },
): RegionInclusivityOverview[] {
  const cc = countryCode.trim().toUpperCase();
  const subdivisionNames = new Map(state.subdivisions.map((d) => [d.subdivisionId, d.name]));
  const cities = Object.values(state.cityRegistry).filter((c) => {
    if ((c.countryCode ?? '').toUpperCase() !== cc) return false;
    const scope = getCityScope(state, c.id);
    if (filter?.subdivisionIds && !(scope.subdivisionId && filter.subdivisionIds.includes(scope.subdivisionId))) {
      return false;
    }
    if (filter?.cityIds && !filter.cityIds.includes(c.id)) return false;
    return true;
  });

  return cities.map((c) => {
    const pack = state.cityPacks[c.id];
    const totalStops = pack ? pack.stops.length : c.stopCount;
    const auditedFromState = Object.values(state.stopAudits[c.id] ?? {}).filter(
      (a) => a.opdVerified,
    ).length;
    const verifiedStops = pack
      ? pack.stops.filter((s) => s.accessibility.opdVerified).length
      : auditedFromState;

    const cityHazards = state.hazards.filter((h) => h.cityId === c.id);
    const resolvedHazardsCount = cityHazards.filter((h) => h.status === 'resolved').length;
    const openHazardsCount = cityHazards.length - resolvedHazardsCount;
    const registeredDriversCount = state.registeredDrivers.filter(
      (d) => d.cityId === c.id && d.active,
    ).length;
    const cityVehicles = state.vehicles.filter((v) => v.cityId === c.id && v.active);
    const operatorCount = state.adminUsers.filter(
      (u) =>
        u.active &&
        (u.role === 'city_operator' || u.role === 'opd_auditor') &&
        u.allowedCityIds.includes(c.id),
    ).length;
    const subdivisionId = getCityScope(state, c.id).subdivisionId;

    return {
      cityId: c.id,
      cityName: c.name,
      countryCode: cc,
      ...(subdivisionId
        ? { subdivisionId, subdivisionName: subdivisionNames.get(subdivisionId) ?? subdivisionId }
        : {}),
      currency: c.currency,
      distanceUnit: c.distanceUnit ?? 'km',
      totalStops,
      verifiedStopsPct: pct(verifiedStops, totalStops),
      totalRoutes: pack ? pack.routes.length : c.routeCount,
      registeredDriversCount,
      registeredVehiclesCount: cityVehicles.length,
      accessibleVehiclesPct: pct(cityVehicles.filter(isStepFreeVehicle).length, cityVehicles.length),
      openHazardsCount,
      resolvedHazardsCount,
      operatorCount,
    };
  });
}

export function buildSubdivisionOverviewList(
  state: PersistedApiState,
  countryCode: string,
  filterSubdivisionIds?: string[],
): SubdivisionInclusivityOverview[] {
  const cc = countryCode.trim().toUpperCase();
  return state.subdivisions
    .filter((d) => d.countryCode.toUpperCase() === cc)
    .filter((d) => !filterSubdivisionIds || filterSubdivisionIds.includes(d.subdivisionId))
    .map((d) => {
      const cities = buildRegionOverviewList(state, cc, { subdivisionIds: [d.subdivisionId] });
      const cityIds = new Set(cities.map((c) => c.cityId));
      const totalStops = cities.reduce((s, c) => s + c.totalStops, 0);
      const verifiedStops = cities.reduce((s, c) => s + (c.verifiedStopsPct * c.totalStops) / 100, 0);
      const vehicles = state.vehicles.filter((v) => v.active && cityIds.has(v.cityId));
      return {
        subdivisionId: d.subdivisionId,
        name: d.name,
        countryCode: cc,
        status: d.status,
        cityCount: cities.length,
        totalStops,
        verifiedStopsPct: pct(verifiedStops, totalStops),
        registeredDriversCount: cities.reduce((s, c) => s + c.registeredDriversCount, 0),
        registeredVehiclesCount: vehicles.length,
        accessibleVehiclesPct: pct(vehicles.filter(isStepFreeVehicle).length, vehicles.length),
        verifiedVehiclesPct: pct(vehicles.filter((v) => v.verification).length, vehicles.length),
        openHazardsCount: cities.reduce((s, c) => s + c.openHazardsCount, 0),
        adminCount: state.adminUsers.filter(
          (u) => u.active && u.role === 'region_admin' && u.allowedSubdivisionIds.includes(d.subdivisionId),
        ).length,
      };
    });
}

/**
 * Inclusivity score (0-100), weighted toward what riders with disabilities feel:
 * 40% OPD-verified stops, 25% step-free share of the registered fleet,
 * 20% hazards resolved, 15% coverage (subdivisions / cities / drivers onboarded).
 */
export function computeInclusivityScore(params: {
  verifiedStopsPct: number;
  accessibleVehiclesPct: number;
  hazardsResolvedPct: number;
  subdivisionCount: number;
  cityCount: number;
  driverCount: number;
}): number {
  const coverage = Math.min(
    15,
    params.subdivisionCount * 2 + params.cityCount * 3 + params.driverCount,
  );
  return Math.min(
    100,
    Math.round(
      params.verifiedStopsPct * 0.4 +
        params.accessibleVehiclesPct * 0.25 +
        params.hazardsResolvedPct * 0.2 +
        coverage,
    ),
  );
}

export function buildCountryOverviewList(
  state: PersistedApiState,
  filterCountryCodes?: string[],
): CountryInclusivityOverview[] {
  const allowedSet = filterCountryCodes
    ? new Set(filterCountryCodes.map((c) => c.toUpperCase()))
    : null;

  return state.registeredCountries
    .filter((cnt) => !allowedSet || allowedSet.has(cnt.countryCode.toUpperCase()))
    .map((cnt) => {
      const cc = cnt.countryCode.toUpperCase();
      const regions = buildRegionOverviewList(state, cc);
      const totalStops = regions.reduce((s, r) => s + r.totalStops, 0);
      const weightedVerified = regions.reduce(
        (s, r) => s + (r.verifiedStopsPct * r.totalStops) / 100,
        0,
      );
      const verifiedStopsPct = pct(weightedVerified, totalStops);
      const totalRoutes = regions.reduce((s, r) => s + r.totalRoutes, 0);
      const activeDriversCount = regions.reduce((s, r) => s + r.registeredDriversCount, 0);
      const openHazards = regions.reduce((s, r) => s + r.openHazardsCount, 0);
      const resolvedHazards = regions.reduce((s, r) => s + r.resolvedHazardsCount, 0);
      const hazardsResolvedPct = pct(resolvedHazards, openHazards + resolvedHazards, 100);
      const cityIds = new Set(regions.map((r) => r.cityId));
      const vehicles = state.vehicles.filter((v) => v.active && cityIds.has(v.cityId));
      const accessibleVehiclesPct = pct(vehicles.filter(isStepFreeVehicle).length, vehicles.length);
      const subdivisionCount = state.subdivisions.filter(
        (d) => d.countryCode.toUpperCase() === cc,
      ).length;

      return {
        countryCode: cnt.countryCode,
        countryName: cnt.countryName,
        authorityName: cnt.authorityName,
        currency: cnt.currency,
        distanceUnit: cnt.distanceUnit,
        status: cnt.status,
        subdivisionLabel: cnt.subdivisionLabel ?? 'Region',
        subdivisionCount,
        registeredCityCount: regions.length,
        totalStops,
        verifiedStopsPct,
        totalRoutes,
        activeDriversCount,
        registeredRidersCount: state.riders.filter((r) => r.countryCode.toUpperCase() === cc).length,
        registeredVehiclesCount: vehicles.length,
        accessibleVehiclesPct,
        hazardsResolvedPct,
        inclusivityScore: computeInclusivityScore({
          verifiedStopsPct,
          accessibleVehiclesPct,
          hazardsResolvedPct,
          subdivisionCount,
          cityCount: regions.length,
          driverCount: activeDriversCount,
        }),
      };
    });
}
