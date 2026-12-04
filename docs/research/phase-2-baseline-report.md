# Phase 2 Infrastructure Hardening: Baseline Inspection Report

**Date:** 2026-12-03  
**Scope:** Direct inspection of the current repository state prior to Phase 2 GTFS infrastructure hardening.

---

## 1. Existing Implementation Summary

### 1.1 GTFS Importer ([scripts/import-gtfs.mjs](file:///home/sadam/Development/Inclusive%20Mobility/scripts/import-gtfs.mjs))
- **Transfers:** Currently omits serialized `walking_candidate` edges (`const transfers = []`), delegating walking transfer discovery to `getNetworkIndex()` in `@inclusive-mobility/shared`.
- **Agency Ingestion:** Reads `agency.txt` into a `Map<agency_id, agency_name>` only. Drops `agency_url` and `agency_timezone`, ignores single-agency feeds lacking `agency_id`, and falls back to `defaultOperatorName` when `agency_id` is absent.
- **Fare Ingestion:** Reads `fare_attributes.txt` and `fare_rules.txt` into a single-entry `Map<route_id, fareAttr>`, overwriting multiple fare products per route and ignoring network-wide rules without `route_id`. Falls back to `?? 10` if `config.defaultFare` / `config.defaultFaresByMode` are omitted, rather than marking missing fares as `fareSource: 'unavailable'`.
- **Service Calendar & Frequencies:** Only computes a single feed-level boolean (`calendarStatus = 'active' | 'historical' | 'unknown'`) without distinguishing weekday vs. weekend vs. seasonal `service_id`s, applying `calendar_dates.txt` removals (`exception_type=2`), or preventing pattern deduplication from merging distinct service schedules.
- **Stop Identity Resolution:** Marks `"Unknown"` / empty `stop_name` as `nameStatus: 'unknown'`, but does not read `parent_station` or `location_type`, perform parent-station name/accessibility inheritance, or emit stop-consolidation candidate records.

### 1.2 Shared Schemas & Routing ([schemas.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/schemas.ts), [transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts))
- **`CityConfigSchema`:** Lacks `maxTransferWalkMeters` (hardcoded to `200` in `transit.ts` line 483 despite `data/addis-central-spine.config.json` defining `"maxTransferWalkMeters": 200`).
- **Spatial Grid & Dynamic Transfers:** `getNetworkIndex(pack)` builds a `WeakMap`-cached `0.002°` spatial grid and computes `walking_candidate` edges dynamically with `accessible: 'unaudited'`.
- **Affordability ([affordability.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/affordability.ts)):** Already supports currency-neutral `currency`, `baseFare`, `riderPays`, `subsidy`, `capRemaining`, and override parameters while retaining `Etb` aliases for backward compatibility.

### 1.3 API Store ([store.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/store.ts))
- Loads `SAMPLE_CITY_PACKS` (bundled `addis-central-spine`, `addis-piassa-corridor`, `metro-corridor`, `regional-hub`) plus runtime JSON files in `data/packs/` (`kigali-dry-gtfs.json`, `helsinki-central.json`). Note: `kigali-dry-gtfs` is not bundled in `packages/shared/src/samplePack.ts`.

---

## 2. Baseline Test Results
- **`pnpm test`:** `36 / 36` passing (`32 / 32` in `@inclusive-mobility/shared`, `4 / 4` in `@inclusive-mobility/api`, `0` failed, `0` skipped).

---

## 3. Gaps Addressed in This Hardening Phase
1. Make `maxTransferWalkMeters` part of `CityConfigSchema` (default `200 m`) and consumed dynamically by `getNetworkIndex()`.
2. Full GTFS agency ingestion (`agency_id`, `agency_name`, `agency_url`, `agency_timezone`, single-agency feeds without `agency_id`, multi-agency resolution).
3. Full GTFS fare ingestion (multiple fare products per route, network-wide rules, `fareSource: 'unavailable'` when absent instead of inventing a fare, explicit fare provenance).
4. Service calendar intelligence (weekday/weekend/custom classification, `calendar_dates.txt` additions & removals, expired vs. active vs. partial validity, seasonal windows, service-aware pattern keys).
5. Stop identity resolution (`parent_station` / `location_type` inheritance without inventing names, non-destructive consolidation candidate detection with full decision audit trail).
6. Expanded regression tests across all 11 required GTFS edge cases and 4-scale performance benchmarks (`Addis Central Spine`, `Kigali 2,607s`, `5,000s`, `10,000s`).
