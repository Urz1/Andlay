# Second-City Validation Report — Kigali, Rwanda (`mdb-1961` / `mdb-1962`)

**Date:** 2026-12-03  
**Scope:** Read-only validation against the existing repository (`scripts/import-gtfs.mjs`, `packages/shared/src/schemas.ts`, `packages/shared/src/transit.ts`). All downloads and generated test packs were isolated in `/tmp/kigali_inspect/`. No application code, schemas, dependencies, or production datasets were modified.

---

## 1. Verified Source Information & License Evidence

| Attribute | `mdb-1961` (Dry Season) | `mdb-1962` (Wet Season) |
| :--- | :--- | :--- |
| **Source URL** | `https://gitlab.com/digitaltransport/data/africa/kigali/-/raw/main/GTFS%20Datasets/Kigali_GTFS.zip` | `https://gitlab.com/digitaltransport/data/africa/kigali/-/raw/main/GTFS%20Datasets/Kigali_WetGTFS.zip` |
| **Publisher / Project** | DigitalTransport4Africa (DT4A) — *Urban Transport Mapping for Resilience in Kigali* (collected by **GoMetro**, funded by **GFDRR** & **The World Bank**) | Same |
| **Operators (`agency.txt`)** | `1` KBS (`14` routes), `2` Royal Express (`13` routes), `3` RFTC (`28` routes) | `1` KBS - Zone I (`14`), `2` Royal Express - Zone 2 (`10`), `3` RFTC - Zone III and IV (`26`) |
| **Collection Period & Currency** | **Historical:** Collected 26 Feb – 4 May 2019; `calendar.txt` valid `20190225`–`20210225` (expired). | **Historical:** Collected 2 Dec – 10 Dec 2020; `calendar.txt` valid `20201120`–`20211211` (expired). |
| **License Evidence** | **No explicit `LICENSE` file or `feed_info.txt` found** in the GitLab root or inside either ZIP archive. While Mobility Database catalog metadata is CC0, individual feed licensing is governed by DT4A/GoMetro/World Bank. **Do NOT label as ODbL without written confirmation.** | Same |

---

## 2. Download & GTFS Structural Validation Results

Both archives downloaded cleanly (`Kigali_GTFS.zip`: `740 KB`; `Kigali_WetGTFS.zip`: `368 KB`). Because `mdb-1961` (`Kigali_GTFS.zip`) has broader network coverage (`55` routes vs `50`, `2,607` stops vs `1,112`) and includes both weekday (`service_id = 0`) and weekend (`service_id = 1`) patterns, it was selected for full inspection and importer testing.

### Structural Validation (`Kigali_GTFS.zip` / `mdb-1961`)
- **Duplicate primary keys:** `0` duplicate `stop_id`s, `0` duplicate `route_id`s, `0` duplicate `trip_id`s.
- **Foreign key integrity:** `0` orphan `stop_times -> trip_id`, `0` orphan `stop_times -> stop_id`.
- **Coordinate validity:** `2,607 / 2,607` (`100%`) valid WGS-84 coordinates, all within Kigali bounds (`lat -2.1..-1.8, lon 29.9..30.3`).
- **Trips with `< 2` stops:** `0 / 220`.
- **Missing `direction_id`:** `0 / 220` (`55 / 55` routes have both directions).
- **Empty/missing `agency.txt` fields:** `agency_url` and `agency_timezone` are blank in `mdb-1961` (populated in `mdb-1962` as `Africa/Kigali`).

---

## 3. GTFS Quality Measurements

| Metric | Kigali Dry (`mdb-1961`) | Addis Central Spine (`addis-central-spine`) |
| :--- | :---: | :---: |
| **Routes** | **55** (all `route_type = 3` bus) | **78** (46 Anbessa, 30 Sheger, 2 LRT) |
| **Stops** | **2,607** | **798** (filtered from 2,312) |
| **Trips / Unique Patterns** | **220** trips / **220** patterns (4 per route: 2 dirs × 2 service IDs) | **156** directional patterns |
| **Stop-Time Records** | **2,608** | *(filtered subset)* |
| **Shapes** | **220** shapes (`135,640` pts); `55/55` routes covered | `156` simplified polylines |
| **Stop-to-Shape Proximity** | `p50 = 0.0 m`, `p85 = 7.3 m`, `p95 = 16.8 m`, **`max = 115.8 m`** (`55/55 <= 500 m`) | `p50 = 5.1 m`, `p85 = 67.2 m`, `max <= 500 m` (after filtering 133 broken routes) |
| **Stops Named `"Unknown"` / Empty** | **`1,749 / 2,607` (`67.1%`)** | `0` empty (occasional `(Unknown)` suffix) |
| **Shared `stop_id`s Across Routes** | **~0** (each trip mostly uses distinct `stop_id`s: `2,607` stops for `2,608` stop-times) | `468` shared-stop hubs |
| **Accessibility Metadata** | **`0 / 2,607` (`wheelchair_boarding` absent)** | **`0 / 798` (`wheelchair_boarding` absent)** |
| **Fare Data in GTFS** | `49` `fare_attributes.txt` rows (`220–517 RWF`) | None in GTFS |
| **Service Calendar Status** | Expired (`20190225`–`20210225`) | Synthetic (`20191201`–`20991231`) |

---

## 4. Importer Compatibility Results (`scripts/import-gtfs.mjs`)

