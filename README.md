# Inclusive Mobility — SDG-Aligned Universal Transit Platform

Built for the **World Engineering Day Hackathon (Challenge 1: Inclusive Mobility)**, this city-agnostic monorepo provides a universal, voice-first, offline-capable transit companion for persons with disabilities (blind, low-vision, deaf, hard-of-hearing, wheelchair/mobility-limited, cognitive/low-literacy), older adults, students, and caregivers.

## UN SDG Alignment
- **SDG 11 (Target 11.2)**: Accessible public transport discovery, 3-tier hybrid ETAs, stop accessibility audits, and completed accessible trip tracking.
- **SDG 10 (Target 10.2)**: 56-language UI & voice support, adaptive accessibility profiles, offline caching, and USSD feature-phone fallback.
- **SDG 4 & SDG 8**: Safe school/work commute planning, landmark guidance, and student mobility voucher metrics.
- **SDG 5 & SDG 9**: Stop safety ratings, live caregiver trip-sharing/SOS, and closed-loop barrier reporting verified by Organizations of Persons with Disabilities (OPDs).

## Monorepo Structure
- `packages/shared` — GTFS + Accessibility Zod schemas, 56-language registry & translations (`SUPPORTED_LANGUAGES`, `TRANSIT_I18N`), multilingual intent parser (`parseTransitIntent`), accessible trip planner (`planAccessibleTrip`), and 3-tier ETA logic (`buildEtaEstimate`).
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
