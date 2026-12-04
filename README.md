# Inclusive Mobility — SDG-Aligned Universal Transit Platform

Built for the **World Engineering Day Hackathon (Challenge 1: Inclusive Mobility)**, this city-agnostic monorepo provides a universal, voice-first, offline-capable transit companion for persons with disabilities (blind, low-vision, deaf, hard-of-hearing, wheelchair/mobility-limited, cognitive/low-literacy), older adults, students, and caregivers.

## UN SDG Alignment
- **SDG 11 (Target 11.2)**: Accessible public transport discovery, 3-tier hybrid ETAs, stop accessibility audits, and completed accessible trip tracking.
- **SDG 10 (Target 10.2)**: 5 reviewed core languages (Amharic, Afaan Oromo, Tigrinya, Somali, English — architecture supports additional experimental languages), adaptive accessibility profiles, offline caching, and USSD feature-phone fallback.
- **SDG 4 & SDG 8**: Safe school/work commute planning, landmark guidance, and student mobility voucher metrics.
- **SDG 5 & SDG 9**: Stop safety ratings, live caregiver trip-sharing/SOS, and closed-loop barrier reporting verified by Organizations of Persons with Disabilities (OPDs).

## Monorepo Structure
- `packages/shared` — City-independent Zod schemas (`CityPack`, `RoutePattern`, `TransferEdge`, `LastMileService`, `FieldProvenance`), `WeakMap` spatial-grid routing engine (`planAccessibleTrip`, `findNearbyStops`), 5 core languages + experimental registry (`TRANSIT_I18N`), multilingual intent parser (`parseTransitIntent`), currency-neutral concession logic (`calculateConcessionFare`), and 3-tier ETA logic (`buildEtaEstimate`).
- `apps/mobile` — React Native (Expo) mobile & web app with 4 screens (`Voice`, `Routes` with interactive journey planner & SVG corridor map, `On-Board`, `Safety`), `AsyncStorage` ETag-synced offline pack/hazard cache, and multimodal speech/haptics.
- `apps/api` — TypeScript HTTP API serving dynamic city packs (`data/packs/*.json`), `ETag`/`304` sync, `/nearby` & `/plan` routing, hazard reporting & OPD verification, SDG metrics, simulated vouchers, and USSD webhooks.
- `apps/admin` — Vite + React OPD Audit & SDG Impact Portal with dynamic city selection, stop/route quality inspection, hazard resolution, and simulated voucher/USSD testing.
- `scripts/import-gtfs.mjs` — City-independent GTFS + field-audit CSV compiler (`agency.txt`, `fare_attributes.txt`, `calendar.txt`, `shapes.txt` simplification, `wheelchair_boarding`).

## Pilot City Packs & Licenses
- **Addis Ababa (`addis-central-spine`, `ETB`):** `78` routes (`46` Anbessa, `30` Sheger, `2` LRT), `798` stops (`934 KB`). Source: `AddisMap/AddisMapTransit-gtfs` (OSM-derived, **ODbL** — OpenStreetMap contributors / AddisMapTransit.com). Accessibility: `0` OPD-verified (`unaudited` pending field audit).
- **Kigali (`kigali-dry-gtfs`, `RWF`):** `55` routes, `2,607` stops (`2.5 MB` in `data/packs/`). Source: DT4A / GoMetro (`mdb-1961`, 2019 historical collection; license unverified for public redistribution).
- **Helsinki (`helsinki-central`, `EUR`):** `60` central multimodal routes (Metro, Tram, Rail, Bus), `927` stops (`1.1 MB` in `data/packs/`). Source: HSL (`hsl.zip`, **CC BY 4.0**). Includes agency-declared `wheelchair_boarding` (`audited: false` vs OPD audits).
- **Synthetic Demo Packs (`demo: true`):** `metro-corridor` and `regional-hub` for controlled step-free testing.

## Quick Start
```bash
pnpm install
pnpm build
pnpm test
```

Run services in separate terminals:
```bash
pnpm dev:api     # http://localhost:4000
pnpm dev:admin   # http://localhost:5173
pnpm dev:mobile  # Expo Metro (Android / iOS / Web)
```

## Known limitations
- **No live agency GPS / GTFS-RT feeds:** `supportsLiveGtfsRt` is `false` across all packs. Addis and Kigali schedules/headways are static or synthetic estimates (`dataSource: "scheduled_estimate"` or `"simulated"`), never labelled `"Live"`.
- **Accessibility field audits pending:** Addis (`798` stops) and Kigali (`2,607` stops) have `0` GTFS accessibility fields and remain `'unaudited'`. Helsinki imports agency `wheelchair_boarding` declarations (`audited: false`, `opdVerified: false`) until verified on the ground.
- **Kigali dataset age & licensing:** `kigali-dry-gtfs` is a 2019 historical collection (`67.1%` stops named `"Unknown"`) without an explicit `LICENSE` file in the DT4A repository.
- **Physical device & native build unverified:** Verified in builds, unit/API tests (`36/36`), and headless browser runs on earlier milestones, but TalkBack/VoiceOver focus traversal, outdoor GPS geofencing, and `expo prebuild` compilation of `AudioFocusModule.kt` have not yet been tested on physical Android/iOS hardware.
- **Speech, payments & storage:** Voice input uses Web Speech API on web and deterministic keyword matching (`parseTransitIntent`); vouchers use `SimulatedProvider` (**Simulated payments** only; no live Telebirr or bank transfers); `apps/api` persists mutable state to `data/state.json` rather than PostgreSQL/PostGIS.

