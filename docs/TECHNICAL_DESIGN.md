# Technical Design — Inclusive Mobility Platform (Ethiopia-First)

## 1. System Architecture

The platform is built as a TypeScript monorepo (`pnpm` + Turborepo) designed around Ethiopia's mixed transit ecosystem (Addis Ababa public buses, EV buses, light rail, ride-hailing, and regional three-wheelers / *Bajaj*) while using open, city-agnostic data schemas (`CityPack`) for regional and international scalability.

```mermaid
flowchart LR
    subgraph Mobile["apps/mobile (React Native + Expo)"]
        UI["4 Adaptive Screens: Voice, Routes, On-Board, Safety"]
        A11Y["AccessibilityContext + SpeechService (56 Languages)"]
        CACHE["AsyncStorage Offline CityPack & Hazard Queue"]
        NATIVE["Native Bridges: expo-location + AudioFocusModule.kt"]
    end

    subgraph Shared["packages/shared"]
        SCHEMAS["Zod Schemas: GTFS + Accessibility + SDG KPIs"]
        ENGINE["Offline Logic: parseTransitIntent, planAccessibleTrip, buildEtaEstimate"]
        I18N["56-Language Registry & Translations"]
    end

    subgraph API["apps/api (Node.js HTTP + JSON Store)"]
        REST["REST Endpoints (/v1/cities, /eta, /beacon, /hazards, /sdg)"]
        USSD["Feature-Phone USSD Webhook (/v1/ussd)"]
        STORE["data/state.json Persistence"]
    end

    subgraph Admin["apps/admin (Vite + React)"]
        PORTAL["OPD Stop-Audit & SDG Impact Portal"]
    end

    UI --> A11Y
    UI --> CACHE
    UI --> NATIVE
    Mobile --> Shared
    API --> Shared
    Admin --> Shared
    Mobile <-->|"HTTPS / JSON (2.5s timeout + offline fallback)"| REST
    Admin <-->|"HTTPS / JSON"| REST
    REST <--> STORE
```

---

## 2. Core Data Flows

### A. 3-Tier Hybrid ETA & Crowd Beacon Flow
```mermaid
sequenceDiagram
    participant Rider as "Rider / Conductor (Mobile)"
    participant API as "apps/api (/v1/cities/:id/eta)"
    participant Engine as "packages/shared (buildEtaEstimate)"

    opt Tier 2 Crowd Beacon (Regional / Data-Sparse Cities)
        Rider->>API: POST /v1/cities/:id/beacon {routeId, minutesAway}
        API-->>Rider: 201 Created (valid 15 min)
    end
    Rider->>API: GET /v1/cities/:id/eta?profile=step_free
    API->>Engine: buildEtaEstimate(liveMinutes, crowdMinutes, headway)
    Engine-->>API: EtaEstimate (live_agency | crowd_beacon | scheduled_estimate)
    API-->>Rider: Filtered ETAs + Vehicle Accessibility Metadata
```

### B. Closed-Loop Barrier Reporting & OPD Verification (SDG 9 & SDG 11)
1. Rider submits a barrier (`blocked_sidewalk`, `broken_ramp`, `degraded_tactile`, `missing_lighting`, `overcrowding`, `driver_refusal`) from `SafetyAndProfileScreen.tsx`.
2. If offline, `TransitApiClient.ts` queues the report in `AsyncStorage` and flushes it via `flushQueuedHazards()` when connectivity returns.
3. OPD reviewers open `apps/admin`, verify (`opd_verified`) or resolve (`resolved`) hazards via `PATCH /v1/hazards/:hazardId`, and audit stop curb ramps / tactile paving via `PATCH /v1/cities/:cityId/stops/:stopId`.
4. `GET /v1/sdg/metrics` dynamically recalculates verified stop percentages and resolved hazard counts.

---

## 3. Verification Status: VERIFIED vs. SIMULATED vs. ASSUMED

| Component | Status | Exact Scope / Evidence |
| :--- | :--- | :--- |
| `packages/shared` schemas, 56-language packs, `parseTransitIntent`, `planAccessibleTrip`, `buildEtaEstimate`, `haversineMeters` | **VERIFIED** | 8/8 unit tests pass in `packages/shared/src/__tests__/transit.test.ts` |
| `apps/api` REST + USSD endpoints & `data/state.json` restart persistence | **VERIFIED** | 2/2 integration tests pass in `apps/api/src/__tests__/api.test.ts` |
| `apps/mobile` UI, offline fallback, 56-language picker, 2-stage demo alerts, crowd beacon, hazard reporting | **VERIFIED (Web)** | Tested live in headless Chrome (`390x844`) against `apps/api` with 0 console/page errors; Android `.hbc` (606 modules) & Web (224 modules) bundles export cleanly |
| `apps/admin` OPD audit controls, SDG 4/5/9/10/11 cards, USSD tester | **VERIFIED** | Tested live in headless Chrome (`1280x900`) against `apps/api` with 0 console/page errors |
| City transit feeds (`metro-corridor`, `regional-hub`) | **SIMULATED** | Sample data in `packages/shared/src/samplePack.ts`; `live_agency` returns a fixed `4` minutes when `supportsLiveGtfsRt: true` |
| `OnboardTrackerScreen` 400m / 180m demo buttons | **SIMULATED** | Demo triggers call the same alert handler as GPS geofencing for indoor/desktop testing |
| Native Android TalkBack focus, `AudioFocusModule.kt` (`expo prebuild`), outdoor GPS movement | **ASSUMED / UNVERIFIED ON HARDWARE** | Config plugin (`apps/mobile/plugins/withAudioFocus.js`) and `AudioFocusBridge.ts` are implemented, but not yet run on a physical Android/iOS device |
| Real-world Amharic/local-language offline STT (`sherpa-onnx` / *Nibab* / *Addis AI*) | **ASSUMED / PLANNED** | Current voice mic uses Web Speech API (`SpeechRecognition`) on web and deterministic keyword parsing; native offline STT is Phase 2 |
