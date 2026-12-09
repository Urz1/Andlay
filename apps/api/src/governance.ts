import {
  buildGlobalCityPackForLocation,
  type CityConfig,
  type CountryInclusivityOverview,
  type GovernanceCountry,
  type RegionInclusivityOverview,
} from '@inclusive-mobility/shared';
import type { PersistedApiState } from './store.js';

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

export function registerRegionPackIfMissing(
  state: PersistedApiState,
  params: {
    cityId: string;
    cityName: string;
    country: GovernanceCountry;
    lat: number;
    lon: number;
  },
): CityConfig {
  const existing = state.cityRegistry[params.cityId];
  if (existing) return existing;

  const pack = buildGlobalCityPackForLocation({
    lat: params.lat,
    lon: params.lon,
    cityName: params.cityName,
    countryInfo: {
      countryName: params.country.countryName,
      countryCode: params.country.countryCode,
      currency: params.country.currency,
      distanceUnit: params.country.distanceUnit,
      defaultLanguage: 'en',
      languages: ['en'],
      region: params.country.countryName,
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
  return state.cityRegistry[params.cityId];
}

export function buildRegionOverviewList(
  state: PersistedApiState,
  countryCode: string,
): RegionInclusivityOverview[] {
  const cc = countryCode.trim().toUpperCase();
  const cities = Object.values(state.cityRegistry).filter(
    (c) => (c.countryCode ?? '').toUpperCase() === cc,
  );

  return cities.map((c) => {
    const pack = state.cityPacks[c.id];
    const totalStops = pack ? pack.stops.length : c.stopCount;
    const auditedFromState = Object.values(state.stopAudits[c.id] ?? {}).filter(
      (a) => a.opdVerified,
    ).length;
    const verifiedStops = pack
      ? pack.stops.filter((s) => s.accessibility.opdVerified).length
      : auditedFromState;
    const verifiedStopsPct =
      totalStops > 0 ? Math.round((verifiedStops / totalStops) * 100) : 0;

    const cityHazards = state.hazards.filter((h) => h.cityId === c.id);
    const resolvedHazardsCount = cityHazards.filter((h) => h.status === 'resolved').length;
    const openHazardsCount = cityHazards.length - resolvedHazardsCount;
    const registeredDriversCount = state.registeredDrivers.filter(
      (d) => d.cityId === c.id && d.active,
    ).length;
    const operatorCount = state.adminUsers.filter(
      (u) =>
        u.active &&
        (u.role === 'city_operator' || u.role === 'opd_auditor') &&
        u.allowedCityIds.includes(c.id),
    ).length;

    return {
      cityId: c.id,
      cityName: c.name,
      countryCode: cc,
      currency: c.currency,
      distanceUnit: c.distanceUnit ?? 'km',
      totalStops,
      verifiedStopsPct,
      totalRoutes: pack ? pack.routes.length : c.routeCount,
      registeredDriversCount,
      openHazardsCount,
      resolvedHazardsCount,
      operatorCount,
    };
  });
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
      const regions = buildRegionOverviewList(state, cnt.countryCode);
      const totalStops = regions.reduce((s, r) => s + r.totalStops, 0);
      const weightedVerified = regions.reduce(
        (s, r) => s + (r.verifiedStopsPct * r.totalStops) / 100,
        0,
      );
      const verifiedStopsPct =
        totalStops > 0 ? Math.round((weightedVerified / totalStops) * 100) : 0;
      const totalRoutes = regions.reduce((s, r) => s + r.totalRoutes, 0);
      const activeDriversCount = regions.reduce(
        (s, r) => s + r.registeredDriversCount,
        0,
      );
      const openHazards = regions.reduce((s, r) => s + r.openHazardsCount, 0);
      const resolvedHazards = regions.reduce((s, r) => s + r.resolvedHazardsCount, 0);
      const totalHazards = openHazards + resolvedHazards;
      const hazardsResolvedPct =
        totalHazards > 0 ? Math.round((resolvedHazards / totalHazards) * 100) : 100;

      const inclusivityScore = Math.min(
        100,
        Math.round(
          verifiedStopsPct * 0.55 +
            hazardsResolvedPct * 0.25 +
            Math.min(20, regions.length * 6 + activeDriversCount * 2),
        ),
      );

      return {
        countryCode: cnt.countryCode,
        countryName: cnt.countryName,
        authorityName: cnt.authorityName,
        currency: cnt.currency,
        distanceUnit: cnt.distanceUnit,
        status: cnt.status,
        registeredCityCount: regions.length,
        totalStops,
        verifiedStopsPct,
        totalRoutes,
        activeDriversCount,
        hazardsResolvedPct,
        inclusivityScore,
      };
    });
}
