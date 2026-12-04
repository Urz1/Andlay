# Phase 3: Multi-City Pilot Validation Report

**Date:** 2026-12-03  
**Cities Validated (2 Continents, 3 Countries, 3 Currencies):**
1. **Addis Ababa, Ethiopia** (`addis-central-spine`, `ETB`) — Africa
2. **Kigali, Rwanda** (`kigali-dry-gtfs`, `RWF`) — Africa
3. **Helsinki, Finland** (`helsinki-central`, `EUR`) — Europe

---

## 1. Third-City Selection Rationale, Sources & Licenses

Full 5-city comparison is documented in [phase-3-third-city-selection.md](./phase-3-third-city-selection.md). **Helsinki (HSL)** was selected because it provides an explicit **CC BY 4.0** open license, daily-updated multimodal schedules (Metro, Tram, Commuter Rail, Bus), `EUR` currency, and densely populated GTFS `wheelchair_boarding` (`1`/`2`/`0`).

| City | Source & Publisher | License & Attribution | Dataset Freshness |
| :--- | :--- | :--- | :--- |
| **Addis Ababa** (`addis-central-spine`) | `AddisMap/AddisMapTransit-gtfs` (OSM-derived via `OSM2GTFS`) | **ODbL** — `ODbL OpenStreetMap contributors / AddisMapTransit.com` | Repo pushed `2026-11-29`; synthetic `2019–2099` calendar |
| **Kigali** (`kigali-dry-gtfs`) | DT4A GitLab (`mdb-1961`, collected by GoMetro / GFDRR / World Bank) | **No explicit `LICENSE` file** in repo/zip (requires DT4A/GoMetro confirmation before public redistribution) | **Historical** (`20190225`–`20210225`, collected Feb–May 2019) |
| **Helsinki** (`helsinki-central`) | `infopalvelut.storage.hsldev.com/gtfs/hsl.zip` (Helsingin seudun liikenne) | **CC BY 4.0** — `Helsingin seudun liikenne (HSL)` | **Active today** (`20261202`–`20270130`, version `2026-12-03`) |

---

## 2. Import & Dynamic Registry Architecture Results

