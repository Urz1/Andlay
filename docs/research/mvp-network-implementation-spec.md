# MVP Addis Ababa Transit Network — Implementation Specification

**Date:** 2026-12-03  
**Status:** Planning & specification only. No application code, schemas, dependencies, configurations, or production data were modified.  
**Data Baseline:** `AddisMap/AddisMapTransit-gtfs` (`main`, pushed `2026-11-29`) + operator archives (`et-addisababa-bus-ab.zip`, `et-addisababa-bus-sh.zip`, `et-addisababa-minibus.zip`).

---

## Part 1: MVP Geographical Scope Selection

### Candidate Area Evaluation (Measured from GTFS)
| Candidate Scope | Routes | Patterns | Stops | Addis-Valid Coords | Operators | Shared-Stop Hubs (`>=2` routes) | Walk Pairs (`<=200m`) | Acceptable Shape (`<=500m` / `<=100m`) |
| :--- | :---: | :---: | :---: | :---: | :--- | :---: | :---: | :---: |
| **Piassa** (all routes touching) | 90 | 180 | 873 | 99.8% | AB: 37, SH: 15, MB: 38 | 431 | 1,486 | 53/90 (58.9%) / 40 |
| **Mexico** (all routes touching) | 97 | 194 | 806 | **100.0%** | AB: 29, SH: 22, MB: 44, LRT: 2 | 418 | 1,446 | **82/97 (84.5%)** / 76 |
| **Megenagna** (all routes touching) | 101 | 202 | 801 | 98.5% | AB: 42, SH: 20, MB: 38, LRT: 1 | 472 | 1,410 | 63/101 (62.4%) / 58 |
| **Yeka Abado** (all routes touching) | 7 | 14 | 97 | 100.0% | AB: 2, SH: 4, MB: 1 | 56 | 63 | 3/7 (42.9%) / 3 |
| **Jemo** (all routes touching) | 26 | 51 | 211 | 100.0% | AB: 4, SH: 6, MB: 16 | 110 | 210 | 21/26 (80.8%) / 19 |
| **Central Spine (Clean)** *(Piassa–Mexico–Megenagna, Anbessa + Sheger + LRT, `shape <= 500m`)* | **78** | **156** | **810** | **98.5%** *(100% if 12 Aleltu/Shano stops excluded)* | **AB: 46, SH: 30, LRT: 2** | **468** | **980** | **78/78 (100%)** / 65 |

### Recommended MVP Scope: **Central Spine (Clean) — Piassa–Mexico–Megenagna + LRT Network**
- **Definition:** All **Anbessa (`46`), Sheger (`30`), and Light Rail (`2`: E-W & S-N)** routes serving **Piassa, Mexico, or Megenagna** whose maximum stop-to-shape distance is `<= 500 m` (`78` routes, `156` directional patterns, `810` stops; `798` inside strict Addis bounds `8.7–9.3, 38.5–39.1` after excluding `12` regional terminal stops on `AB007` toward Aleltu/Shano).
- **Destination Reach:** Beyond the 3 central hubs, these `78` routes connect riders to **Bole (`6` routes), Jemmo (`4`), Legehar (`3`), Kality (`2`), Ayat (`1`), Tor Hailoch (`1`), and Yeka Abado (`1`)**.
- **Why Optimal for a 5-Minute Hackathon Demo:**
  1. **Zero broken map polylines:** `78 / 78` routes pass `<= 500 m` shape quality (`65 / 78` are `<= 100 m`), avoiding the `28.7%` broken-shape rate in the full dataset.
  2. **Multimodal & Transfer-Rich:** Covers formal buses (Anbessa, Sheger) and both LRT lines with `468` shared-stop transfer hubs, enabling live demonstration of direct routes, 1-transfer journeys, and LRT–bus connections.
  3. **Excludes noisy minibus stubs:** Minibus feeds contain most of the 2–3 stop incomplete trips and unnumbered variants; formal bus + LRT is cleaner while keeping `~527 KB` total JSON size.

---

## Part 2: Minimum Route & Pattern Architecture

