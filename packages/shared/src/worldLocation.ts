import type { CityPack } from './schemas.js';
import type { DistanceUnit } from './routine.js';
import { haversineMeters } from './transit.js';

export interface DetectedCountryInfo {
  countryCode: string;
  countryName: string;
  currency: string;
  distanceUnit: DistanceUnit;
  defaultLanguage: string;
  languages: string[];
  region: string;
}

interface CountryGeoRule extends DetectedCountryInfo {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

const COUNTRY_GEO_RULES: CountryGeoRule[] = [
  // Horn & East Africa
  { countryCode: 'ET', countryName: 'Ethiopia', currency: 'ETB', distanceUnit: 'km', defaultLanguage: 'am', languages: ['am', 'en', 'om', 'ti', 'so'], region: 'East Africa', minLat: 3.4, maxLat: 14.9, minLon: 33.0, maxLon: 48.0 },
  { countryCode: 'KE', countryName: 'Kenya', currency: 'KES', distanceUnit: 'km', defaultLanguage: 'en', languages: ['en', 'sw'], region: 'East Africa', minLat: -4.7, maxLat: 5.0, minLon: 33.9, maxLon: 41.9 },
  { countryCode: 'RW', countryName: 'Rwanda', currency: 'RWF', distanceUnit: 'km', defaultLanguage: 'en', languages: ['rw', 'en', 'fr'], region: 'East Africa', minLat: -2.9, maxLat: -1.0, minLon: 28.8, maxLon: 30.9 },
  { countryCode: 'UG', countryName: 'Uganda', currency: 'UGX', distanceUnit: 'km', defaultLanguage: 'en', languages: ['en', 'sw'], region: 'East Africa', minLat: -1.5, maxLat: 4.2, minLon: 29.5, maxLon: 35.0 },
  { countryCode: 'TZ', countryName: 'Tanzania', currency: 'TZS', distanceUnit: 'km', defaultLanguage: 'sw', languages: ['sw', 'en'], region: 'East Africa', minLat: -11.8, maxLat: -1.0, minLon: 29.3, maxLon: 40.5 },
  // West / North / Southern Africa
  { countryCode: 'NG', countryName: 'Nigeria', currency: 'NGN', distanceUnit: 'km', defaultLanguage: 'en', languages: ['en'], region: 'West Africa', minLat: 4.2, maxLat: 13.9, minLon: 2.7, maxLon: 14.7 },
  { countryCode: 'GH', countryName: 'Ghana', currency: 'GHS', distanceUnit: 'km', defaultLanguage: 'en', languages: ['en'], region: 'West Africa', minLat: 4.7, maxLat: 11.2, minLon: -3.3, maxLon: 1.2 },
  { countryCode: 'EG', countryName: 'Egypt', currency: 'EGP', distanceUnit: 'km', defaultLanguage: 'ar', languages: ['ar', 'en'], region: 'North Africa', minLat: 22.0, maxLat: 31.7, minLon: 24.7, maxLon: 36.9 },
  { countryCode: 'ZA', countryName: 'South Africa', currency: 'ZAR', distanceUnit: 'km', defaultLanguage: 'en', languages: ['en'], region: 'Southern Africa', minLat: -34.9, maxLat: -22.1, minLon: 16.4, maxLon: 32.9 },
  // North America
  { countryCode: 'US', countryName: 'United States', currency: 'USD', distanceUnit: 'miles', defaultLanguage: 'en', languages: ['en', 'es'], region: 'North America', minLat: 24.5, maxLat: 49.4, minLon: -125.0, maxLon: -66.9 },
  { countryCode: 'CA', countryName: 'Canada', currency: 'CAD', distanceUnit: 'km', defaultLanguage: 'en', languages: ['en', 'fr'], region: 'North America', minLat: 41.7, maxLat: 83.1, minLon: -141.0, maxLon: -52.6 },
  { countryCode: 'MX', countryName: 'Mexico', currency: 'MXN', distanceUnit: 'km', defaultLanguage: 'es', languages: ['es', 'en'], region: 'North America', minLat: 14.5, maxLat: 32.7, minLon: -118.4, maxLon: -86.7 },
  // South America
  { countryCode: 'BR', countryName: 'Brazil', currency: 'BRL', distanceUnit: 'km', defaultLanguage: 'pt', languages: ['pt', 'en'], region: 'South America', minLat: -33.8, maxLat: 5.3, minLon: -74.0, maxLon: -34.7 },
  { countryCode: 'AR', countryName: 'Argentina', currency: 'ARS', distanceUnit: 'km', defaultLanguage: 'es', languages: ['es', 'en'], region: 'South America', minLat: -55.1, maxLat: -21.8, minLon: -73.6, maxLon: -53.6 },
  // Europe
  { countryCode: 'FI', countryName: 'Finland', currency: 'EUR', distanceUnit: 'km', defaultLanguage: 'fi', languages: ['fi', 'sv', 'en'], region: 'Europe', minLat: 59.7, maxLat: 70.1, minLon: 20.5, maxLon: 31.6 },
  { countryCode: 'SE', countryName: 'Sweden', currency: 'SEK', distanceUnit: 'km', defaultLanguage: 'sv', languages: ['sv', 'en'], region: 'Europe', minLat: 55.3, maxLat: 69.1, minLon: 11.1, maxLon: 24.2 },
  { countryCode: 'NO', countryName: 'Norway', currency: 'NOK', distanceUnit: 'km', defaultLanguage: 'no', languages: ['no', 'en'], region: 'Europe', minLat: 57.9, maxLat: 71.2, minLon: 4.6, maxLon: 31.1 },
  { countryCode: 'NL', countryName: 'Netherlands', currency: 'EUR', distanceUnit: 'km', defaultLanguage: 'nl', languages: ['nl', 'en'], region: 'Europe', minLat: 50.7, maxLat: 53.6, minLon: 3.3, maxLon: 7.2 },
  { countryCode: 'GB', countryName: 'United Kingdom', currency: 'GBP', distanceUnit: 'miles', defaultLanguage: 'en', languages: ['en'], region: 'Europe', minLat: 49.9, maxLat: 60.9, minLon: -8.6, maxLon: 1.8 },
  { countryCode: 'FR', countryName: 'France', currency: 'EUR', distanceUnit: 'km', defaultLanguage: 'fr', languages: ['fr', 'en'], region: 'Europe', minLat: 41.3, maxLat: 51.1, minLon: -5.1, maxLon: 9.6 },
  { countryCode: 'DE', countryName: 'Germany', currency: 'EUR', distanceUnit: 'km', defaultLanguage: 'de', languages: ['de', 'en'], region: 'Europe', minLat: 47.2, maxLat: 55.1, minLon: 5.8, maxLon: 15.1 },
  { countryCode: 'ES', countryName: 'Spain', currency: 'EUR', distanceUnit: 'km', defaultLanguage: 'es', languages: ['es', 'en'], region: 'Europe', minLat: 36.0, maxLat: 43.8, minLon: -9.3, maxLon: 4.3 },
  { countryCode: 'IT', countryName: 'Italy', currency: 'EUR', distanceUnit: 'km', defaultLanguage: 'it', languages: ['it', 'en'], region: 'Europe', minLat: 36.6, maxLat: 47.1, minLon: 6.6, maxLon: 18.5 },
  { countryCode: 'TR', countryName: 'Turkey', currency: 'TRY', distanceUnit: 'km', defaultLanguage: 'tr', languages: ['tr', 'en'], region: 'Europe / Asia', minLat: 35.8, maxLat: 42.1, minLon: 26.0, maxLon: 44.8 },
  // Middle East & Asia & Oceania
  { countryCode: 'AE', countryName: 'United Arab Emirates', currency: 'AED', distanceUnit: 'km', defaultLanguage: 'ar', languages: ['ar', 'en'], region: 'Middle East', minLat: 22.6, maxLat: 26.1, minLon: 51.5, maxLon: 56.4 },
  { countryCode: 'SA', countryName: 'Saudi Arabia', currency: 'SAR', distanceUnit: 'km', defaultLanguage: 'ar', languages: ['ar', 'en'], region: 'Middle East', minLat: 16.3, maxLat: 32.2, minLon: 34.5, maxLon: 55.7 },
  { countryCode: 'IN', countryName: 'India', currency: 'INR', distanceUnit: 'km', defaultLanguage: 'en', languages: ['en', 'hi'], region: 'Asia', minLat: 6.7, maxLat: 35.5, minLon: 68.1, maxLon: 97.4 },
  { countryCode: 'CN', countryName: 'China', currency: 'CNY', distanceUnit: 'km', defaultLanguage: 'zh', languages: ['zh', 'en'], region: 'Asia', minLat: 18.1, maxLat: 53.6, minLon: 73.5, maxLon: 135.1 },
  { countryCode: 'JP', countryName: 'Japan', currency: 'JPY', distanceUnit: 'km', defaultLanguage: 'ja', languages: ['ja', 'en'], region: 'Asia', minLat: 24.0, maxLat: 45.6, minLon: 122.9, maxLon: 145.8 },
  { countryCode: 'PK', countryName: 'Pakistan', currency: 'PKR', distanceUnit: 'km', defaultLanguage: 'en', languages: ['ur', 'en'], region: 'Asia', minLat: 23.6, maxLat: 37.1, minLon: 60.9, maxLon: 77.8 },
  { countryCode: 'BD', countryName: 'Bangladesh', currency: 'BDT', distanceUnit: 'km', defaultLanguage: 'bn', languages: ['bn', 'en'], region: 'Asia', minLat: 20.6, maxLat: 26.6, minLon: 88.0, maxLon: 92.7 },
  { countryCode: 'ID', countryName: 'Indonesia', currency: 'IDR', distanceUnit: 'km', defaultLanguage: 'id', languages: ['id', 'en'], region: 'Asia', minLat: -11.0, maxLat: 6.1, minLon: 95.0, maxLon: 141.0 },
  { countryCode: 'AU', countryName: 'Australia', currency: 'AUD', distanceUnit: 'km', defaultLanguage: 'en', languages: ['en'], region: 'Oceania', minLat: -43.7, maxLat: -10.6, minLon: 113.3, maxLon: 153.7 },
];

/**
 * Deterministic, offline-capable (<1ms) country & unit detection from any
 * WGS84 (lat, lon) coordinate on Earth.
 */
export function detectCountryFromCoords(lat: number, lon: number): DetectedCountryInfo {
  const safeLat = Math.max(-90, Math.min(90, lat));
  const safeLon = Math.max(-180, Math.min(180, lon));

  for (const rule of COUNTRY_GEO_RULES) {
    if (
      safeLat >= rule.minLat &&
      safeLat <= rule.maxLat &&
      safeLon >= rule.minLon &&
      safeLon <= rule.maxLon
    ) {
      return {
        countryCode: rule.countryCode,
        countryName: rule.countryName,
        currency: rule.currency,
        distanceUnit: rule.distanceUnit,
        defaultLanguage: rule.defaultLanguage,
        languages: rule.languages,
        region: rule.region,
      };
    }
  }

  // Continental fallback so every coordinate on Earth resolves cleanly
  if (safeLon >= -170 && safeLon <= -30) {
    return {
      countryCode: safeLat >= 15 ? 'NA' : 'SA',
      countryName: safeLat >= 15 ? 'North America' : 'South America',
      currency: 'USD',
      distanceUnit: 'km',
      defaultLanguage: 'en',
      languages: ['en', 'es'],
      region: safeLat >= 15 ? 'North America' : 'South America',
    };
  }
  if (safeLon > -30 && safeLon <= 55 && safeLat < 35) {
    return {
      countryCode: 'AF',
      countryName: 'Africa',
      currency: 'USD',
      distanceUnit: 'km',
      defaultLanguage: 'en',
      languages: ['en', 'fr', 'ar'],
      region: 'Africa',
    };
  }
  if (safeLon > -15 && safeLon <= 45 && safeLat >= 35) {
    return {
      countryCode: 'EU',
      countryName: 'Europe',
      currency: 'EUR',
      distanceUnit: 'km',
      defaultLanguage: 'en',
      languages: ['en', 'fr', 'de'],
      region: 'Europe',
    };
  }
  return {
    countryCode: 'AP',
    countryName: 'Asia-Pacific',
    currency: 'USD',
    distanceUnit: 'km',
    defaultLanguage: 'en',
    languages: ['en'],
    region: 'Asia-Pacific',
  };
}

/**
 * Generates a live, schema-compliant CityPack for any coordinate on Earth when
 * no pre-loaded regional transit pack covers the user's location.
 */
export function buildGlobalCityPackForLocation(params: {
  lat: number;
  lon: number;
  cityName?: string;
  countryInfo?: DetectedCountryInfo;
}): CityPack {
  const country = params.countryInfo ?? detectCountryFromCoords(params.lat, params.lon);
  const label = params.cityName?.trim() || `${country.countryName} Local Transit`;
  const cityId = `global-${country.countryCode.toLowerCase()}-${Math.round(params.lat * 100)}-${Math.round(params.lon * 100)}`;

  const s1Lat = Number(params.lat.toFixed(5));
  const s1Lon = Number(params.lon.toFixed(5));
  const s2Lat = Number((params.lat + 0.008).toFixed(5));
  const s2Lon = Number((params.lon + 0.009).toFixed(5));
  const s3Lat = Number((params.lat + 0.016).toFixed(5));
  const s3Lon = Number((params.lon + 0.018).toFixed(5));

  return {
    city: {
      id: cityId,
      name: label,
      country: country.countryName,
      currency: country.currency,
      distanceUnit: country.distanceUnit,
      languages: country.languages,
      defaultLanguage: country.defaultLanguage,
      enabledModes: ['bus', 'assist_ride'],
      supportsLiveGtfsRt: false,
      demo: true,
      demoRoutePresets: [['Current Location', `${label} Central`]],
    },
    stops: [
      {
        id: `${cityId}-origin`,
        cityId,
        name: 'Current Location Stop',
        lat: s1Lat,
        lon: s1Lon,
        accessibility: {
          wheelchairBoarding: 'unaudited',
          curbRampSlopeOk: 'unaudited',
          tactilePavingStatus: 'unaudited',
          hasShelter: false,
          hasSeating: false,
          hasLighting: false,
          safetyRating: 'unaudited',
          landmarkAudioCue: `Local transit pickup near ${s1Lat.toFixed(3)}, ${s1Lon.toFixed(3)}.`,
          opdVerified: false,
        },
      },
      {
        id: `${cityId}-mid`,
        cityId,
        name: `${label} Midpoint`,
        lat: s2Lat,
        lon: s2Lon,
        accessibility: {
          wheelchairBoarding: 'unaudited',
          curbRampSlopeOk: 'unaudited',
          tactilePavingStatus: 'unaudited',
          hasShelter: false,
          hasSeating: false,
          hasLighting: false,
          safetyRating: 'unaudited',
          landmarkAudioCue: `Midpoint transit stop in ${country.countryName}.`,
          opdVerified: false,
        },
      },
      {
        id: `${cityId}-central`,
        cityId,
        name: `${label} Central`,
        lat: s3Lat,
        lon: s3Lon,
        accessibility: {
          wheelchairBoarding: 'unaudited',
          curbRampSlopeOk: 'unaudited',
          tactilePavingStatus: 'unaudited',
          hasShelter: false,
          hasSeating: false,
          hasLighting: false,
          safetyRating: 'unaudited',
          landmarkAudioCue: `Central hub in ${country.countryName}.`,
          opdVerified: false,
        },
      },
    ],
    routes: [
      {
        id: `${cityId}-local-1`,
        cityId,
        code: 'L-1',
        name: `Current Location — ${label} Central`,
        mode: 'bus',
        operator: `${country.countryName} Local Transit`,
        colorHex: '#0F766E',
        stopIds: [`${cityId}-origin`, `${cityId}-mid`, `${cityId}-central`],
        headwayMinutes: 12,
        vehicleAccessibility: {
          floorType: 'low_floor_kneeling',
          rampOrLift: true,
          audioStopAnnouncements: true,
          visualStopDisplays: true,
          crowdingLevel: 'low',
        },
        fareEstimateLocal: 1,
        currency: country.currency,
      },
    ],
    hazards: [],
    generatedAtIso: new Date().toISOString(),
  };
}

/**
 * Matches (lat, lon) to the closest pre-loaded CityPack within maxMatchMeters (default 50km),
 * or synthesizes a global location-aware CityPack for any location on Earth.
 */
export function resolveCityOrGlobalPack(params: {
  lat: number;
  lon: number;
  packs: Record<string, CityPack>;
  cityName?: string;
  maxMatchMeters?: number;
}): { pack: CityPack; matchedPreloaded: boolean; country: DetectedCountryInfo } {
  const { lat, lon, packs, cityName, maxMatchMeters = 50_000 } = params;
  const country = detectCountryFromCoords(lat, lon);

  let bestPack: CityPack | null = null;
  let bestDist = Infinity;

  for (const pack of Object.values(packs)) {
    for (const stop of pack.stops) {
      if (stop.lat === null || stop.lon === null) continue;
      const dist = haversineMeters(lat, lon, stop.lat, stop.lon);
      if (dist < bestDist) {
        bestDist = dist;
        bestPack = pack;
      }
    }
  }

  if (bestPack && bestDist <= maxMatchMeters) {
    return { pack: bestPack, matchedPreloaded: true, country };
  }

  return {
    pack: buildGlobalCityPackForLocation({
      lat,
      lon,
      cityName,
      countryInfo: country,
    }),
    matchedPreloaded: false,
    country,
  };
}

export interface WorldCityPreset {
  name: string;
  country: string;
  lat: number;
  lon: number;
}

export const WORLD_CITY_DIRECTORY: WorldCityPreset[] = [
  { name: 'London', country: 'United Kingdom', lat: 51.5074, lon: -0.1278 },
  { name: 'New York', country: 'United States', lat: 40.7128, lon: -74.006 },
  { name: 'Tokyo', country: 'Japan', lat: 35.6762, lon: 139.6503 },
  { name: 'Nairobi', country: 'Kenya', lat: -1.2921, lon: 36.8219 },
  { name: 'Cairo', country: 'Egypt', lat: 30.0444, lon: 31.2357 },
  { name: 'Lagos', country: 'Nigeria', lat: 6.5244, lon: 3.3792 },
  { name: 'Johannesburg', country: 'South Africa', lat: -26.2041, lon: 28.0473 },
  { name: 'Paris', country: 'France', lat: 48.8566, lon: 2.3522 },
  { name: 'Berlin', country: 'Germany', lat: 52.52, lon: 13.405 },
  { name: 'Istanbul', country: 'Turkey', lat: 41.0082, lon: 28.9784 },
  { name: 'Dubai', country: 'United Arab Emirates', lat: 25.2048, lon: 55.2708 },
  { name: 'Mumbai', country: 'India', lat: 19.076, lon: 72.8777 },
  { name: 'Beijing', country: 'China', lat: 39.9042, lon: 116.4074 },
  { name: 'São Paulo', country: 'Brazil', lat: -23.5505, lon: -46.6333 },
  { name: 'Mexico City', country: 'Mexico', lat: 19.4326, lon: -99.1332 },
  { name: 'Toronto', country: 'Canada', lat: 43.6532, lon: -79.3832 },
  { name: 'Sydney', country: 'Australia', lat: -33.8688, lon: 151.2093 },
];

export function searchWorldCityDirectory(query: string): WorldCityPreset[] {
  const q = query.trim().toLowerCase();
  if (!q) return WORLD_CITY_DIRECTORY;
  return WORLD_CITY_DIRECTORY.filter(
    (c) => c.name.toLowerCase().includes(q) || c.country.toLowerCase().includes(q),
  );
}

/** Static country metadata (currency, units, languages) by ISO code, if known. */
export function getCountryInfoByCode(countryCode: string): DetectedCountryInfo | undefined {
  const cc = countryCode.trim().toUpperCase();
  const rule = COUNTRY_GEO_RULES.find((r) => r.countryCode === cc);
  if (!rule) return undefined;
  const { minLat: _a, maxLat: _b, minLon: _c, maxLon: _d, ...info } = rule;
  return info;
}

/**
 * Approximate centre of a country's bounding box. Used only as a last-resort
 * map anchor when an admin registers a city without coordinates.
 */
export function getCountryCentroid(countryCode: string): { lat: number; lon: number } | undefined {
  const cc = countryCode.trim().toUpperCase();
  const rule = COUNTRY_GEO_RULES.find((r) => r.countryCode === cc);
  if (!rule) return undefined;
  return {
    lat: Number(((rule.minLat + rule.maxLat) / 2).toFixed(4)),
    lon: Number(((rule.minLon + rule.maxLon) / 2).toFixed(4)),
  };
}

/**
 * Resolves an ISO country code for a CityPack: explicit `city.countryCode`
 * first, then the country of its first geocoded stop (or bounds centre).
 * Returns undefined when it only resolves to a continental fallback.
 */
export function resolvePackCountryCode(pack: CityPack): string | undefined {
  if (pack.city.countryCode) return pack.city.countryCode.toUpperCase();
  const stop = pack.stops.find(
    (s) => typeof s.lat === 'number' && typeof s.lon === 'number',
  );
  let lat: number | undefined = stop?.lat ?? undefined;
  let lon: number | undefined = stop?.lon ?? undefined;
  if ((lat === undefined || lon === undefined) && pack.city.bounds) {
    lat = (pack.city.bounds.minLat + pack.city.bounds.maxLat) / 2;
    lon = (pack.city.bounds.minLon + pack.city.bounds.maxLon) / 2;
  }
  if (lat === undefined || lon === undefined) return undefined;
  const detected = detectCountryFromCoords(lat, lon);
  return COUNTRY_GEO_RULES.some((r) => r.countryCode === detected.countryCode)
    ? detected.countryCode
    : undefined;
}

/** All countries the platform knows by name, sorted A–Z (for pickers). */
export function listKnownCountries(): { countryCode: string; countryName: string }[] {
  return COUNTRY_GEO_RULES.map((r) => ({ countryCode: r.countryCode, countryName: r.countryName })).sort((a, b) =>
    a.countryName.localeCompare(b.countryName),
  );
}
