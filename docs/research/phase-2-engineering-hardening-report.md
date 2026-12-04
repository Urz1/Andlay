# Phase 2: Multi-City Engineering Hardening Report

**Date:** 2026-12-03  
**Objective:** Eliminate multi-city bottlenecks discovered during Kigali (`mdb-1961`) validation and harden GTFS ingestion, transfer architecture, fare/agency/calendar handling, and stop identity resolution across scales without compromising Addis Ababa functionality or accessibility honesty.

---

## 1. Files Modified & Created

- [packages/shared/src/schemas.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/schemas.ts):
  - Added `maxTransferWalkMeters` to `CityConfigSchema` (default `200 m`).
  - Added `AgencyInfoSchema`, `ServiceCalendarSchema`, `ServiceValiditySchema`, `FareProductSchema`, and `StopConsolidationCandidateSchema`.
  - Added `parentStationId`, `locationType`, `nameStatus`, and `nameSource` on `TransitStopSchema`.
  - Added `serviceId`, `serviceClass`, and `calendarStatus` on `RoutePatternSchema`.
  - Added `agencyId`, `agencyUrl`, `agencyTimezone`, `fareProducts`, and `fareProvenance` on `TransitRouteSchema`.
- [packages/shared/src/transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts):
  - Added `WeakMap<CityPack, NetworkIndex>` (`getNetworkIndex`) and `0.002°` spatial grid for O(N) nearby-stop discovery and on-demand `walking_candidate` generation.
  - Replaced hardcoded `200` with `pack.city.maxTransferWalkMeters ?? 200` and dynamically scaled grid cell span for larger thresholds; all dynamic walking transfers remain `accessible: 'unaudited'`.
- [scripts/import-gtfs.mjs](file:///home/sadam/Development/Inclusive%20Mobility/scripts/import-gtfs.mjs):
  - **Agency Ingestion:** Parses `agency.txt` (`agency_id`, `agency_name`, `agency_url`, `agency_timezone`, `agency_lang`), supports multi-agency feeds and single-agency feeds without `agency_id`, and never relies exclusively on route prefixes.
  - **Fare Ingestion:** Parses `fare_attributes.txt` + `fare_rules.txt`, supports multiple fare products per route and agency/network-wide rules, preserves `currency_type` and `fareProvenance`, and sets `fareSource: 'unavailable'` (`fareEstimateLocal: 0`) rather than inventing a fare when both GTFS fares and explicit config defaults are absent.
  - **Service Calendar Intelligence:** Parses `calendar.txt`, `calendar_dates.txt`, and `frequencies.txt`; classifies `weekday` / `weekend` / `daily` / `custom`; tracks exceptions (`exception_type=1,2`), seasonal windows, and expired vs. active `serviceValidity`; includes `serviceClass` in pattern deduplication so weekday and weekend patterns are never merged.
  - **Stop Identity Resolution:** Preserves `gtfsStopId`, inherits `parent_station` name and `wheelchair_boarding` only when child metadata is missing (never inventing names), and records non-destructive `stopConsolidationCandidates` (`candidate` vs. `kept_separate`) with distance, `parent_station`, and shared-route evidence.
- [packages/shared/src/affordability.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/affordability.ts): Added currency-neutral fields (`currency`, `baseFare`, `riderPays`, `subsidy`, `capRemaining`) and `discountPctOverride` / `monthlyCapOverride` while preserving `Etb` aliases.
- [packages/shared/src/addisCentralSpine.json](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/addisCentralSpine.json): Regenerated (`798` stops, `78` routes, `0` serialized walking transfer candidates, `1.1 MB`).
- [docs/research/phase-2-baseline-report.md](file:///home/sadam/Development/Inclusive%20Mobility/docs/research/phase-2-baseline-report.md): Baseline inspection report created prior to Phase 2 hardening edits.
- Tests updated: [import.test.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/__tests__/import.test.ts), [transit.test.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/__tests__/transit.test.ts), [affordability.test.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/__tests__/affordability.test.ts), [api.test.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/__tests__/api.test.ts).

---

## 2. Before-and-After `CityPack` Payload Sizes

- **Addis Central Spine (`78` routes, `798` stops):** `1.5 MB` → **`1,088.5 KB` (`1.1 MB`)** (`0` serialized walking transfer edges).
- **Kigali Dry (`mdb-1961`, `55` routes, `2,607` stops):** `14.1 MB` (`38,796` serialized walking edges) → **`2,790.6 KB` (`2.73 MB` / `2.8 MiB`)** (`0` serialized walking edges, strictly `< 3 MB` even with full agency, fare, calendar, and stop-consolidation metadata).

---

## 3. Performance Benchmarks (4-Scale Targets)

Measured in Node.js (`--expose-gc`) against compiled `scripts/import-gtfs.mjs` and `@inclusive-mobility/shared` (`dist/index.js`):

| Network | Stops / Routes | Import Time | `CityPack` JSON | Index Build | `findNearbyStops` (600 m) | `getTransferTargets` (100 stops) | `planAccessibleTrip` | Heap Delta |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Addis Central Spine** | `798` / `78` | `698.16 ms` | `1,088.5 KB` | `1.91 ms` | `0.34 ms` (`10` stops) | `1.17 ms` (`376` targets) | `12.94 ms` | `171,390 KB` |
| **Kigali Dry (`mdb-1961`)** | `2,607` / `55` | `575.33 ms` | `2,790.6 KB` | `1.68 ms` | `0.18 ms` (`10` stops) | `1.79 ms` (`2,211` targets) | `4.53 ms` | `124,924 KB` |
| **Medium Synthetic** | `5,000` / `500` | `51.21 ms` | `4,743.8 KB` | `5.32 ms` | `0.14 ms` (`10` stops) | `0.98 ms` (`596` targets) | `79.35 ms` | `65,945 KB` |
| **Large Synthetic** | `10,000` / `1,000` | `109.95 ms` | `9,504.0 KB` | `4.84 ms` | `0.09 ms` (`10` stops) | `0.77 ms` (`596` targets) | `224.40 ms` | `34,850 KB` |

*(Note: Real-world Addis and Kigali import heap deltas include parsing `9.0 MB` and `4.6 MB` `shapes.txt` files during compilation; runtime index build and nearby/transfer lookups remain sub-6 ms even at `10,000` stops.)*

---

## 4. Verification & Readiness Assessment

- **`pnpm build`:** `4 / 4` packages built (`shared`, `api`, `mobile`, `admin`).
- **`pnpm typecheck`:** `4 / 4` packages passed `tsc --noEmit`.
- **`pnpm test`:** **`40 / 40` tests passed** (`36 / 36` in `@inclusive-mobility/shared`, `4 / 4` in `@inclusive-mobility/api`, `0` failed, `0` skipped).
- **Kigali Findings:** Verified `3` agencies (`KBS`, `Royal Express`, `RFTC`), `220–517 RWF` fare records (`fareSource: 'verified'`), `historical` 2019–2021 calendar status, and `1,749 / 2,607` `"Unknown"` stop names preserved honestly without invented names or proximity auto-merging.
- **Recommendation:** **`CONDITIONAL GO`** — Infrastructure is technically ready for multi-city onboarding (`addis-central-spine` remains the bundled default; `kigali-dry-gtfs` is not bundled in `packages/shared/src/samplePack.ts` and requires independent license confirmation and current schedule data before production launch).