### Entities & Cardinalities
- **`TransitStop` (`1..N` per `CityPack`):** `id`, `gtfsStopId?`, `cityId`, `name`, `lat: number | null`, `lon: number | null`, `accessibility: StopAccessibility` (includes `opdVerified` + per-field `provenance`), `dataSource?`, `dataQuality?`.
- **`TransitRoute` (`1..N` per `CityPack`):** `id`, `gtfsRouteId?`, `cityId`, `code`, `name`, `mode`, `operator` (`'Anbessa' | 'Sheger' | 'Addis Light Rail' | 'Minibus' | string`), `colorHex`, `stopIds: string[]` (kept for backward compatibility as primary direction-0 stop list), **`patterns?: RoutePattern[]`** (`1..2` per route today; supports `N` patterns/short-turns in future), `headwayMinutes`, `vehicleAccessibility`, `fareEstimateLocal`, `currency`, `dataSource`, `dataQuality`.
- **`RoutePattern` (`1..N` per `TransitRoute`):**
  - `id: string` (e.g., `${routeId}:dir0`)
  - `directionId: '0' | '1'`
  - `headsign?: string`
  - `stopIds: string[]` (`min(2)`, ordered by `stop_sequence`)
  - `polyline?: [number, number][]` (simplified WGS-84 `[lat, lon]` array; omitted if shape is broken)
  - `shapeQuality: 'ok' | 'marginal' | 'broken' | 'none'`
  - `tripCount?: number` *(supports future multi-trip patterns without storing `stop_times` rows)*
- **`TransferCandidate` (`0..N` per `CityPack` or derived at import):**
  - `fromStopId: string`, `toStopId: string`
  - `type: 'shared_stop' | 'walking_candidate' | 'verified_accessible'`
  - `distanceMeters: number`
  - `accessible: boolean | 'unaudited'`
  - `provenance?: FieldProvenance`
- **`AccessibilityAudit` & `DataQuality`:** Preserved inside `StopAccessibilitySchema` (`provenance: Record<string, FieldProvenance>`) plus route/pack-level `dataSource` and `dataQuality` notes.

### Backward-Compatible Zod Mapping
Adding `patterns?: RoutePattern[]`, `gtfsRouteId?`, `gtfsStopId?`, and `transfers?: TransferCandidate[]` as **optional** fields on `TransitRouteSchema`, `TransitStopSchema`, and `CityPackSchema` in [packages/shared/src/schemas.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/schemas.ts) preserves all existing demo packs (`metro-corridor`, `regional-hub`) while allowing the new Addis network to carry full directional patterns.

---

## Part 3: Transfer Rules

| Connection Type | Definition | Required Evidence | Accessibility & Ranking Behavior |
| :--- | :--- | :--- | :--- |
| **1. Same-Stop Connection** | `>= 2` route patterns share the exact same `stopId`. | Exact `stopId` match across patterns (`0 m` transfer walk). | Ranked **highest** (`0 m` penalty). Still checks boarding/alighting stop `wheelchairBoarding` & `opdVerified`; warns if `'unaudited'`. |
| **2. Potential Walking Transfer** | Distinct `stopId`s within `<= 200 m` Haversine distance. | `0 < haversineMeters <= 200`, serving distinct routes. | Ranked **below** same-stop connections (penalized by walking distance). **Must** set `accessible: 'unaudited'` and warn: *"Unverified walking transfer — street crossing not audited."* |
| **3. Verified Accessible Transfer** | Physical path between two `stopId`s independently audited. | Field audit record (`curbRampOk`, `crosswalkSafe`, `tactilePath`, `audited: true`, `opdVerified: true`). | Ranked **above** unverified walking transfers when an accessibility profile is active; displays `OPD-verified transfer` badge. |

---

## Part 4: Import-Time Data-Quality Rules

### Empirical Justification from GTFS Stop-to-Shape Distribution (`n = 9,389`)
Measured distances from each stop to its trip's nearest shape point show a sharp bimodal cliff between `p85` and `p90`:
- `p50 = 5.1 m`, `p75 = 20.3 m`, `p80 = 29.6 m`, `p85 = 67.2 m`
- **`p90 = 1,882.3 m`**, `p95 = 4,442.2 m`, `p99 = 11,488.7 m`, `max = 39,720.7 m`

### Validation Rules & Statuses
| Check | Threshold / Rule | Status Assigned | Action on Import |
| :--- | :--- | :--- | :--- |
| **Invalid coordinates** | Missing, `NaN`, `(0,0)`, or outside WGS-84 | `reject_stop` | Drop stop; fail if route drops `< 2` stops. |
| **Out-of-scope stops** | Outside Addis bbox (`lat 8.7–9.3, lon 38.5–39.1`) | `out_of_scope` | Exclude intercity (`21105336`) and out-of-bounds regional stops. |
| **Incomplete route pattern** | `< 2` valid stops in `stop_times` | `reject_pattern` | Drop pattern (drops `trip_id = 0`). |
| **Stop-to-shape mismatch** | Route max stop-to-shape `<= 100 m` (`312/464`) | `shapeQuality: 'ok'` | Simplify & include `polyline`. |
| **Marginal shape offset** | Route max `100–500 m` (`19/464`) | `shapeQuality: 'marginal'` | Include `polyline` with `marginal` quality flag. |
| **Broken shape / missing** | Route max `> 500 m` (`133/464`) or no shape | `shapeQuality: 'broken'` | Exclude route from clean MVP (or omit `polyline`); **never** mark `verified`. |
| **Duplicate stops** | Same `stop_id` (error) or `< 1 m` same-name | `dedupe_warn` | Reject duplicate `stop_id`; keep distinct bay IDs if `< 1 m` apart on diff routes. |
| **Missing operator** | Not in AB/SH/MB zips and `route_type != 0` | `operator: 'Unknown'` | Mark `Anbessa (inferred)` only if `AB*` prefix matches, else `Unknown`. |
| **Missing accessibility** | Absent `wheelchair_boarding` / audit row | `'unaudited'` | Set `opdVerified: false`, `confidence: 'unaudited'`. **Passing geometry checks never sets `audited: true`.** |

