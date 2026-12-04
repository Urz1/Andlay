import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchCityPackOfflineFirstWithStorage,
  PACK_STORAGE_PREFIX,
} from '../../.test-dist/packCache.js';

function makeMemoryStorage() {
  const store = new Map();
  return {
    store,
    async getItem(key) {
      return store.get(key) ?? null;
    },
    async setItem(key, value) {
      store.set(key, value);
    },
    async removeItem(key) {
      store.delete(key);
    },
  };
}

function makePack(cityId, currency, version) {
  return {
    city: {
      id: cityId,
      name: `City ${cityId}`,
      country: 'Test',
      languages: ['en'],
      enabledModes: ['bus'],
      currency,
      supportsLiveGtfsRt: false,
      packVersion: version,
    },
    stops: [],
    routes: [],
    hazards: [],
    generatedAtIso: '2026-12-03T00:00:00Z',
  };
}

test('fetchCityPackOfflineFirstWithStorage caches packs independently, handles 304, preserves offline cache on error, and evicts LRU > 3', async () => {
  const storage = makeMemoryStorage();

  const mkFetch = (packs) => async (url, init) => {
    const match = String(url).match(/\/v1\/cities\/([^/]+)\/pack$/);
    const cityId = match?.[1] ?? '';
    const entry = packs[cityId];
    if (!entry) {
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }
    const reqHeaders = init?.headers ?? {};
    if (reqHeaders['If-None-Match'] === entry.etag) {
      return new Response(null, { status: 304, headers: { ETag: entry.etag } });
    }
    return new Response(JSON.stringify(entry.pack), {
      status: 200,
      headers: { ETag: entry.etag, 'Content-Type': 'application/json' },
    });
  };

  const liveFetch = mkFetch({
    'city-1': { pack: makePack('city-1', 'RWF', 'v1'), etag: '"e1"' },
    'city-2': { pack: makePack('city-2', 'KES', 'v1'), etag: '"e2"' },
    'city-3': { pack: makePack('city-3', 'ETB', 'v1'), etag: '"e3"' },
    'city-4': { pack: makePack('city-4', 'EUR', 'v1'), etag: '"e4"' },
  });

  // 1. Live fetch & independent per-city caching
  const r1 = await fetchCityPackOfflineFirstWithStorage({
    cityId: 'city-1',
    apiBaseUrl: 'http://localhost:4000',
    storage,
    fetchFn: liveFetch,
  });
  assert.equal(r1.source, 'live');
  assert.equal(r1.pack?.city.currency, 'RWF');

  // 2. Conditional 304 returns cached pack as live
  const r1Cached = await fetchCityPackOfflineFirstWithStorage({
    cityId: 'city-1',
    apiBaseUrl: 'http://localhost:4000',
    storage,
    fetchFn: liveFetch,
  });
  assert.equal(r1Cached.source, 'live');
  assert.equal(r1Cached.pack?.city.id, 'city-1');

  // 3. Offline failure preserves usable cached copy
  const offlineFetch = async () => {
    throw new Error('Network down');
  };
  const r1Offline = await fetchCityPackOfflineFirstWithStorage({
    cityId: 'city-1',
    apiBaseUrl: 'http://localhost:4000',
    storage,
    fetchFn: offlineFetch,
  });
  assert.equal(r1Offline.source, 'offline_cache');
  assert.equal(r1Offline.pack?.city.id, 'city-1');

  // 4. Uncached unknown city NEVER silently falls back to Addis Ababa
  const unknownOffline = await fetchCityPackOfflineFirstWithStorage({
    cityId: 'city-unknown-99',
    apiBaseUrl: 'http://localhost:4000',
    storage,
    fetchFn: offlineFetch,
  });
  assert.equal(unknownOffline.source, 'unavailable');
  assert.equal(unknownOffline.pack, null);
  assert.ok(unknownOffline.error?.includes('city-unknown-99'));

  // 5. LRU eviction keeps at most 3 cached packs (city-1 evicted after city-2, city-3, city-4)
  for (const id of ['city-2', 'city-3', 'city-4']) {
    await fetchCityPackOfflineFirstWithStorage({
      cityId: id,
      apiBaseUrl: 'http://localhost:4000',
      storage,
      fetchFn: liveFetch,
    });
  }
  assert.equal(storage.store.has(`${PACK_STORAGE_PREFIX}city-1`), false);
  assert.equal(storage.store.has(`${PACK_STORAGE_PREFIX}city-2`), true);
  assert.equal(storage.store.has(`${PACK_STORAGE_PREFIX}city-3`), true);
  assert.equal(storage.store.has(`${PACK_STORAGE_PREFIX}city-4`), true);

  // 6. Updating city-2 pack version does not invalidate city-3 cached pack
  const updatedFetch = mkFetch({
    'city-2': { pack: makePack('city-2', 'KES', 'v2'), etag: '"e2-v2"' },
    'city-3': { pack: makePack('city-3', 'ETB', 'v1'), etag: '"e3"' },
  });
  const c2v2 = await fetchCityPackOfflineFirstWithStorage({
    cityId: 'city-2',
    apiBaseUrl: 'http://localhost:4000',
    storage,
    fetchFn: updatedFetch,
  });
  assert.equal(c2v2.pack?.city.packVersion, 'v2');
  const c3Offline = await fetchCityPackOfflineFirstWithStorage({
    cityId: 'city-3',
    apiBaseUrl: 'http://localhost:4000',
    storage,
    fetchFn: offlineFetch,
  });
  assert.equal(c3Offline.source, 'offline_cache');
  assert.equal(c3Offline.pack?.city.packVersion, 'v1');
});
