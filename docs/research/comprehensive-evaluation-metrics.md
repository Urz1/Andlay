# Inclusive Mobility — Comprehensive Evaluation Metrics & WFEO Challenge 1 Alignment

**Date:** 2026-12-04  
**Challenge:** 2027 WFEO Hackathon on Sustainable Transport Engineering — Challenge 1: Inclusive Mobility

---

## 1. WFEO Challenge 1 Scoring Alignment (100% Rubric)

| WFEO Criterion | Weight | Current Evidence in Repo | Honest Gaps & Next Measurable Targets |
| :--- | :---: | :--- | :--- |
| **Engineering Design & Technical Quality** | **20%** | 4-package TypeScript monorepo (`shared`, `api`, `mobile`, `admin`), Zod schemas, direction-aware `RoutePattern` routing, pass-through corridor engine, offline `AsyncStorage` cache, `55 / 55` automated tests. | Add automated E2E browser/UI regression suite (`playwright`) and real-time GTFS-RT ingestion adapter test. |
| **Technical Feasibility & Practical Implementation** | **20%** | Runs offline-first on low-end Android/Web (`localhost:8081`), REST API (`localhost:4000`) with JSON persistence, USSD fallback (`POST /v1/ussd`), Expo native config plugins (`withAudioFocus`, `withVoiceLaunch`). | Native wake-word (`expo prebuild` + Picovoice Porcupine / Android `ForegroundService`) not yet compiled to an `.apk`/`.ipa` binary in CI. |
| **Inclusiveness, Scalability & Societal Impact** | **20%** | 4 adaptive profiles (`voice_first`, `visual_haptic`, `step_free`, `simplified`), 56 languages with automatic spoken language detection (`detectSpokenLanguage`), explicit `'unaudited'` safety/accessibility provenance, city-agnostic `CityPack` (Addis + Kigali + Nairobi fixtures). | Field-validate Amharic/Oromo/Tigrinya/Somali TTS & STT accuracy with blind and wheelchair-using commuters; expand OPD verification coverage on Addis stops (`> 80%` audited). |
| **Innovation & Creativity** | **15%** | Hands-free wake-word + auto-language switching, pass-through corridor discovery with 5-min early-departure voice prompts, Yango/Uber-style full-bleed map + pan-to-pin + Nominatim live search, 400m/180m onboard audio/haptic alerts. | Add crowdsourced bus arrival beacon verification & caregiver live-trip WebSocket/SSE tracking. |
| **Affordability & Sustainability** | **15%** | Concession tiers (`student`, `person_with_disability`, `caregiver_companion`), monthly subsidy caps, simulated voucher ledger, USSD balance/fare queries for feature-phone riders. | Integrate real mobile-money webhook adapter (Telebirr / M-Pesa sandbox) behind `PaymentProvider`. |
| **Prototype Functionality & Demonstration** | **10%** | Live Mobile Web (`:8081`), Admin Dashboard (`:5173`), API (`:4000`), and 5-minute WFEO demo script (`docs/demo-script.md`). | Record 5-minute pitch video + field demo with blind/low-vision tester. |

---

## 2. Technical, Accessibility & Field-Reliability Metrics

### A. Voice, Wake-Word & Language Detection
- **Wake-Word False-Wake Rate (FWR):** `< 1` false trigger per 8 hours in 65–75 dB street/bus noise (to be benchmarked on native Android `ForegroundService` + Porcupine).
- **Wake-to-Assistant Latency:** `< 450ms` from end-of-wake-phrase to `VoiceAssistantScreen` focus + audio chime (`announceMultimodal`).
- **Mic Contention Recovery:** `0` silent failures when switching between background wake-word listening and active dictation (`isDictating` handoff in `AccessibilityContext` + `App.tsx`).
- **Automatic Language Detection Accuracy:** `>= 98%` on non-Latin scripts (`am`, `ti`, `ar`, `zh`, `ja`, `ko`, `hi`, `ru`) and `>= 90%` on Latin-script transit queries (`om`, `so`, `sw`, `en`, `fr`, `es`, `pt`, `de`); `0%` false language flip on short proper nouns (`confidence === 'low'`).

### B. Routing, Pass-Through Corridors & Map Navigation
- **Route Planning Latency (Local Offline):** `< 50ms` p95 (`~30ms` observed under concurrent load) on `78`-route / `798`-stop Addis Central Spine pack.
- **Pass-Through Corridor Recall:** `100%` of routes passing within `1200m` of destination coordinates surfaced with exact alighting stop & walking distance (`findApproachingBusesForStop`).
- **Map Panning Stability:** `0` map resets / snap-backs during pan-to-pin (`stopsKey` / `legsKey` memoization + `ResizeObserver` `invalidateSize()` in `JourneyMapCard`).
- **GPS-to-Stop Snap Latency:** `< 1.5s` on Web/device geolocation to nearest transit stop.

### C. Accessibility & Offline Resilience (Blind / Low-Vision / Wheelchair / Deaf)
- **Screen-Reader Coverage:** `100%` interactive controls labeled (`accessibilityRole` + `accessibilityLabel` / `accessibilityLiveRegion="polite"`).
- **Offline Pack Survival:** `100%` route planning, ETA fallback, and USSD/hazard queuing functional with zero network (`AsyncStorage` LRU cache + `flushQueuedHazards`).
- **Unaudited Transparency:** `0` unaudited stops ever promoted as verified step-free (`accessibility` preference invariant).