---

## Part 5: Minimum Routing Functionality

Replace single-array matching in [packages/shared/src/transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts) with a lightweight **in-memory 2-step BFS (0-transfer + 1-transfer)** over `RoutePattern[]`:
1. **Nearby Stop Discovery (`findNearbyStops`):** Filter stops with non-null coords within `radiusMeters` (default `500 m`), sorted by `haversineMeters`.
2. **Direction-Aware Direct Matching:** For each `RoutePattern`, check if an origin stop appears **before** a destination stop (`originIdx < destIdx`) — preventing backwards-direction false matches.
3. **1-Transfer Journeys:** If direct matches are absent or user requests alternatives, join `(Pattern A: origin -> transferStop)` + `(Pattern B: transferStop -> dest)` via precomputed `TransferCandidate`s (`shared_stop` prioritized over `walking_candidate`), returning up to `3` ranked alternatives.
4. **Accessibility & Incomplete-Data Behavior:**
   - **Never silently drop `'unaudited'` stops as inaccessible OR falsely mark them accessible.**
   - Vehicle check (`filterRoutesForProfiles`): retain strict `low_floor_kneeling || rampOrLift` filter when user enables `step_free`, **but** in `planAccessibleTrip`, if no verified step-free route exists, return both the `multimodal_fallback` (`wav_ride`/`assist_ride`) **and** candidate transit routes tagged with explicit **`accessibilityStatus: 'unaudited'`** warnings so riders see honest uncertainty.

---

## Part 6: Implementation Impact Assessment

