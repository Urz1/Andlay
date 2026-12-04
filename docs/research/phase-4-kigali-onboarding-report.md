# Phase 4: Real Second-City Onboarding & Validation Report (Kigali, Rwanda)

**Date:** 2026-12-03  
**Target City:** Kigali, Rwanda (`city.id = "kigali"`)  
**Source Dataset:** Mobility Database `mdb-1961` (DT4A / GoMetro Kigali Dry-Season GTFS, 26 Feb – 4 May 2019)

---

## 1. Licensing & Attribution Assessment (Production Gate)
- **Authoritative Repository Inspection:** Fetched `https://gitlab.com/digitaltransport/data/africa/kigali/-/raw/main/README.md` and checked for `LICENSE`.
- **Findings:**
  - Data collected by **GoMetro**, funded by **GFDRR / World Bank**, and hosted by **DigitalTransport4Africa (DT4A)**.
  - **No `LICENSE` file** exists in the GitLab repository, and `README.md` does **not** specify ODbL, CC-BY, or commercial redistribution terms.
- **Compliance Action Taken:**
  - **NOT claimed as ODbL-licensed.**
  - **NOT bundled into `packages/shared/src/samplePack.ts` or `data/packs/`.**
  - Generated pack is isolated in `data/fixtures/kigali.json` and loaded by [store.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/store.ts) **only** in non-production / `IM_ENABLE_DEV_FIXTURES=1` environments. Production public redistribution remains **blocked** until explicit license confirmation is obtained.

---

## 2. Kigali Configuration & CityPack Build
- **CityConfig:** [data/kigali.config.json](file:///home/sadam/Development/Inclusive%20Mobility/data/kigali.config.json) (`id: "kigali"`, `country: "Rwanda"`, `countryCode: "RW"`, `currency: "RWF"`, `timezone: "Africa/Kigali"`, `defaultLanguage: "en"`, `languages: ["en", "fr"]` — omitting `rw` until Kinyarwanda translations are added to `i18n.ts`, `maxTransferWalkMeters: 200`).
- **Generated Fixture:** `data/fixtures/kigali.json` (`2,767.5 KB` / `2.70 MiB`, `2,607` stops, `55` routes, `3` agencies: `KBS`, `Royal Express`, `RFTC`, `0` serialized walking transfer edges, `serviceValidity.status = "historical"`, `220–517 RWF` verified fares).

---

## 3. Data-Quality Treatment
- **`1,749 / 2,607` `"Unknown"` stops:** Preserved honestly as `nameStatus: 'unknown'` (`0` `parent_station` records in Kigali `stops.txt`; no invented stop names; nearby pairs recorded non-destructively in `stopConsolidationCandidates`).
- **Historical 2019 Calendar:** `serviceValidity.status = "historical"` (`20190225`–`20210225`), flagged in `route.dataQuality` and surfaced via a prominent alert banner in [apps/admin/src/App.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/admin/src/App.tsx).
- **Missing Accessibility Metadata:** All `2,607` stops and all dynamic walking transfers remain `unaudited`.

---

## 4. Cross-City Regression Matrix (Addis Ababa vs. Kigali)

| Scenario | Addis Ababa (`addis-central-spine`) | Kigali (`kigali`) |
| :--- | :---: | :---: |
| **City discovery (`GET /v1/cities`)** | Pass | Pass (dev fixture) |
| **Pack retrieval (`GET /v1/cities/:id/pack`)** | Pass (`ETag` / `304`) | Pass (lazy-loaded) |
| **Currency handling** | `ETB` | `RWF` |
| **Route & nearby-stop discovery** | Pass (`78` routes, `798` stops) | Pass (`55` routes, `2,607` stops) |
| **Directional routing (forward + reverse)** | Pass (`Piassa ↔ Megenagna`) | Pass (`Rubirizi ↔ Remera bus station`) |
| **Transfer routing (`walking_candidate`)** | Pass | Pass (`3` legs, `44 m` walk) |
| **Offline routing (`planAccessibleTrip`)** | Pass | Pass |
| **Accessibility warnings** | Pass (`unaudited`, never `verified`) | Pass (`unaudited`, never `verified`) |
| **City-specific cache (`packCache.test.mjs`)** | Pass | Pass (independent `AsyncStorage` + LRU) |
| **Data provenance & calendar status** | Pass (`active`, ODbL) | Pass (`historical`, license unverified) |

---

## 5. Performance Comparison (Addis vs. Kigali)

Measured in Node.js against `scripts/import-gtfs.mjs` and `@inclusive-mobility/shared`:

| Metric | Addis Central Spine (`798s / 78r`) | Kigali Dry (`2,607s / 55r`) |
| :--- | :---: | :---: |
| **`CityPack` JSON Size** | `1,088.9 KB` | `2,767.5 KB` (`< 3 MB`) |
| **Import Execution Time** | `625.24 ms` | `444.71 ms` |
| **Pack Load + Zod Validation** | `27.72 ms` | `41.44 ms` |
| **Nearby-Stop Discovery (`600 m`)** | `2.59 ms` (`10` stops) | `2.61 ms` (`10` stops) |
| **Direct Journey Planning** | `11.80 ms` | `3.39 ms` |
| **Transfer Journey Planning** | `8.73 ms` | `4.01 ms` (`3` legs) |
| **Warm Offline Routing** | `10.23 ms` | `2.92 ms` |

---

## 6. Verification & Acceptance Status
- **`pnpm build`:** `4 / 4` packages built.
- **`pnpm typecheck`:** `4 / 4` packages passed.
- **`pnpm test`:** **`47 / 47` tests passed** (`41 / 41` in `@inclusive-mobility/shared`, `5 / 5` in `@inclusive-mobility/api`, `1 / 1` in `@inclusive-mobility/mobile`).
- **Overall Verdict:** **Technical Onboarding Validated (`CONDITIONAL GO` for dev/research; Production Redistribution Blocked Pending License)** — Kigali runs end-to-end across shared routing, API registry, Admin alerts, and Mobile offline caching with zero city-specific core routing code.
