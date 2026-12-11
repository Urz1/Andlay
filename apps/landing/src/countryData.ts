import { useEffect, useState } from 'react';
import { alpha2ToNumeric } from 'i18n-iso-countries';

export type IndicatorKey = 'stepFree' | 'verifiedStops' | 'liveBuses' | 'languages';

export type Country = {
  code: string;
  name: string;
  score: number;
  indicators: Partial<Record<IndicatorKey, number>>;
  cities?: number;
  stops?: number;
};

export const INDICATORS: { key: IndicatorKey; label: string }[] = [
  { key: 'stepFree', label: 'Buses with a ramp or low floor' },
  { key: 'verifiedStops', label: 'Stops checked by an auditor' },
  { key: 'liveBuses', label: 'Buses with live position' },
  { key: 'languages', label: 'Languages covered' },
];

const s = (code: string, name: string, score: number, stepFree: number, verifiedStops: number, liveBuses: number, languages: number): Country => ({
  code, name, score, indicators: { stepFree, verifiedStops, liveBuses, languages },
});

// SAMPLE DATA, used for the demo and whenever the API cannot be reached.
export const SAMPLE: Country[] = [
  s('FI', 'Finland', 91, 96, 88, 94, 80),
  s('DE', 'Germany', 86, 90, 82, 91, 78),
  s('JP', 'Japan', 84, 88, 85, 90, 70),
  s('AU', 'Australia', 79, 84, 74, 86, 72),
  s('US', 'United States', 74, 80, 68, 82, 76),
  s('BR', 'Brazil', 58, 55, 48, 66, 60),
  s('IN', 'India', 52, 46, 42, 61, 74),
  s('RW', 'Rwanda', 49, 44, 52, 50, 40),
  s('KE', 'Kenya', 41, 36, 38, 49, 52),
  s('ET', 'Ethiopia', 34, 28, 30, 38, 58),
  s('NG', 'Nigeria', 31, 25, 27, 36, 50),
];

type ApiCountry = {
  countryCode: string;
  countryName: string;
  inclusivityScore: number;
  accessibleVehiclesPct: number;
  verifiedStopsPct: number;
  registeredCityCount: number;
  totalStops: number;
};

const API_BASE: string = import.meta.env.VITE_API_URL ?? '';

/** Live figures from the public benchmark endpoint, or null when unavailable. */
export function useLiveCountries(): Country[] | null {
  const [live, setLive] = useState<Country[] | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    fetch(`${API_BASE}/v1/public/benchmark`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body: { countries?: ApiCountry[] }) => {
        const list = (body.countries ?? []).map<Country>((c) => ({
          code: c.countryCode.toUpperCase(),
          name: c.countryName,
          score: c.inclusivityScore,
          indicators: { stepFree: c.accessibleVehiclesPct, verifiedStops: c.verifiedStopsPct },
          cities: c.registeredCityCount,
          stops: c.totalStops,
        }));
        setLive(list.length > 0 ? list : null);
      })
      .catch(() => setLive(null));
    return () => ctl.abort();
  }, []);
  return live;
}

/** ISO alpha-2 to the numeric id used by the world map, without leading zeros. */
export function numericId(code: string): string {
  const n = alpha2ToNumeric(code.toUpperCase());
  return n ? String(Number(n)) : '0';
}

// Flags load on demand, so only the ones a visitor sees are fetched.
const flagLoaders = import.meta.glob<string>('/node_modules/flag-icons/flags/4x3/*.svg', { query: '?url', import: 'default' });
const flagCache = new Map<string, string>();

export function useFlag(code: string): string | null {
  const [url, setUrl] = useState<string | null>(flagCache.get(code) ?? null);
  useEffect(() => {
    const cached = flagCache.get(code);
    if (cached) { setUrl(cached); return; }
    const load = flagLoaders[`/node_modules/flag-icons/flags/4x3/${code.toLowerCase()}.svg`];
    if (!load) { setUrl(null); return; }
    let live = true;
    load().then((u) => { flagCache.set(code, u); if (live) setUrl(u); });
    return () => { live = false; };
  }, [code]);
  return url;
}
