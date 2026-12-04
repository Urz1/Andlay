# Multi-City Scalability & Expansion Assessment — Inclusive Mobility

**Date:** 2026-12-03  
**Scope:** Planning and investigation only. No application code, schemas, dependencies, configurations, or production datasets were modified during this assessment.  
**Repository Baseline:** `pnpm` + Turborepo monorepo (`packages/shared`, `apps/api`, `apps/mobile`, `apps/admin`, `scripts/`).

---

## 1. Current Architecture Assessment

The platform currently uses a shared TypeScript + Zod package (`@inclusive-mobility/shared`) consumed identically by the Node.js API (`apps/api`), Expo React Native mobile app (`apps/mobile`), and Vite/React admin portal (`apps/admin`):
- **Core Models ([packages/shared/src/schemas.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/schemas.ts)):** `CityPackSchema`, `CityConfigSchema`, `TransitStopSchema`, `TransitRouteSchema` (with directional `RoutePatternSchema`), `TransferEdgeSchema`, `FareRuleSchema`, `LastMileServiceSchema`, `HazardReportSchema`, and `FieldProvenanceSchema`.
- **Routing Engine ([packages/shared/src/transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts)):** Runs both server-side (`POST /v1/cities/:id/plan`, `GET /v1/cities/:id/nearby`) and locally offline on Mobile (`planAccessibleTrip`, `findNearbyStops`, `filterRoutesForProfiles`, `buildEtaEstimate`).
- **Importers:** [scripts/import-gtfs.mjs](file:///home/sadam/Development/Inclusive%20Mobility/scripts/import-gtfs.mjs) is already city-independent (verified against a non-Addis `kigali-pilot` test fixture in [import.test.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/__tests__/import.test.ts)), while [scripts/import-corridor.mjs](file:///home/sadam/Development/Inclusive%20Mobility/scripts/import-corridor.mjs) remains Addis-specific.
- **Persistence:** `apps/api` persists all city packs, hazards, vouchers, and ledger entries in a single JSON file (`state.json` via [apps/api/src/store.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/store.ts)); `apps/mobile` bundles all `SAMPLE_CITY_PACKS` statically in JS and caches fetched packs in `AsyncStorage`.

### Evaluation of Core Entities for City Independence
| Entity | City-Independent? | Assessment |
| :--- | :---: | :--- |
| `CityPack` / `CityConfig` | **Yes** | Parameterizes `id`, `name`, `country`, `languages`, `enabledModes`, `currency`, `bounds`, `attribution`, `supportsLiveGtfsRt`. |
| `TransitStop` | **Yes** | Uses `id`, optional `gtfsStopId`, `cityId`, WGS-84 `lat`/`lon`, `StopAccessibility`, and per-field `provenance`. |
| `TransitRoute` / `RoutePattern` | **Yes** | Supports directional `stopIds`, `polyline`, `shapeQuality`, `operator`, `mode`, and `fareSource`. |
| `TransferCandidate` (`TransferEdge`) | **Yes** | Separates `shared_stop`, `walking_candidate`, `verified_accessible`, and `pedestrian_segment` without geographic hardcoding. |

---

## 2. All Identified Geographical & Addis-Specific Dependencies

Direct inspection of `apps/`, `packages/shared/src/`, and `scripts/` identified the following remaining Addis/Ethiopia/ETB couplings:

1. **Affordability & Voucher Schema Coupled to `ETB` ([packages/shared/src/affordability.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/affordability.ts)):**
   - Field names and config are hardcoded to Ethiopian Birr: `monthlyCapEtb`, `baseFareEtb`, `riderPaysEtb`, `subsidyEtb`, `capRemainingEtb`, `balanceEtb`, `amountEtb`, `riderPaidEtb`, and `CONCESSION_CONFIG` (`400 ETB` / `600 ETB`) referencing Addis Ababa Transport Bureau / Telebirr.
2. **API Voucher & USSD Endpoints Coupled to `ETB` ([apps/api/src/app.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/app.ts)):**
   - `/v1/vouchers/issue`, `/v1/vouchers/redeem`, `/v1/vouchers`, and `/v1/ussd` hardcode `amountEtb`, `baseFareEtb`, `subsidyCostPerTripEtb`, and `"ETB"` strings in USSD responses.
   - `POST /v1/voice/query` falls back to `'addis-central-spine'` when `cityPackStore` is empty.
3. **Admin Voucher UI Coupled to `ETB` ([apps/admin/src/App.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/admin/src/App.tsx)):**
   - Labels (`"Voucher Amount ETB"`, `"Simulate 10 ETB Trip"`, `"${v.balanceEtb} ETB"`) assume `ETB` regardless of `pack.city.currency`.
4. **Static Bundling of All CityPacks in `samplePack.ts` ([packages/shared/src/samplePack.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/samplePack.ts)):**
   - Directly imports `addisCentralSpine.json` (`1.5 MB`) and `addisCorridor.json` into the shared JS bundle, inflating `apps/admin` (`1.88 MB` Vite bundle) and `apps/mobile` startup memory as more cities are added.
5. **Ethiopian Stop Normalization & Placeholders:**
   - [packages/shared/src/transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts#L189-L195) (`normalizeStopToken` and `normalizeSpelling`) contains Addis-specific Ethiopic/Latin mappings (`ፒያሳ`→`piassa`, `jemmo`→`jemo`, `megenegna`→`megenagna`) — harmless elsewhere, but should move into per-city `CityConfig.stopAliases` rather than core routing code.
   - [packages/shared/src/i18n.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/i18n.ts) `quickPrompts[1]` references `"Piassa to Jemo"`.
   - [apps/mobile/src/screens/RoutesScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/RoutesScreen.tsx) has one remaining `cityPack.city.id === 'addis-central-spine'` preset branch and `'e.g. Piassa, Mexico'` placeholders in `SafetyAndProfileScreen.tsx` / `OnboardTrackerScreen.tsx`.
   - [scripts/import-corridor.mjs](file:///home/sadam/Development/Inclusive%20Mobility/scripts/import-corridor.mjs) hardcodes `addis-piassa-corridor` and `sheger-piassa-*` routes.

---

## 3. Multi-City Target Architecture & City Registry

```
┌──────────────────────────────────────────────────────────────────────┐
│                       City Registry (cities.json)                    │
│  cityId, name, country, currency, bounds, packUrl, packVersion,      │
│  stopAliases, concessionRules, enabledLanguages, attribution         │
└───────────────┬──────────────────────────────────┬───────────────────┘
                │                                  │
    ┌───────────▼───────────┐          ┌───────────▼───────────┐
    │  Data Ingestion CLI   │          │   Backend API (Node)  │
    │  - GTFS Adapter       │          │  - GET /v1/cities     │
    │  - OSM Overpass/PBF   │          │  - GET /v1/cities/:id │
    │  - CSV Audit Overlay  ├─────────►│  - POST /plan /nearby │
    │  - Non-GTFS DRT/Co-op │          │  - SQLite/JSON Store  │
    └───────────────────────┘          └───────────┬───────────┘
                                                   │ Sync (ETag / version)
                                       ┌───────────▼───────────┐
                                       │  Mobile (Expo) Cache  │
                                       │  AsyncStorage per-city│
                                       │  Local Offline Router │
                                       └───────────────────────┘
```

- **City Registry (`CityRegistryEntry`):** Decouples city discovery from bundled JSON. Each city registers metadata, `packVersion` (SHA/timestamp), `packSizeBytes`, `concessionRules`, `stopAliases`, and `quickPrompts`.
- **On-Demand Pack Loading:** Mobile and Admin fetch `/v1/cities` (lightweight registry, `< 5 KB`) and download only the active city's `CityPack` (`<= 1.5 MB`) into `AsyncStorage` (retaining only 1–2 bundled fallback packs in `shared` for zero-network first boot).

---

## 4. Required Schema Changes (`packages/shared`)

1. **Generalize Currency in `affordability.ts` & `schemas.ts`:**
   - Replace/alias `Etb`-suffixed fields (`balanceEtb`, `amountEtb`, `baseFareEtb`, `monthlyCapEtb`) with currency-neutral fields (`balance`, `amount`, `baseFare`, `monthlyCap`, `currency: string`), keeping optional `Etb` aliases during transition for backward compatibility.
   - Move `CONCESSION_CONFIG` into optional `CityConfig.concessionRules?: Record<EligibilityTier, TierConcessionRule>` with currency inherited from `city.currency`.
2. **Add City-Level Localization & Aliases on `CityConfigSchema`:**
   - `stopAliases?: Record<string, string>` (moves `jemmo->jemo` and Ethiopic mappings out of `transit.ts` into city data).
   - `demoPresets?: { label: string; origin: string; destination: string }[]` (removes `cityId === 'addis-central-spine'` check in `RoutesScreen.tsx`).
   - `packVersion?: string` (enables cache invalidation in `AsyncStorage`).

---

## 5. Required API Changes (`apps/api`)

1. **Registry & Versioned Pack Sync:**
   - `GET /v1/cities`: Return lightweight `CityRegistryEntry[]` (including `packVersion`, `stopCount`, `routeCount`, `demo`) without shipping full pack payloads.
   - `GET /v1/cities/:id/pack`: Support `If-None-Match` / `packVersion` so mobile skips re-downloading unchanged packs.
   - `POST /v1/cities/:id/import` *(Admin-protected)*: Accept validated `CityPack` JSON or CSV audit batch to onboard/refresh a city without restarting the server.
2. **Currency-Neutral Affordability & USSD:**
   - Update `/v1/vouchers/*` and `/v1/ussd` to read `pack.city.currency` and `pack.city.concessionRules` instead of hardcoding `ETB`.
3. **Remove Addis Fallback Coupling:**
   - Replace `'addis-central-spine'` fallback in `/v1/voice/query` and `/v1/ussd` with `Object.keys(cityPackStore)[0]` and return `404` if no city packs are loaded.

---

## 6. Required Database & Storage Changes

- **API Storage (`apps/api/src/store.ts`):**
  - **Current bottleneck:** `saveApiState` writes the entire `cityPacks` dictionary (currently `1.5 MB+` for Addis alone) synchronously via `fs.writeFileSync` on every hazard report, stop audit, or voucher redemption. Adding 3–5 cities will bloat `state.json` to `10+ MB` and block the Node event loop on every write.
  - **Target design:** Keep immutable/versioned `CityPack` JSON files in `data/packs/<cityId>.json` (loaded in memory or SQLite), and store **only mutable operational state** (`hazards`, `stopAuditOverrides`, `vouchers`, `voucherLedger`, `extraAccessibleTrips`) in SQLite (`better-sqlite3`) or separated `data/mutable-state.json`.
- **Mobile Offline Storage (`AsyncStorage`):**
  - Store packs keyed by `im_city_pack_v2:${cityId}` alongside `im_city_pack_ver:${cityId}`.
  - Enforce an LRU cap (e.g., max 2–3 cached full `CityPack`s on device, ~`5 MB` total) to stay well within Android `AsyncStorage` SQLite cursor limits (`6 MB` default window per row/query).

---

## 7. GTFS & OSM Adapter Strategy

- **Multi-Publisher GTFS Support (`scripts/import-gtfs.mjs`):**
  - Parameterize **agency/operator mapping** via config (`operatorMappingStrategy: 'agency_txt' | 'route_files' | 'route_short_name_regex' | 'default'`) because standard agency feeds use `agency.txt`, whereas AddisMap uses separate operator zips.
  - Support **`calendar.txt` / `calendar_dates.txt`** service filtering (selecting a canonical weekday service ID) and **multi-trip headway estimation** from `stop_times.txt` departure intervals when `frequencies.txt` is absent.
- **OSM Pedestrian & Infrastructure Adapter (Optional Build-Time Enrichment):**
  - Extract `highway=footway/crossing`, `tactile_paving=*`, `kerb=lowered`, `lit=yes/no` near stop coordinates via Overpass/PBF to populate *candidate* `TransferEdge` pedestrian flags—**always marked `audited: false` (`source: 'OSM'`)** until OPD-verified.
- **Non-GTFS / Informal Services:**
  - Support a city `last-mile.csv` / JSON input for `community_shuttle`, `drt_zone`, and `e_bajaj` services where no GTFS feed exists.

---

## 8. Routing Scalability Assessment (`packages/shared/src/transit.ts`)

Current `planAccessibleTrip` builds `patternsByStop` on every call and runs a 0/1-transfer nested loop with an early break at `candidates.length >= 60`.
- **At `78` routes / `798` stops (Addis Central Spine):** Executes in `< 10 ms`.
- **At `500+` routes / `2,500+` stops (full Addis or Nairobi/Kampala):**
  1. Rebuilding `patternsByStop` and `transfersFrom` per query wastes CPU; pre-indexing once per `CityPack` load (`WeakMap<CityPack, NetworkIndex>`) eliminates O(V+E) setup per query.
  2. The arbitrary `candidates.length >= 60` cutoff can miss the cheapest or safest 1-transfer path in dense hubs (e.g., Mexico/Megenagna with 30+ routes) before all pairs are evaluated.
  3. **2-transfer journeys** (needed in sprawling cities) cannot be handled cleanly by nested loops; upgrading to a lightweight **2-round RAPTOR-style pattern scan** (or bounded Dijkstra over `RoutePattern` + `TransferEdge`s) handles `500–1,000` routes in `< 20 ms` in TypeScript without external routing servers.

---

## 9. Accessibility Data Integration Strategy

- **Strict Three-Tier Provenance Rule:**
  1. **GTFS `wheelchair_boarding` (`1`/`2`):** Imported as `confidence: 'medium'`, `audited: false`, `source: 'GTFS feed'` (never promoted to `opdVerified: true` automatically).
  2. **OSM tags (`wheelchair`, `tactile_paving`, `kerb`):** Imported as `confidence: 'low'`, `audited: false`, `source: 'OSM'`.
  3. **OPD Field Audits (`auditCsvPath` / Admin `PATCH`):** Authoritative (`audited: true`, `opdVerified: true`, `confidence: 'high'`).
- **Non-Destructive Merge:** Refreshing GTFS or OSM **never overwrites** any stop or transfer attribute where `audited === true`. Orphaned audited `stop_id`s trigger an import error/warning for manual remapping.

---

## 10. Second-City Candidate Evaluation

Using verified Mobility Database & DigitalTransport4Africa (DT4A) catalog records:

| Candidate City | Verified Feed / Source | License | Completeness & Suitability |
| :--- | :--- | :--- | :--- |
| **Kigali, Rwanda** *(Recommended)* | Mobility Database `mdb-1961` / `mdb-1962` (DT4A) | Open / ODbL-aligned | **Best 2nd pilot:** Compact urban bus network (~100s of stops), clear hub structure, English/French/Kinyarwanda context, contrasting fare currency (`RWF`), clean proof of non-Addis onboarding. |
| **Nairobi, Kenya** | Mobility Database `mdb-1815` (Digital Matatus / DT4A) | ODbL / Open | Strong paratransit (matatu) coverage, but large informal route count requires heavier shape/stop cleanup. |
| **Kampala, Uganda** | Mobility Database `mdb-1813` (DT4A) | ODbL / Open | Extensive minibus/taxi GTFS, similar informal-transit validation needs as Addis; good Phase 3 candidate. |

*(Note: No second-city GTFS files have been downloaded or tested yet beyond our synthetic `kigali-pilot` unit-test fixture; actual feed download and validation is required before onboarding.)*

---

## 11. Evaluation Against WFEO Challenge 1 Criteria

1. **Accessibility:** Strong schema & UI support; needs real OPD field audits on pilot stops.
2. **Road Safety:** Integrated into routing & Mobile UI; relies on community/OPD hazard reports + audited transfer crossings (no external crash dataset integrated yet).
3. **Affordability:** Mode-level fare comparison & simulated concessions work; needs currency generalization (`ETB` → `city.currency`) for multi-city support.
4. **Underserved Areas:** Connectivity-gap detection (`nearestStopDistanceMeters`, `connectivityGapNote`) and `LastMileService` implemented; needs real peri-urban operator data.
5. **City Independence:** Core routing & GTFS importer are city-independent; remaining `ETB` field names and static `samplePack.ts` bundling must be decoupled.
6. **Scalability & Offline:** `1.5 MB` single-pack JSON works offline today; multi-city scale requires registry-based lazy loading and separating mutable state from `CityPack` storage.

---

## 12. Prioritized Roadmap, Risks & Acceptance Criteria

### Minimum Changes to Onboard a 2nd City (Without Rewriting Routing or Screens)
1. **P0 — Decouple `ETB` in `affordability.ts`, `api`, and `admin`** (use `city.currency` + `city.concessionRules`).
2. **P0 — Separate mutable state from `CityPack` files in `apps/api/src/store.ts`** (stop rewriting all city packs on every hazard/voucher write).
3. **P1 — Lazy-load `CityPack`s via City Registry (`GET /v1/cities` + `AsyncStorage` per-city cache)** instead of bundling all packs in `samplePack.ts`.
4. **P1 — Move `stopAliases` & `demoPresets` into `CityConfigSchema`** (eliminate `addis-central-spine` special cases in `transit.ts` and `RoutesScreen.tsx`).
5. **P2 — Cache `NetworkIndex` (`WeakMap`) and replace `candidates >= 60` cap with 2-round pattern scan** in `transit.ts`.
6. **P2 — Download & validate Kigali GTFS (`mdb-1961`/`1962`) via `scripts/import-gtfs.mjs`**.

### Technical Risks & Mitigations
- **AsyncStorage 6 MB cursor limit on Android:** Mitigate via `15 m` Douglas-Peucker shape simplification (`<= 1.5 MB` per pack) and LRU eviction of cached packs.
- **Data staleness across OSM/GTFS refreshes:** Mitigate via `packVersion` + `sourceProvenance.date` display and non-destructive audit overlay merges.
- **False safety/accessibility claims:** Mitigate by strictly enforcing `'unaudited'` defaults on all GTFS/OSM imports.

### Automated Acceptance Criteria
- Onboarding a 2nd real city (`kigali`) requires **0 changes** to `transit.ts`, `RoutesScreen.tsx`, `VoiceAssistantScreen.tsx`, or `admin/App.tsx`.
- `affordability.test.ts` and `api.test.ts` pass using a non-`ETB` currency (e.g., `RWF` or `KES`).
- `loadApiState` + `saveApiState` do not rewrite static `CityPack` JSON when hazards or vouchers are mutated.
- `planAccessibleTrip` executes in `< 25 ms` on a `500`-route / `2,500`-stop network with `WeakMap` indexing.