### Actual Consumers Found
- **`CityPackSchema` / `TransitStopSchema` / `TransitRouteSchema`:** [packages/shared/src/schemas.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/schemas.ts), [samplePack.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/samplePack.ts), [import.test.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/__tests__/import.test.ts).
- **`route.stopIds` direct indexing:**
  - [apps/api/src/app.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/app.ts#L192) (`stopId: route.stopIds[0]`)
  - [apps/mobile/src/screens/RoutesScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/RoutesScreen.tsx#L93) (`route.stopIds[0]`, `#L144`, `#L161`)
  - [apps/mobile/src/screens/VoiceAssistantScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/VoiceAssistantScreen.tsx#L87) (`plan.route.stopIds[0]`, `#L99`)
  - [apps/mobile/src/services/TransitApiClient.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/services/TransitApiClient.ts#L122) (`route.stopIds[0]`)
  - [packages/shared/src/transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts#L235) (`filterRoutesForProfiles`, `planAccessibleTrip`)
- **`planAccessibleTrip` / `filterRoutesForProfiles` / `buildEtaEstimate`:** `apps/api/src/app.ts`, `RoutesScreen.tsx`, `VoiceAssistantScreen.tsx`, `TransitApiClient.ts`, `transit.test.ts`.

### Why Optional Fields Alone Do Not Preserve Correctness
If `route.stopIds` remains populated only with `direction_id = 0` and callers like `planAccessibleTrip` or `RoutesScreen` still read `route.stopIds` instead of `route.patterns`, reverse-direction trips (`direction_id = 1`) will silently fail to match. **Every routing and display consumer must read `route.patterns ?? [{ directionId: '0', stopIds: route.stopIds }]`.**

### Dependency-Aware Sequence
1. **Step 1 (`shared/schemas.ts`):** Add `RoutePatternSchema`, `TransferCandidateSchema`, and optional fields on `TransitRouteSchema` / `CityPackSchema`.
2. **Step 2 (`scripts/import-gtfs.mjs`):** Build GTFS + audit-overlay compiler generating the `78`-route `Central Spine (Clean)` pack.
3. **Step 3 (`shared/transit.ts` + tests):** Add `findNearbyStops`, pattern-aware `filterRoutesForProfiles`, 1-transfer `planAccessibleTrip`, and comprehensive unit tests.
4. **Step 4 (`apps/api` + `apps/mobile` + `apps/admin`):** Update `route.patterns` consumers, display direction selector + transfer legs + `unaudited` warnings, and update API/UI tests.

---

## Part 7: Performance & Offline Constraints

- **Measured Size of `Central Spine (Clean)` (`78` routes, `156` patterns, `810` stops):**
  - With raw shapes (`60,497` points): **`~1,804 KB`**.
  - With **Douglas-Peucker `15 m` (`0.00015°`) simplification** (`6,018` points): **`~527 KB` JSON** (`~120 KB` gzipped).
- **Recommendations:**
  - **Target `CityPack` size:** `<= 750 KB` uncompressed JSON.
  - **Indexes:** Precompute `TransferCandidate[]` at **import time** (`scripts/import-gtfs.mjs`); build the `stopId -> patternIds` lookup `Map` in memory on pack load (`< 2 ms` for `810` stops).
  - **Caching & Execution:** Mobile caches the entire `~527 KB` `CityPack` in `AsyncStorage` (existing `TransitApiClient.ts` pattern) and executes `findNearbyStops` + `planAccessibleTrip` **locally** so offline routing works identically to online. No SQLite, PostGIS, or OTP server is needed.

---

## Part 8: Final Implementation Specification

1. **MVP Geographical Scope:** `Central Spine (Clean)` — `78` routes (`46` Anbessa, `30` Sheger, `2` LRT), `156` patterns, `798–810` stops across Piassa, Mexico, Megenagna, and connecting outer corridors (Bole, Jemmo, Kality, Ayat, Tor Hailoch, Yeka Abado).
2. **Minimum Data Model:** `CityPack` + `TransitStop` (with `StopAccessibility` & `provenance`) + `TransitRoute` (with `patterns: RoutePattern[]` & `operator`) + `TransferCandidate[]`.
3. **Data-Quality Rules:** Exclude intercity/out-of-bounds stops and `> 500 m` stop-to-shape routes; simplify `<= 500 m` shapes (`15 m` DP); preserve `audited: true` fields from CSV overlay; force `'unaudited'` on all unverified GTFS stops and walking transfers.
4. **Routing Behavior:** `findNearbyStops` (`haversineMeters`) + direction-ordered `RoutePattern` matching + 1-transfer BFS (`shared_stop` before `walking_candidate`) + explicit `'unaudited'` accessibility warnings.
5. **Offline Architecture:** Single `~527 KB` JSON `CityPack` bundled + synced via `/v1/cities/:id/pack` into `AsyncStorage`; local TypeScript routing in `@inclusive-mobility/shared`.
6. **Exact Files Requiring Modification:**
   - [packages/shared/src/schemas.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/schemas.ts)
   - [packages/shared/src/transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts)
   - `scripts/import-gtfs.mjs` *(new)* & [packages/shared/src/addisCorridor.json](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/addisCorridor.json) (or `addisCentralPack.json`)
   - [apps/api/src/app.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/app.ts)
   - [apps/mobile/src/screens/RoutesScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/RoutesScreen.tsx), [VoiceAssistantScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/VoiceAssistantScreen.tsx), [TransitApiClient.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/services/TransitApiClient.ts)
   - [apps/admin/src/App.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/admin/src/App.tsx)
7. **Implementation Sequence:** `schemas.ts` → `import-gtfs.mjs` + pack → `transit.ts` + unit tests → `api` → `mobile` + `admin` → end-to-end verification.
8. **Required Tests:**
   - Import tests: reject out-of-bounds / `> 500 m` broken shapes; preserve `audited: true` fields on GTFS re-import.
   - Routing tests: `findNearbyStops` radius sorting; direction-0 vs direction-1 non-reversal matching; 1-transfer shared-stop vs `walking_candidate` ranking; `'unaudited'` warning emission (never marked accessible).
   - API/Offline tests: `/v1/cities/:id/pack` schema validation & payload size `< 750 KB`.
9. **Acceptance Criteria:**
   - Rider can query Piassa → Bole / Jemmo / Ayat / Kality offline and receive valid directional or 1-transfer routes.
   - Every un-audited stop and walking transfer displays an explicit `Unaudited` badge/warning.
   - All ETAs remain labeled `Scheduled estimate` or `Simulated demo data` (never `Live`).
10. **Remaining Risks & Unsupported Claims:**
    - `0` field-verified accessibility attributes in GTFS (requires on-the-ground OPD audit of the demo stops before claiming verified step-free access).
    - Schedules (`06:00:00` starts, `20/50` min headways) are synthetic OSM2GTFS defaults.
    - `ODbL` attribution (`OpenStreetMap contributors / AddisMapTransit.com`) must be displayed in Mobile, Admin, and README.
