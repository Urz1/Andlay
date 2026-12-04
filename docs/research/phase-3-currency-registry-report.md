# Phase 3: Currency-Neutral Architecture & City Registry — Implementation Report

**Date:** 2026-12-03  
**Objective:** Remove remaining Addis Ababa and ETB assumptions, implement a currency-neutral affordability model, formalize the City Registry, separate static `CityPack`s from mutable operational state, and make Mobile/Admin city-independent.

---

## 1. Status Breakdown

### Implemented and Tested
- **Currency-Neutral Affordability ([affordability.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/affordability.ts), [affordability.test.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/__tests__/affordability.test.ts)):**
  - Added currency-neutral fields (`monthlyCap`, `balance`, `subsidyUsedThisMonth`, `amount`, `subsidy`, `riderPaid`, `hasMonthlyCap`) while keeping deprecated `*Etb` aliases for backward compatibility.
  - Added support for uncapped city concession policies (`monthlyCapOverride: null`).
  - Added `formatFareDisplay(amount, currency, fareSource)` so `unavailable` fares render `"Fare unavailable"` rather than `"0 <currency>"`.
  - Verified across `ETB`, `RWF`, `KES`, and `UGX`.
- **City Registry & Schema ([schemas.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/schemas.ts), [app.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/app.ts)):**
  - Extended `CityConfigSchema` with optional `countryCode`, `timezone`, `defaultLanguage`, `updatedAtIso`, `auditCoveragePct`, `stopAliases`, and `demoRoutePresets`, plus nullable `concessionRules[].monthlyCap`.
  - Enriched `GET /v1/cities` and `GET /v1/cities/:id` via `buildCityMetadata(pack)` (`agencyCount`, `unknownStopCount`, `consolidationCandidateCount`, `serviceValidity`), with `ETag` / `304` and `404` responses on `/v1/cities/:id/pack`.
- **Static vs. Mutable Operational State Separation ([store.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/store.ts), [api.test.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/__tests__/api.test.ts)):**
  - `saveApiState()` now persists ONLY mutable operational state (`stopAudits`, `hazards`, `extraAccessibleTrips`, `vouchers`, `voucherLedger`), never writing static `cityPacks` into `api-state.json`.
  - `loadApiState()` overlays persisted `stopAudits` non-destructively onto loaded `CityPack`s on startup.
- **City-Independent Routing & Intent Parsing ([transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts), [transit.test.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/__tests__/transit.test.ts)):**
  - Removed hardcoded Amharic-to-Addis stop aliases from `parseTransitIntent()`, moving them into `addis-central-spine.config.json` (`city.stopAliases`) and `parseTransitIntent(input, stopAliases)`.
  - Verified a Nairobi `KES` test fixture with custom `stopAliases` and `demoRoutePresets` works end-to-end without touching core routing logic.

### Implemented but Not Fully Tested (Typechecked & Built; No Automated UI/Device E2E)
- **Mobile City Selection & No-Silent-Addis-Fallback ([TransitApiClient.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/services/TransitApiClient.ts), [AccessibilityContext.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/context/AccessibilityContext.tsx)):**
  - `fetchCityPackOfflineFirst` stores `packVersion`, preserves cached packs when offline, and returns `{ pack: null, source: 'unavailable', error }` instead of silently falling back to Addis when an uncached city is unavailable.
- **Mobile & Admin UI Neutrality ([RoutesScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/RoutesScreen.tsx), [SafetyAndProfileScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/SafetyAndProfileScreen.tsx), [OnboardTrackerScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/OnboardTrackerScreen.tsx), [VoiceAssistantScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/VoiceAssistantScreen.tsx), [apps/admin/src/App.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/admin/src/App.tsx)):**
  - Removed `addis-central-spine` conditionals, Piassa/Mexico placeholders, and hardcoded `baseFareEtb: 10`; Admin now displays city currency, `packVersion`, and provenance.

### Deferred
- **Unbundling `addisCentralSpine.json` from `packages/shared/src/samplePack.ts`:** Retained as the sole zero-network first-boot real pilot pack for Addis Ababa until a dedicated onboarding splash/download screen is prioritized.
- **Admin Authentication / RBAC:** Admin portal currently operates as an open local/hackathon console; role-based auth is deferred for production deployment.

### Remaining Blockers
- Physical Android device offline/caching verification and live screen-reader (TalkBack/VoiceOver) QA.
- Independent license verification and current schedules before production onboarding of Kigali (`mdb-1961`).

---

## 2. Verification Summary
- **`pnpm build`:** `4 / 4` packages built (`shared`, `api`, `mobile`, `admin`).
- **`pnpm typecheck`:** `4 / 4` packages passed `tsc --noEmit`.
- **`pnpm test`:** **`43 / 43` tests passed** (`39 / 39` in `@inclusive-mobility/shared`, `4 / 4` in `@inclusive-mobility/api`, `0` failed, `0` skipped).
