# Facts (from the code, 2026-12-09)

## Stack
- Framework (mobile): Expo ~53 / React Native 0.79 / React 19 — `apps/mobile/package.json`
- Framework (admin): Vite 6 + React 19 single-page app — `apps/admin/package.json`
- Framework (API): plain `node:http` TypeScript server, no web framework — `apps/api/src/app.ts`
- Styling (mobile): React Native `StyleSheet` — `apps/mobile/src/screens/VoiceAssistantScreen.tsx`
- Styling (admin): hand-written CSS, no UI or CSS library — `apps/admin/src/admin.css`
- Admin login route path: `/admin/login`, served by the landing app (`apps/landing/src/AdminLogin.tsx`); admin dashboard at `/admin/`; API at `/v1` on the same origin (`deploy/Caddyfile`)
- Admin auth endpoint: `POST /v1/admin/login` returning a JWT; accepts `{ email, password }` or `{ userId, pin }` — `apps/api/src/app.ts`

## BUILT (works now, covered by tests or verified in code)
- Live bus search with distance and ETA (`get_approaching_fleet`, `/v1/cities/:id/drivers`) — `apps/api/src/agent/tools/registry.ts`, `apps/api/src/app.ts`
- Wheelchair-accessible bus info from the registered vehicle (verified / operator-declared / driver-declared) — `apps/api/src/agent/tools/registry.ts`, `packages/shared/src/schemas.ts`
- Step-free riders never get a bus without a ramp or low floor — `apps/api/src/__tests__/chat.test.ts`
- Notify-driver button with driver acknowledge and rider confirmation — `apps/mobile/src/screens/OnboardTrackerScreen.tsx`, `apps/api/src/app.ts` (`/v1/drivers/boarding-requests`)
- Voice agent backend: Ollama tool loop with deterministic fallback — `apps/api/src/agent/executor.ts`, `apps/api/src/app.ts` (`/v1/assistant/chat`)
- MCP server for OpenClaw sharing the same tools — `apps/api/src/mcp.ts`
- USSD flow with paging and sessions — `apps/api/src/app.ts` (`POST /v1/ussd`), `packages/shared/src/ussd.ts`
- 56 languages in the registry, 5 of them "core" — `packages/shared/src/languages.ts`
- Admin hierarchy: UN super admin, country admin, region admin, city operator, OPD auditor — `apps/api/src/auth.ts`
- Country, subdivision and city registration — `apps/api/src/governance.ts`, `apps/api/src/app.ts`
- Vehicle and driver registration by region admins and city operators only, scoped to their own area; UN and country admins oversee read-only (signed-in logins) — `apps/api/src/app.ts` (`/v1/admin/vehicles`, `/v1/admin/drivers`)
- Only an OPD auditor or super admin can verify a vehicle — `apps/api/src/auth.ts`
- Driver sign-in with ID, PIN and a signed 12-hour session token — `apps/api/src/auth.ts`, `apps/api/src/app.ts`
- Signed policy manifests (signature checked, tampered ones rejected) — `apps/api/src/policyStore.ts`
- Five accessibility profiles: voice-first (blind, low-vision), visual and haptic (deaf, hard of hearing; spoken text suppressed), step-free (wheelchair), cognitive (three step cards), simplified (oversized buttons, USSD). Verified by unit tests and API responses on 2026-12-09, not on a device — `packages/shared/src/schemas.ts`, `packages/shared/src/routine.ts`, `apps/api/src/agent/executor.ts`
- Public country benchmark: `GET /v1/public/benchmark` returns coarse per-country figures (score, step-free fleet %, audited stops %, cities, stops) with no login; covered by a test — `apps/api/src/app.ts`, `apps/api/src/__tests__/publicBenchmark.test.ts`
- Admin login by email and password; each role lands on its own first view and sees only its own sections (checked in the browser for UN, country and city operator) — `apps/admin/src/App.tsx`, `apps/api/src/app.ts`

