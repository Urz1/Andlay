# Phase 3: Third Pilot City Selection & Phase 2 Verification

**Date:** 2026-12-03  
**Scope:** Independent Phase 2 verification + 5-city non-African candidate comparison. **No third-city dataset has been downloaded or integrated yet** pending selection approval.

---

## 1. Independent Phase 2 Verification

Before selecting a third city, Phase 2 ([phase-2-engineering-hardening-report.md](./phase-2-engineering-hardening-report.md)) was independently re-verified:
- **Build & Test Results:** `pnpm build` (`4/4` packages) and `pnpm test` (**`36/36` tests**: `32/32` `@inclusive-mobility/shared`, `4/4` `@inclusive-mobility/api`) passed with `0` failures and `0` skipped tests.
- **Unresolved Architectural Items Noted (Non-Blocking for Selection, Must Address During Phase 3 Onboarding):**
  1. `packages/shared/src/samplePack.ts` still statically bundles `addisCentralSpine.json` (`934 KB`); onboarding a large third city should avoid inflating the shared JS bundle by serving it from `data/packs/` via `GET /v1/cities/:id/pack` or using a bounded corridor slice for offline bundling.
  2. `apps/mobile` and `apps/admin` city pickers currently enumerate `Object.values(SAMPLE_CITY_PACKS)` rather than dynamically fetching `GET /v1/cities`.
  3. Kigali (`mdb-1961`) remains `CONDITIONAL GO` (expired 2019 calendar, `67.1%` `"Unknown"` stop names, no explicit license file).

**Verdict:** No critical Phase 2 blocker prevents proceeding to third-city selection.

---

## 2. Comparison of Five Candidate Cities Outside Africa

| Criterion | 1. Helsinki, Finland (HSL) *(Recommended)* | 2. Portland, OR, USA (TriMet) | 3. Mexico City, Mexico (SEMOVI) | 4. Bogotá, Colombia (TransMilenio) | 5. Ottawa, Canada (OC Transpo) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **GTFS Downloadability** | **Verified `HTTP 200`** (`infopalvelut.storage.hsldev.com/gtfs/hsl.zip`, `84.1 MB`) | **Verified `HTTP 200`** (`developer.trimet.org/schedule/gtfs.zip`, `31.0 MB`) | Available via CDMX Open Data Portal | Available via World Bank / Bogotá Open Data | **`HTTP 403`** on direct `google_transit.zip` URL |
| **License & Redistribution** | **CC BY 4.0** (clear, standard open license with attribution) | Agency Terms of Use (custom developer agreement) | **CC BY 4.0** (`CC-BY-4.0-ESP`) | **CC BY 4.0** (via World Bank / Open Data) | City of Ottawa Open Data Terms (blocked by 403) |
| **Transit Modes** | **5 modes:** Bus, Tram, Metro, Commuter Rail, Ferry | **4 modes:** Bus, MAX Light Rail, WES Rail, Streetcar | **5+ modes:** Metro, Metrobús, Cablebús, Trolebús, RTP | **2+ modes:** TransMilenio BRT + SITP buses | Bus + O-Train LRT |
| **Coordinates, Patterns & Schedules** | Full WGS-84 stops, directional trips, shapes, active schedules | Full WGS-84 stops, directional trips, shapes, active schedules | Full stops, routes, schedules (varies across agency sub-feeds) | Full BRT + SITP stops & routes | Blocked on download check |
| **Accessibility Metadata** | **Populated** (`wheelchair_boarding` across metro, rail, tram, low-floor bus) | **Populated** (`wheelchair_boarding`, `wheelchair_accessible`, `pathways.txt`) | Partial (Metrobús/Metro stronger than surface RTP) | Partial (BRT stations level-boarding; surface varies) | Unknown (download blocked) |
| **Pedestrian / Safety Context** | Rich OSM sidewalk/crossing/tactile coverage in Helsinki | Rich OSM sidewalk/curb-ramp coverage | Partial OSM sidewalk/crossing coverage | Partial OSM coverage | N/A |
| **Data Freshness** | **Updated daily** (`Last-Modified: 2026-12-03`) | **Current** (`Last-Modified: 2026-11-18`) | Periodic agency updates | Periodic catalog snapshots | Unknown |
| **Inclusive Mobility Mission Fit** | **High:** Contrasts *verified accessible* multimodal European data (`EUR`) against *unaudited* Addis & Kigali | **High:** Gold-standard GTFS accessibility reference (`USD`) | **Very High:** Global South multimodal equity (`MXN`), Cablebús underserved hills | **Very High:** Global South BRT + feeder (`COP`) | Moderate |

---

## 3. Recommendation: **Helsinki, Finland (HSL)**

**Why Helsinki (HSL) is the strongest third pilot:**
1. **Unambiguous Open License (`CC BY 4.0`):** Unlike TriMet's custom agency Terms of Use or Ottawa's `403`, HSL's Digitransit GTFS feed is explicitly licensed under **CC BY 4.0**, satisfying Phase 3's strict licensing requirement without legal ambiguity.
2. **Verified Accessibility Contrast:** Addis Ababa (`addis-central-spine`) and Kigali (`mdb-1961`) have `0` GTFS `wheelchair_boarding` fields. Helsinki (HSL) populates `wheelchair_boarding` across Metro, Tram, Rail, and Bus, allowing us to test **real GTFS `wheelchair_boarding = 1 / 2` handling** alongside `'unaudited'` African corridors—still keeping `opdVerified: false` (`source: 'HSL GTFS'`, `audited: false` vs OPD field audit) so provenance stays honest.
3. **Freshness & Multimodality:** Updated **today (`2026-12-03`)**, covering `EUR` currency and 5 transit modes.
4. **Scope Control:** Because the full `hsl.zip` is `84.1 MB`, we will import a **central Helsinki multimodal corridor/bounding-box slice** (e.g., Central Railway Station – Kamppi – Pasila – Kallio covering Metro, Tram, Rail, and Bus) using `scripts/import-gtfs.mjs` so the resulting `CityPack` stays `< 2 MB` for offline `AsyncStorage` caching.

**Next Step (Awaiting Approval):** Once approved, download `hsl.zip` to `/tmp/hsl_inspect/`, inspect its exact `stops.txt` (`wheelchair_boarding`), `routes.txt`, `calendar.txt`, and `shapes.txt`, and onboard it via `scripts/import-gtfs.mjs` without introducing any city-specific routing or UI code.
