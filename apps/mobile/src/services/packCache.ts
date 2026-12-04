import { SAMPLE_CITY_PACKS, type CityPack } from '@inclusive-mobility/shared';

export interface StorageLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export const PACK_STORAGE_PREFIX = 'im_city_pack_v1:';
export const PACK_LRU_KEY = 'im_city_pack_lru_v1';
export const MAX_CACHED_PACKS = 3;
export const SELECTED_CITY_KEY = 'im_selected_city_v1';

export async function readJsonFromStorage<T>(
  storage: StorageLike,
  key: string,
): Promise<T | null> {
  try {
    const raw = await storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function writeJsonToStorage(
  storage: StorageLike,
  key: string,
  value: unknown,
): Promise<boolean> {
  const payload = JSON.stringify(value);
  try {
    await storage.setItem(key, payload);
    return true;
  } catch {
    // Evict oldest cached packs if storage quota (e.g. Web localStorage 5MB) is exceeded
    try {
      const list = (await readJsonFromStorage<string[]>(storage, PACK_LRU_KEY)) ?? [];
      while (list.length > 0) {
        const oldest = list.pop();
        if (!oldest) break;
        await storage.removeItem(`${PACK_STORAGE_PREFIX}${oldest}`);
        await storage.removeItem(`${PACK_STORAGE_PREFIX}etag:${oldest}`);
        await storage.removeItem(`${PACK_STORAGE_PREFIX}ver:${oldest}`);
        await storage.setItem(PACK_LRU_KEY, JSON.stringify(list));
        try {
          await storage.setItem(key, payload);
          return true;
        } catch {
          // Continue evicting
        }
      }
    } catch {
      // Ignore cleanup errors
    }
    return false;
  }
}

export async function touchPackLruInStorage(
  storage: StorageLike,
  cityId: string,
): Promise<void> {
  const list = (await readJsonFromStorage<string[]>(storage, PACK_LRU_KEY)) ?? [];
  const next = [cityId, ...list.filter((id) => id !== cityId)];
  const evicted = next.slice(MAX_CACHED_PACKS);
  for (const oldId of evicted) {
    try {
      await storage.removeItem(`${PACK_STORAGE_PREFIX}${oldId}`);
      await storage.removeItem(`${PACK_STORAGE_PREFIX}etag:${oldId}`);
      await storage.removeItem(`${PACK_STORAGE_PREFIX}ver:${oldId}`);
    } catch {
      // Ignore removal errors
    }
  }
  await writeJsonToStorage(storage, PACK_LRU_KEY, next.slice(0, MAX_CACHED_PACKS));
}

export async function fetchCityPackOfflineFirstWithStorage(params: {
  cityId: string;
  apiBaseUrl: string;
  storage: StorageLike;
  fetchFn?: typeof fetch;
  onLiveSuccess?: () => void;
}): Promise<{ pack: CityPack | null; source: 'live' | 'offline_cache' | 'unavailable'; error?: string }> {
  const { cityId, apiBaseUrl, storage, fetchFn = fetch, onLiveSuccess } = params;
  const cached = await readJsonFromStorage<CityPack>(storage, `${PACK_STORAGE_PREFIX}${cityId}`);
  const cachedEtag = await readJsonFromStorage<string>(storage, `${PACK_STORAGE_PREFIX}etag:${cityId}`);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const headers: Record<string, string> = {};
    if (cached && cachedEtag) {
      headers['If-None-Match'] = cachedEtag;
    }
    const res = await fetchFn(`${apiBaseUrl}/v1/cities/${cityId}/pack`, {
      headers,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.status === 304 && cached) {
      await touchPackLruInStorage(storage, cityId);
      onLiveSuccess?.();
      return { pack: cached, source: 'live' };
    }

    if (res.ok) {
      const pack = (await res.json()) as CityPack;
      const etag = res.headers.get('ETag');
      await writeJsonToStorage(storage, `${PACK_STORAGE_PREFIX}${cityId}`, pack);
      if (etag) await writeJsonToStorage(storage, `${PACK_STORAGE_PREFIX}etag:${cityId}`, etag);
      if (pack.city.packVersion) {
        await writeJsonToStorage(storage, `${PACK_STORAGE_PREFIX}ver:${cityId}`, pack.city.packVersion);
      }
      await touchPackLruInStorage(storage, cityId);
      onLiveSuccess?.();
      return { pack, source: 'live' };
    }
  } catch {
    // Offline or API unreachable; preserve usable cached copy if present
  }

  if (cached) {
    return { pack: cached, source: 'offline_cache' };
  }

  const bundled = SAMPLE_CITY_PACKS[cityId];
  if (bundled) {
    return { pack: bundled, source: 'offline_cache' };
  }

  return {
    pack: null,
    source: 'unavailable',
    error: `City pack "${cityId}" is unavailable offline. Connect to the API or select a cached city.`,
  };
}