- Admin login lockout: 5 wrong attempts lock an account for 15 minutes (HTTP 429, in memory, resets on restart) — `apps/api/src/app.ts`, `apps/api/src/__tests__/loginLockout.test.ts`
- Live Fleet & Dispatch view has an OpenStreetMap map (Leaflet) with stops, live buses and boarding requests; checked in the browser, live bus markers not seen — `apps/admin/src/FleetMap.tsx`

- Android release build installed and run on a real phone (Samsung SM-A176B, 2026-12-10): app starts, assistant answers a typed bus question (first build used the bundled offline pack because the app read a different API env var; fixed, retest pending), route screen shows an OpenStreetMap map with the route and buses (WebView + Leaflet). Not yet checked on device: voice input, GPS, TalkBack, notify-driver round trip — `apps/mobile/src/components/NativeRouteMap.tsx`

- Voice agent model: default is qwen2.5:3b through Ollama (kept loaded at server start); a 7b model needs more than 14 s per question on this PC's CPU. Agent budget 25 s, then the basic fallback answers — `apps/api/src/agent/ollamaPool.ts`, `apps/api/src/server.ts`
- Speech recognition on the phone is biased with the city's stop names and corrects near-miss place names — `apps/mobile/src/services/speechCorrection.ts`

- Optional rider account: register with name, phone, password and country (chosen from a list, suggested from location), saved access needs follow the rider to any phone; passwords stored hashed; per-country rider counts shown to admins. API tests cover it (43 pass); registration checked on a real phone 2026-12-11 — `apps/api/src/app.ts` (`/v1/riders/*`), `apps/mobile/src/components/RiderAccountCard.tsx`
- Driver app: separate Drive, My bus and Profile pages; driver can change their own PIN; rider sees the driver's first name and bus plate on a live bus — `apps/mobile/src/screens/DriverScreen.tsx`, `apps/api/src/app.ts`
- Storage: the API saves its state to Postgres when `DB_URL` is set (JSON file otherwise); checked against a live Neon database 2026-12-11 — `apps/api/src/pgStore.ts`

- Journey planner scores options by accessibility, safety (reported hazards, unsafe transfers, unaudited data), fare, walking, transfers and time; each result carries plain-language reasons and safety warnings; preference chips are in the Plan screen — `packages/shared/src/transit.ts` (`JOURNEY_SCORING_WEIGHTS`, `planAccessibleTrip`), `packages/shared/src/__tests__/transit.test.ts`
- Rider-reported barriers (broken ramp, blocked sidewalk, dangerous crossing and others) are queued offline, verified by an OPD auditor, and counted in the SDG metrics — `apps/mobile/src/screens/SafetyAndProfileScreen.tsx`, `apps/api/src/app.ts` (`/v1/hazards`, `/v1/sdg/metrics`)
- Test totals on 2026-12-12: shared 79, API 44, mobile 34, admin 2, all passing.

- BUILT (verified on phone 2026-12-12, typed input): when no bus fits, the voice agent explains why from the network (unverified step-free boarding, a nearby stop that connects, or a stop near the destination) instead of a canned list; it keeps the last turns and the trip in progress so follow-up questions are answered in context; a "Looking into it" bubble with pulsing dots shows while it works. Model answers take 10 to 40 seconds on the team laptop — `packages/shared/src/noRoute.ts`, `apps/api/src/interpret.ts`, `apps/mobile/src/screens/VoiceAssistantScreen.tsx`
- BUILT (API test run locally): deployments can replace the demo admin and driver PINs with `IM_SEED_ADMIN_PIN` / `IM_SEED_DRIVER_PIN` — `apps/api/src/store.ts`

