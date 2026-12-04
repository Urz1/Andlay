# WFEO Challenge 1: Inclusive Mobility — Repository Assessment & Gap Analysis

**Date:** 2026-12-03  
**Phase:** Step 2 — Pre-Implementation Assessment (Read-Only on Application Code, Schemas, and Data)  
**Inputs Reviewed:**
- Full repository (`packages/shared`, `apps/api`, `apps/mobile`, `apps/admin`, `scripts/import-corridor.mjs`, `data/addis-corridor-template.csv`)
- [gtfs-route-pattern-integrity.md](file:///home/sadam/Development/Inclusive%20Mobility/docs/research/gtfs-route-pattern-integrity.md)
- [mvp-network-implementation-spec.md](file:///home/sadam/Development/Inclusive%20Mobility/docs/research/mvp-network-implementation-spec.md)

---

## 1. Current Repository Architecture & Reusable Components

| Layer | Existing Files | Reusable Capabilities |
| :--- | :--- | :--- |
| **Shared Schemas & Validation** | [packages/shared/src/schemas.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/schemas.ts) | Zod runtime validation (`CityPackSchema`, `TransitStopSchema`, `TransitRouteSchema`, `HazardReportSchema`); adaptive interaction profiles (`voice_first`, `visual_haptic`, `step_free`, `simplified`); explicit `'unaudited'` states; per-field `FieldProvenanceSchema` (`source`, `date`, `confidence`, `audited`); `DataSourceSchema` (`live_agency`, `crowd_beacon`, `scheduled_estimate`, `simulated`). |
| **Transit & Intent Engine** | [packages/shared/src/transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts) | `haversineMeters`, `buildEtaEstimate` (never fabricates `live_agency` without a live feed), `formatEtaSourceLabel`, `parseTransitIntent` (multilingual keyword intent extraction). |
| **Affordability & Concessions** | [packages/shared/src/affordability.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/affordability.ts) | `EligibilityTierSchema` (`student`, `person_with_disability`, `caregiver_companion`), `calculateConcessionFare` with monthly subsidy cap enforcement, `PaymentProvider` interface + `SimulatedProvider`, `VoucherSchema`, `VoucherLedgerEntrySchema`. |
| **Localization & Speech** | [packages/shared/src/i18n.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/i18n.ts), [languages.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/languages.ts), [SpeechService.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/services/SpeechService.ts) | 5 reviewed core languages (`en`, `am`, `om`, `ti`, `so`) + experimental language support; `expo-speech` voice-availability detection with haptic + large-text fallback when TTS is absent. |
| **API & Persistence** | [apps/api/src/app.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/app.ts), [store.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/store.ts) | City pack serving (`/v1/cities/:id/pack`), stop audit patching (`PATCH /v1/cities/:id/stops/:stopId`), crowd beacon (`POST /v1/cities/:id/beacon`), ETA, hazard report/resolve, voucher issue/redeem/balance, USSD menu/balance/fare (`POST /v1/ussd`), SDG metrics. |
| **Mobile App** | [apps/mobile/App.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/App.tsx), [TransitApiClient.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/services/TransitApiClient.ts), `src/screens/*` | Offline-first `AsyncStorage` pack caching, offline hazard report queue (`flushQueuedHazards`), demo-data alert banner, accessible 4-tab UI (`Voice`, `Routes`, `Onboard`, `Safety & Profile`). |
| **Admin Dashboard** | [apps/admin/src/App.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/admin/src/App.tsx) | City selector, stop provenance/audited inspector, hazard status workflow (`reported` → `opd_verified` → `resolved`), voucher issuance/ledger & subsidy metrics, USSD test console. |

---

## 2. Architectural Limitations of the Previous Addis-Centric Approach

1. **Hardcoded Addis Import Pipeline:** [scripts/import-corridor.mjs](file:///home/sadam/Development/Inclusive%20Mobility/scripts/import-corridor.mjs) hardcodes `cityId: 'addis-piassa-corridor'`, `currency: 'ETB'`, `languages: ['am', 'en', 'om', 'ti']`, and two `sheger-piassa-*` route definitions. It cannot onboard another city via config.
2. **Addis-Specific Currency Assumptions in Shared Affordability:** [packages/shared/src/affordability.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/affordability.ts) uses `Etb`-suffixed fields (`monthlyCapEtb`, `baseFareEtb`, `balanceEtb`) and hardcoded `CONCESSION_CONFIG` rather than city-configurable currency and fare tables.
3. **Single `stopIds[]` Route Model:** `TransitRouteSchema` stores one flat `stopIds[]` array, which [gtfs-route-pattern-integrity.md](file:///home/sadam/Development/Inclusive%20Mobility/docs/research/gtfs-route-pattern-integrity.md) proved fails on `457 / 457` two-direction Addis GTFS routes (`3,042` opposite-side platform pairs + `411` asymmetric stop sequences).
4. **Placeholder Addis Coordinates:** [packages/shared/src/addisCorridor.json](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/addisCorridor.json) has `lat: null, lon: null` on all `10` stops, preventing any real spatial discovery or distance calculation.
5. **Default City Fallbacks in Apps:** `apps/api/src/app.ts`, `apps/mobile/src/context/AccessibilityContext.tsx`, `TransitApiClient.ts`, and `apps/admin/src/App.tsx` hardcode `'addis-piassa-corridor'` as the fallback/initial city ID instead of selecting the first available non-demo or configured city dynamically.
6. **CityPack Lacks Layer Separation:** `CityPackSchema` bundles `stops`, `routes`, and `hazards` together, with no dedicated layers for pedestrian infrastructure, safety segments/crossings, fare rules, or underserved-area/last-mile coverage.

---

## 3. Gap Analysis Against WFEO Challenge 1 Requirements

| WFEO Dimension / Requirement | Current State in Repo | Missing Capabilities (Gaps) |
| :--- | :--- | :--- |
| **City-Independent Architecture** | Multi-pack `SAMPLE_CITY_PACKS` exists, but importer, currency (`ETB`), and default city IDs are Addis-coupled. | Generic city-pack schema & importer supporting GTFS, CSV, OSM/community overlays, and non-GTFS informal/DRT services; currency-agnostic fare config; second real/documented non-Addis test pack to prove city independence. |
| **A. Accessibility** | 4 adaptive profiles cover wheelchair, blind/low-vision, deaf/hard-of-hearing, and cognitive/older adults; `StopAccessibilitySchema` tracks curb ramp, tactile paving, shelter, lighting, announcements, `opdVerified`, `unaudited`. | `planAccessibleTrip` only matches **single-route** substring names and does **not** check stop-level accessibility on origin/destination/transfer stops, nor walking distances, nor elevators/ramps on pedestrian links, nor multi-leg accessible transfers. |
| **B. Road & Pedestrian Safety** | `HazardReportSchema` + `safetyRating` (`1..5 \| 'unaudited'`) exist; users can report hazards and Admin can mark `opd_verified` / `resolved`. | **Safety is not used in routing.** No pedestrian segment/crossing safety model (dangerous crossings, missing sidewalks, poor lighting, accident hotspots, unsafe transfer pairs) and no safety-aware route penalty/avoidance. |
| **C. Affordability** | Concession tiers, monthly cap, simulated voucher ledger, and USSD fare check exist for `ETB`. | **No journey-level fare comparison or multimodal cost calculation** in trip planning; no ranking/filtering by affordability; no identification of routes with missing/estimated vs verified fares; currency-coupled to `ETB`. |
| **D. Underserved Communities** | `e_bajaj`, `assist_ride`, `wav_ride` exist in `TransitModeSchema`, and `planAccessibleTrip` returns a hardcoded `multimodal_fallback` when no route matches. | No spatial coverage/service-gap analysis; no representation of **peri-urban/rural last-mile links**, walking/cycling connections, community-based transport, or demand-responsive transport (DRT) zones without GTFS feeds. |
| **Generalized Mobility Engine** | Direct single-route name matching (`planAccessibleTrip`) + `haversineMeters`. | Missing: (1) `findNearbyStops`, (2) direction-aware `RoutePattern` matching, (3) multi-transfer graph routing, (4) pedestrian connections, (5) configurable preference weighting (accessibility, safety, affordability, walking, transfers, time) with **documented scoring & plain-language explanation** ("why recommended"). |
| **Mobile, Admin & Backend** | 4 mobile tabs, offline `AsyncStorage` pack cache, Admin audit/voucher/hazard panels, REST API. | Mobile lacks preference selector, multi-leg/transfer journey cards, fare comparison, safety-avoidance alerts, and last-mile/underserved scenario flows. Admin lacks dataset import/data-quality monitoring and underserved-area coverage view. Backend lacks `/v1/plan` generalized routing endpoint. |

---

## 4. Recommended Incremental Execution Plan (Next Steps)

Following **Section 12 (Implementation Discipline)**, work will proceed in small, tested increments without rewriting working components:

1. **Increment 1 — Generalized City-Pack & Network Model (`packages/shared/src/schemas.ts`):** Add `RoutePatternSchema`, `PedestrianLink` / `TransferEdgeSchema`, `SafetySegment` / crossing attributes, currency-agnostic `FareRuleSchema`, and `LastMileServiceSchema` (community/DRT/non-GTFS) while preserving backward compatibility.
2. **Increment 2 — Generalized Preference-Aware Routing Engine (`packages/shared/src/transit.ts`):** Implement `findNearbyStops`, direction-aware `RoutePattern` matching, multi-transfer BFS/Dijkstra over transit + pedestrian/last-mile edges, configurable preference profiles (accessibility, safety, affordability, walking, transfers, time), documented scoring model, and plain-language `recommendationReason` + explicit `'unaudited'` warnings.
3. **Increment 3 — Reusable Importers & Real Addis Central Spine + Contrasting Pilot Pack (`scripts/`):** Build city-agnostic `import-gtfs.mjs` (producing the cleaned `78`-route Addis Central Spine pilot with ODbL attribution and preserved audit overlay) plus a contrasting non-Addis geographical configuration to prove city independence in automated tests.
4. **Increment 4 — Backend API (`apps/api`), Mobile (`apps/mobile`), and Admin (`apps/admin`):** Expose `/v1/plan`, add preference/fare/safety/last-mile UI and voice scenarios in Mobile, add data-quality & underserved coverage views in Admin, and verify all 6 demo scenarios end-to-end.