Running `node scripts/import-gtfs.mjs /tmp/kigali_inspect/kigali.config.json` **succeeded with zero code changes** and passed **`CityPackSchema.parse()`**:
- **Imported:** `2,607` stops, `55` routes, `38,796` `walking_candidate` transfer edges, `currency: 'RWF'`.
- **Observations & Bottlenecks:**
  1. **Pack Size Bloat (`13.8 MB` / `14,124 KB`):** Because Kigali uses per-trip `stop_id`s (`2,607` stops packed along shared corridors), generating bidirectional `<= 200 m` `TransferEdge` objects produced **`38,796` edges (`11.5 MB` = `81.2%` of the JSON file)**, exceeding Android `AsyncStorage`'s `6 MB` cursor limit. Without precomputed `transfers`, the pack is **`2,650 KB` (`~2.59 MB`)**.
  2. **`agency.txt` & `fare_attributes.txt` Not Yet Read by Importer:** `import-gtfs.mjs` used `defaultOperatorName` and `defaultFaresByMode` (`220 RWF`) rather than reading `KBS`/`RFTC`/`Royal Express` from `agency.txt` and route-specific fares (`220–517 RWF`) from `fare_attributes.txt` + `fare_rules.txt`.

---

## 5. Routing Engine Test Results (`packages/shared/dist/index.js`)

All 7 routing checks executed cleanly against `/tmp/kigali_inspect/kigaliPack.json` without modifying `transit.ts`:
1. **Nearby Stop Discovery (`findNearbyStops` at `-1.9441, 30.0619`, `1000 m`):** Returned `5` stops (`36 m`–`48 m`), though `4 / 5` were named `"Unknown"` due to source data.
2. **Direct Journey (`Route 101`, `balanced`):** Returned `transit_route` (`220 RWF`, `accessibilityStatus: 'unaudited'`).
3. **Directional Pattern (`directionId = '1'` on `Route 101`):** Returned `transit_route` (`13` stops) accurately.
4. **Transfer Journey (`Rubirizi` → `Remera bus station`):** Returned a **3-leg** 1-transfer journey (`transit` → `44 m` `transfer_walk` → `transit`, `accessibilityStatus: 'unaudited'`).
5. **Accessibility Filtering (`profiles: ['step_free']`, `preference: 'accessibility'`):** Returned `multimodal_fallback` (`accessibilityStatus: 'inaccessible'`, `"No verified step-free transit route matches this corridor"`). **Confirmed: unaudited Kigali stops are never presented as verified step-free.**
6. **Unavailable / Underserved Coordinates (`-1.81, 30.28`):** Returned `multimodal_fallback` with `nearestStopDistanceMeters: 18176` and `connectivityGapNote: "Underserved area: nearest mapped transit stop (musave) is 18176m away (beyond 400m walking threshold)."`.

---

## 6. Problems Preventing Immediate Production Onboarding

1. **Precomputed `TransferEdge` Size Explosion (`14.1 MB`):** Exceeds mobile `AsyncStorage` limits (`6 MB`) when a feed has dense unmerged per-trip `stop_id`s.
2. **`67.1%` `"Unknown"` Stop Names (`1,749 / 2,607`):** Degrades text search, voice prompts, and screen-reader usability unless named/geocoded or grouped by corridor.
3. **Historical Service Data (2019 / 2020):** Cannot be represented as current 2026 schedules; must carry explicit `scheduled_estimate` / historical provenance.
4. **Unconfirmed Feed License:** No explicit `LICENSE` file in `digitaltransport/data/africa/kigali`; requires licensing confirmation before bundling in production.
5. **Currency (`ETB`) Coupling in Affordability & Admin:** As documented in [multi-city-scalability-assessment.md](./multi-city-scalability-assessment.md), `affordability.ts` and `apps/admin` still label voucher amounts in `ETB`.

---

## 7. Minimum Changes Required to Onboard Kigali

1. **Compute walking transfers on-the-fly in `transit.ts` (or store compact `[fromIdx, toIdx, dist]` tuples)** instead of serializing `38,796` verbose `TransferEdge` objects — shrinks Kigali pack from `14.1 MB` to **`~2.6 MB`** (`~1.5 MB` with `maxTransferWalkMeters: 100` or deduplicated stops).
2. **Read `agency.txt` and `fare_attributes.txt` / `fare_rules.txt` in `scripts/import-gtfs.mjs`** so `KBS`, `RFTC`, `Royal Express`, and `220–517 RWF` fares import automatically for any standard GTFS feed.
3. **Decouple `ETB` in `affordability.ts`, `api`, and `admin`** to use `city.currency` (`RWF`).
4. **Confirm DT4A / GoMetro usage & attribution terms** for `mdb-1961`.

---

## 8. Recommendation: **CONDITIONAL GO**

- **Verdict:** **CONDITIONAL GO** as a secondary engineering validation city (and **YES** as proof that `import-gtfs.mjs`, `CityPackSchema`, and `transit.ts` are genuinely city-independent).
- **Conditions before production bundling:** (1) omit or compact `transfers` so pack size stays `< 3 MB`, (2) decouple `ETB` in `affordability.ts`/Admin, (3) confirm feed license terms, and (4) disclose that `mdb-1961` reflects 2019 historical collection with `67.1%` unnamed stops and `0` accessibility audits.
