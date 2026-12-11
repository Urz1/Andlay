# Andlay (Inclusive Mobility) — a global, voice-first transit companion

Built for the **World Engineering Day Hackathon (Challenge 1: Inclusive Mobility)**. It helps blind, low-vision, deaf, hard-of-hearing, wheelchair, cognitively impaired and older riders find a bus that works for them, anywhere. Ethiopia, Rwanda, Finland and the US are pilot data sets, not the scope: a new country, region or city is added through the admin site, not by changing code.

## How it works
- **Riders** install the mobile app. It finds their country and city from GPS, listens for a wake word, and answers "which bus goes to X?" with live buses heading their way, their distance and ETA. Wheelchair riders only see buses whose registered vehicle has a ramp or low floor, and one tap tells the approaching driver they are waiting. The driver confirms, and the rider sees it. Profiles can be combined (for example blind + wheelchair).
- **Drivers** sign in with an ID and PIN, pick up their assigned vehicle and route, broadcast live position, and acknowledge boarding requests. Driver calls carry a signed session token.
- **Governance** is a separate admin website with a hierarchy: UN-level super admin registers countries; a country admin creates regions/states/cities following that country's own classification; a region or city operator registers vehicles and drivers and assigns routes; an OPD auditor (Organization of Persons with Disabilities) is the only role that can mark a vehicle's accessibility as verified.
- **Voice agent** runs on free, open-source models through Ollama. One tool registry and one agent loop serve the app's chat, the HTTP tool endpoint and an MCP server (so OpenClaw can be used as an optional external client). If Ollama is down, a deterministic fallback answers instead.

## UN SDG Alignment
- **SDG 11 (Target 11.2)**: accessible public transport discovery, ETAs, stop and vehicle accessibility audits.
- **SDG 10 (Target 10.2)**: adaptive accessibility profiles, offline caching, multiple languages, and a USSD feature-phone fallback. Concession fares and vouchers address affordability.
- **SDG 4 & SDG 8**: safe school/work commute planning and student mobility vouchers.
- **SDG 5 & SDG 9**: stop safety ratings, caregiver trip sharing, and closed-loop barrier reporting verified by OPDs.

## Monorepo Structure
- `packages/shared` — Zod schemas, routing engine, i18n, intent parser, concession fares, routine/profile logic, outbox, USSD paging and country detection (`worldLocation`).
- `apps/api` — plain `node:http` TypeScript API: city packs, governance hierarchy, vehicle registry, live drivers, boarding requests, the agent (`/v1/assistant/chat`, `/v1/agent/tools`) and the MCP server. State is a JSON file (`data/state.json`).
- `apps/admin` — Vite + React governance site with role-based login and views per level.
- `apps/mobile` — Expo / React Native app (also runs on web).
- `integrations/openclaw` — optional OpenClaw skill that uses the MCP tools.
- `scripts/import-gtfs.mjs` — GTFS + field-audit CSV importer for adding a city's data.

## Pilot data (examples, not scope)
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

## Demo logins (local data only)
| Who | ID | PIN |
|---|---|---|
| UN super admin | `UN-SUPER-01` | `9999` |
| Country admin (Ethiopia / US) | `ET-ADMIN-01` / `US-ADMIN-01` | `4321` |
| Region admin | `ET-AA-ADMIN-01` / `US-OR-ADMIN-01` | `4321` |
| OPD auditor | `ET-OPD-01` | `4321` |
| Drivers | `DEMO-ADDIS-01`, `DEMO-PDX-01`, `DEMO-KGL-01` | `1234` |

Run `pnpm demo:replay` to stream a driver along a real route. It signs in as a demo driver first (set `DEMO_DRIVER_PIN` if the PIN differs).

## Configuration
Set `IM_ADMIN_JWT_SECRET` (and `IM_ADMIN_STRICT_JWT=1` or `NODE_ENV=production`) before any real deployment; otherwise the API uses a development secret. Ollama: `OLLAMA_URL` or `OLLAMA_POOL_URLS`, `OLLAMA_MODEL`. Other variables are read in `apps/api/src`.

## Known limitations
- **No live agency GPS / GTFS-RT feeds:** `supportsLiveGtfsRt` is `false` across all packs. Addis and Kigali schedules/headways are static or synthetic estimates (`dataSource: "scheduled_estimate"` or `"simulated"`), never labelled `"Live"`.
- **Accessibility field audits pending:** Addis (`798` stops) and Kigali (`2,607` stops) have `0` GTFS accessibility fields and remain `'unaudited'`. Helsinki imports agency `wheelchair_boarding` declarations (`audited: false`, `opdVerified: false`) until verified on the ground.
- **Kigali dataset age & licensing:** `kigali-dry-gtfs` is a 2019 historical collection (`67.1%` stops named `"Unknown"`) without an explicit `LICENSE` file in the DT4A repository.
- **Physical device & native build unverified:** Verified in builds, unit/API tests, and headless browser runs on earlier milestones, but TalkBack/VoiceOver focus traversal, outdoor GPS geofencing, and `expo prebuild` compilation of `AudioFocusModule.kt` have not yet been tested on physical Android/iOS hardware.
- **Speech, payments & storage:** Voice input uses the Web Speech API on web; native speech-to-text on phones is not built yet. Intent matching is keyword-based (`parseTransitIntent`) with the Ollama agent on top; vouchers use `SimulatedProvider` (**Simulated payments** only; no live Telebirr or bank transfers); `apps/api` persists mutable state to `data/state.json` rather than PostgreSQL/PostGIS.

- **Boarding requests are in memory** and are lost on a server restart (they expire after 15 minutes anyway). Driver session tokens last 12 hours and cannot be revoked earlier.
- **Admin site** still opens on the Addis pilot city before data loads, and one layout-shift check in the admin visual tests fails.