## PARTIAL (exists but incomplete)
- Native speech-to-text: the mic button starts the phone's recogniser (expo-speech-recognition); on a real phone the system mic indicator and listening state appeared. A spoken sentence has not been checked end to end — `apps/mobile/src/screens/VoiceAssistantScreen.tsx`
- Voice agent for blind riders: wake-word matching and web speech recognition exist; native phone speech-to-text is new and only partly checked — `apps/mobile/src/services/wakeWord.ts`, `apps/mobile/src/screens/VoiceAssistantScreen.tsx`
- Voice agent in the app: the app uses its own local keyword flow; it does not yet use the server agent's structured `agent` reply — `apps/mobile/src/screens/VoiceAssistantScreen.tsx`
- Offline mode: city pack and hazard cache with ETag sync, and an outbox in shared code; not tested on a device — `apps/mobile/src/services/packCache.ts`, `packages/shared/src/outbox.ts`
- Live data: positions come from the driver app or the replay script; no agency GPS or GTFS-realtime feed — `apps/api/src/demoReplay.ts`
- Boarding requests: in memory only, lost on server restart — `apps/api/src/app.ts`
- Languages: 56 registered, only 5 reviewed as core; the rest are experimental — `packages/shared/src/languages.ts`
- Affordability: concession fare logic and simulated vouchers only, no real payments — `packages/shared/src/affordability.ts`, `apps/api/src/app.ts`
- Combined profiles: logic and unit tests exist; no combined-profile screen flow checked on a phone — `packages/shared/src/routine.ts`
- Admin site starts on the Addis pilot city before data loads — `apps/admin/src/App.tsx:243`
- Driver tokens: sign-out revokes the token, but the revocation list lives in memory and resets on restart (tokens still expire after 12 hours) — `apps/api/src/app.ts`
- Seeded demo admin accounts use short PINs; change them before deployment — `apps/api/src/store.ts`
- Signing secret: development secret used unless `IM_ADMIN_JWT_SECRET` is set — `apps/api/src/app.ts`

## NOT BUILT
- Signed city packs: packs are served with ETag/304 only, no signature — `apps/api/src/store.ts`, `apps/api/src/app.ts`
- Real-device verification of TalkBack, VoiceOver, GPS and voice input (only a typed question and map were checked on one Android phone)
- Real payments or mobile-money integration — `apps/api/src/app.ts` (`SimulatedProvider`)
- Database storage (state is a JSON file) — `apps/api/src/store.ts`
- Client-side admin routes or URL paths — `apps/admin/src/App.tsx`

- BUILT (device install only, spoken test pending): hands-free voice agent "Unity" — greets, listens, confirms the stop it heard, answers by voice, offers to start the trip, stops on request; wake name heard while the app is open. 26 mobile unit tests pass.
- BUILT (phone test pending): local neural voice service (Kokoro speech, Whisper hearing) in services/voice; speech proxied by the API at /v1/voice/tts; Super Admin voice-provider panel to bring an ElevenLabs or OpenAI key, stored AES-256-GCM encrypted, write-only (API tests 42/42).
- BUILT (verified on phone): location is detected on every launch and whenever the app returns to the front; the city switches to where the rider is and the trip origin defaults to the nearest stop within 3 km.
- BUILT (verified on phone): live GPS follows the rider (high accuracy, updates about every 8 m); blue "You are here" dot with accuracy circle; trip start reads "My location · near <stop>" until the rider picks another start. Permission requests are queued one at a time (a second simultaneous request used to hang location).
- Admin sign-in is a single entry at /admin/login; opening /admin/ without a session redirects there; accepts email and password or user ID and PIN; checked in the browser for the city operator — `apps/admin/src/App.tsx`, `apps/landing/src/AdminLogin.tsx`

## Landing page photo credits
- Sergio Moraga Cruz / Unsplash (man with crutch boarding a bus); Murphy Fang / Unsplash (bus driver); rollz / Pexels (woman in a wheelchair at a bus shelter, Delft); viktor rejent / Unsplash (call button); Jacob Martin / Unsplash (passengers). All under the Unsplash and Pexels free licences.

- Rider privacy and abuse limits (2026-12-11): delete account with password (also removes the row from Postgres), account export endpoint (no in-app button yet), 5 wrong sign-ins lock a phone number for 15 minutes, sign-up throttled per connection, driver sign-out revokes the token (revocation list is in memory) — `apps/api/src/app.ts`, `apps/api/src/__tests__/privacy.test.ts`; plain-language privacy page at `/privacy` — `apps/landing/src/Privacy.tsx`
