# Inclusive Mobility — SDG-Aligned Universal Transit Platform

Built for the **World Engineering Day Hackathon (Challenge 1: Inclusive Mobility)**, this city-agnostic monorepo provides a universal, voice-first, offline-capable transit companion for persons with disabilities (blind, low-vision, deaf, hard-of-hearing, wheelchair/mobility-limited, cognitive/low-literacy), older adults, students, and caregivers.

## UN SDG Alignment
- **SDG 11 (Target 11.2)**: Accessible public transport discovery, 3-tier hybrid ETAs, stop accessibility audits, and completed accessible trip tracking.
- **SDG 10 (Target 10.2)**: 5 reviewed core languages (Amharic, Afaan Oromo, Tigrinya, Somali, English — architecture supports additional experimental languages), adaptive accessibility profiles, offline caching, and USSD feature-phone fallback.
- **SDG 4 & SDG 8**: Safe school/work commute planning, landmark guidance, and student mobility voucher metrics.
- **SDG 5 & SDG 9**: Stop safety ratings, live caregiver trip-sharing/SOS, and closed-loop barrier reporting verified by Organizations of Persons with Disabilities (OPDs).

## Monorepo Structure
- `packages/shared` — GTFS + Accessibility Zod schemas, 5 core languages + experimental language registry (`CORE_LANGUAGES`, `SUPPORTED_LANGUAGES`, `TRANSIT_I18N`), multilingual intent parser (`parseTransitIntent`), accessible trip planner (`planAccessibleTrip`), and 3-tier ETA logic (`buildEtaEstimate`).
- `apps/mobile` — React Native (Expo) mobile & web app with 4 screens (`Voice`, `Routes`, `On-Board`, `Safety`), `AsyncStorage` offline pack/hazard sync, multimodal speech/haptics, and an Expo Config Plugin (`plugins/withAudioFocus.js`) for native Android `AudioManager` ducking.
- `apps/api` — TypeScript HTTP API serving city packs, live/crowd-beacon/scheduled ETAs, hazard reporting & OPD verification, SDG impact metrics, and USSD webhooks.
- `apps/admin` — Vite + React OPD Audit & SDG Impact Portal with live stop auditing, hazard resolution, SDG KPIs, and a feature-phone USSD tester.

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
- **Demo transit data only:** Both bundled city packs (`metro-corridor` and `regional-hub`) are marked `demo: true` and use simulated sample stops, routes, and headway estimates (`dataSource: "simulated"`). No live municipal GTFS-RT GPS feed is connected yet, so ETAs are never labelled `"Live"` unless a real agency feed is wired.
- **Seeded SDG baselines:** Baseline counts in `INITIAL_SDG_METRICS` (such as initial `1,420` accessible trips and `sdg10ActiveUsersByProfile`) are illustrative starting values; only completed trips (`POST /v1/sdg/trips`), OPD stop verification percentage, and reported/resolved hazards (`POST`/`PATCH /v1/hazards`) update dynamically.
- **Physical device & native build unverified:** The mobile app has been verified in headless Chrome (React Native Web) and exported to Android Hermes / Web bundles, but TalkBack/VoiceOver focus traversal, outdoor GPS geofencing, and `expo prebuild` compilation of `AudioFocusModule.kt` have not yet been tested on a physical Android or iOS device.
- **Speech & payment integrations:** Voice input currently uses Web Speech API on web and deterministic multilingual keyword matching (`parseTransitIntent`); native offline Amharic/local-language STT is planned. Affordability vouchers use `SimulatedProvider` (**Simulated payments** only; no live Telebirr or bank transfers; Telebirr plugs into `PaymentProvider` in `packages/shared/src/affordability.ts`).
- **Storage:** `apps/api` persists state to a local JSON file (`data/state.json`) rather than PostgreSQL/PostGIS.