- **Zero City-Specific Code Added:** All 3 cities compile through [scripts/import-gtfs.mjs](file:///home/sadam/Development/Inclusive%20Mobility/scripts/import-gtfs.mjs), validate against `CityPackSchema.parse()`, and route through [packages/shared/src/transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts).
- **Dynamic City Registry:** Kigali (`data/packs/kigali-dry-gtfs.json`, `2.5 MB`) and Helsinki (`data/packs/helsinki-central.json`, `1.1 MB`) are loaded dynamically at API startup ([apps/api/src/store.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/store.ts)) and served via `GET /v1/cities` + `GET /v1/cities/:id/pack` with `ETag` / `304` sync—avoiding bundling `3.6 MB` of additional JSON into the shared JS bundle.
- **Mobile & Admin UX:** [SafetyAndProfileScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/SafetyAndProfileScreen.tsx) and [apps/admin/src/App.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/admin/src/App.tsx) now populate their city pickers dynamically from `GET /v1/cities` (`availableCities`), with per-city `AsyncStorage` caching (`im_city_pack_v1:${cityId}`).

---

## 3. Comparative 3-City Evaluation (9 Dimensions)

| Dimension | Addis Ababa (`addis-central-spine`) | Kigali (`kigali-dry-gtfs`) | Helsinki (`helsinki-central` slice) |
| :--- | :--- | :--- | :--- |
| **Network Coverage** | `78` routes (`46` Anbessa, `30` Sheger, `2` LRT), `798` stops, `156` patterns | `55` routes (`14` KBS, `13` Royal Express, `28` RFTC), `2,607` stops, `220` patterns | `60` central routes (Metro, Tram, Rail, Bus), `927` stops, `111` patterns |
| **Data Quality** | `100%` Addis-bounded coords; `133` broken-shape routes filtered out; synthetic `06:00:00` schedules | `100%` Kigali-bounded coords; `67.1%` (`1,749`) stops named `"Unknown"` (`nameStatus: 'unknown'`) | `100%` named stops & valid coords; active schedules; `<= 500 m` shapes |
| **Accessibility** | `0` GTFS accessibility fields (`798` `unaudited`, `0` `opdVerified`) | `0` GTFS accessibility fields (`2,607` `unaudited`, `0` `opdVerified`) | GTFS `wheelchair_boarding`: **`364` `full`**, **`332` `none`**, **`231` `unaudited`** (`0` `opdVerified` — agency declaration `audited: false`) |
| **Affordability** | `ETB` (`10` bus / `6` LRT estimated); simulated concession rules | `RWF` (`220`–`517` RWF in `fare_attributes.txt`; `220` RWF imported default) | `EUR` (`3.10 EUR` AB-zone estimated); multi-currency voucher/USSD ready |
| **Safety** | Community/OPD `HazardReport` + `opd_verified` penalty in routing | Same hazard reporting/verification pipeline | Same hazard reporting/verification pipeline |
| **Underserved Areas** | `nearestStopDistanceMeters` + `connectivityGapNote` + `Yeka` DRT feeder | `18,176 m` gap detection verified (`musave` nearest stop) | `nearestStopDistanceMeters` gap detection supported |
| **Routing Performance** | `index = 1.87 ms`, `plan = 14.47 ms` (`3` alts), `nearby = 0.26 ms` | `index = 2.68 ms`, `plan = 11.26 ms` (`3` alts), `nearby = 0.21 ms` | `index = 1.70 ms`, `plan = 7.19 ms` (`3` alts), `nearby = 0.34 ms` |
| **Offline Pack Size** | **`934 KB`** JSON (`heapDelta = 1,030 KB`) | **`2.5 MB`** JSON (`heapDelta = 2,058 KB`) | **`1.1 MB`** JSON (`heapDelta = 1,047 KB`) |
| **Data Freshness** | Static OSM snapshot (`2026-11-29`) | Historical (`2019`) — flagged in `dataQuality` | Current (`2026-12-03` – `2027-01-30`) |

---

## 4. Data Governance & Provenance Separation

- Every `CityPack` preserves its own `city.attribution`, `city.packVersion`, and `sourceProvenance`.
- **Agency GTFS Declarations vs. OPD Audits:** In `helsinki-central`, stops with `wheelchair_boarding = '1'` import as `wheelchairBoarding: 'full'` with `provenance.wheelchairBoarding = { source: 'HSL GTFS (agency declaration)', confidence: 'medium', audited: false }` and `opdVerified: false`. Only independent field audits (`auditCsvPath` or Admin `PATCH`) set `opdVerified: true` and `audited: true`.
- **Unknowns Never Promoted:** Kigali's `1,749` `"Unknown"` stops are tagged `nameStatus: 'unknown'` and never merged by proximity; Helsinki's `231` `wheelchair_boarding = '0'` stops remain `'unaudited'`.

---

## 5. Build, Regression & Acceptance Verification

- **`pnpm build`:** `4 / 4` packages built (`shared`, `api`, `mobile`, `admin`).
- **`pnpm typecheck`:** `4 / 4` packages passed `tsc --noEmit`.
- **`pnpm test`:** **`36 / 36` tests passed** (`32/32` `@inclusive-mobility/shared`, `4/4` `@inclusive-mobility/api`), including live API `/v1/cities`, `/nearby`, and `/plan` validation across **Addis Ababa (`ETB`), Kigali (`RWF`), and Helsinki (`EUR`)** with `0` regressions.
- **Known Limitations:**
  1. Kigali (`mdb-1961`) still lacks an explicit license file and has `67.1%` `"Unknown"` stop names (historical 2019 feed).
  2. Live browser screenshot capture remains pending Chrome remote debugging (`127.0.0.1:9222`).
  3. No live GTFS-RT feeds are connected; all ETAs remain `scheduled_estimate`, `crowd_beacon`, or `simulated`.
- **Final Assessment:** **`GO` for Hackathon Demonstration / `CONDITIONAL GO` for Public Multi-City Production** (all 10 Phase 3 acceptance criteria pass; confirm Kigali feed licensing before public redistribution of `kigali-dry-gtfs.json`).
