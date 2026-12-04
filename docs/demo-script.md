# WFEO Hackathon — 5-Minute Prototype Demonstration Guide

**Challenge:** 2027 WFEO Hackathon on Sustainable Transport Engineering — Challenge 1: Inclusive Mobility  
**Pilot Environment:** Addis Ababa Central Spine (`addis-central-spine`: 78 routes, 156 directional patterns, 798 geo-located stops across Anbessa, Sheger, and LRT) + city-independent architecture (`kigali-pilot` verified in tests).

---

## 0:00 – 0:45 | 1. The Mobility Problem & Target Users
- **Who is affected:** Wheelchair users, blind/low-vision riders, deaf/hard-of-hearing commuters, older adults, and low-income/peri-urban residents who face inaccessible vehicles, unmarked crossings, unverified stop infrastructure, and unpredictable fares.
- **Core engineering gap:** Open transit feeds (like AddisMapTransit OSM-derived GTFS) have **zero** wheelchair accessibility metadata, **synthetic** schedules, and **28.7%** broken route shapes. Showing raw unverified data as "accessible" or "live" is dangerous.

## 0:45 – 1:30 | 2. Architecture & City Independence
- **Monorepo (`pnpm` + Turborepo):** `@inclusive-mobility/shared` (Zod schemas + offline routing engine), `apps/api` (Node.js + JSON store + USSD), `apps/mobile` (Expo React Native + `AsyncStorage`), `apps/admin` (Vite/React OPD audit & SDG portal).
- **GTFS is an input, not the ceiling:** `scripts/import-gtfs.mjs` compiles any city's GTFS + field-audit CSV overlay into a `CityPack`, filtering out `>500m` broken shapes and preserving `audited: true` fields across refreshes.

## 1:30 – 3:45 | 3. Live 5-Scenario Walkthrough (Mobile App — Routes Tab)
1. **Scenario 1 — Standard Journey (`S1: Standard`):** Tap `S1: Standard` (`Piassa → Megenagna`). Show multiple comparable alternatives, `Corridor Map Preview` SVG, `Scheduled estimate` ETA badge (never falsely labelled `Live`), and `recommendationReason`.
2. **Scenario 2 — Accessibility-Constrained (`S2: Step-Free`):** Tap `S2: Step-Free`. Show that the engine refuses to mark `'unaudited'` Addis stops as step-free, displays `Unaudited Accessibility`, and recommends accessible dispatch fallback (`wav_ride`, `assist_ride`). *(Optional: switch to `metro-corridor` demo pack to show verified `EV-101` step-free routing.)*
3. **Scenario 3 — Budget-Constrained (`S3: Budget`):** Tap `S3: Budget` (`Piassa → Bole`, `Cheapest` preference). Show fare comparison (`ETB (estimated)`) and mention Admin's simulated concession voucher ledger & USSD balance/fare check (`POST /v1/ussd`).
4. **Scenario 4 — Safety-Conscious (`S4: Safety`):** Tap `S4: Safety` (`Piassa → Kality`). Injects `[Simulated Demo Hazard]` at Mexico; show the red `Safety Warning` banner, hazard `!` marker on the map, and safety-first re-ranking.
5. **Scenario 5 — Underserved Area (`S5: Underserved`):** Tap `S5: Underserved` (`Gelan Outskirts → Megenagna`). Show the explicit `Underserved corridor` connectivity-gap message and the `Yeka / Megenagna Peri-Urban Feeder (Simulated DRT)` card (`USSD` booking) without inventing fake bus lines.
6. **Offline & Voice:** Tap `"Read Journey Aloud"` (multimodal TTS/haptic fallback) and highlight `Offline` `AsyncStorage` caching.

## 3:45 – 4:30 | 4. OPD Audit Loop & Data Quality (Admin Portal)
- Open `apps/admin`: show the **Network Data Quality & Coverage** cards (`798 / 798` geo-located, `0` OPD-verified, `156` directional patterns, `1,950` walking transfer candidates marked `unaudited`, ODbL attribution), search for `Piassa`, verify a stop audit, and show the simulated concession voucher ledger + USSD preview.

## 4:30 – 5:00 | 5. Validation, Feasibility & Impact
- **Automated Tests:** `30 / 30` passing across `@inclusive-mobility/shared` (`26`) and `@inclusive-mobility/api` (`4`), including city-independence (`kigali-pilot`), ETA provenance, and all 5 routing dimensions.
- **Feasibility ([feasibility-study.md](./feasibility-study.md)):** `$0.54/rider/month` at `1,000` MAU down to `$0.14/rider/month` at `100,000` MAU, with a phased corridor-first rollout.
