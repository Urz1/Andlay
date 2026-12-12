<div align="center">

# Andlay

**Say where you're going. The bus finds you.**

A voice-first transit companion for riders who are blind, low-vision, deaf, hard of hearing, wheelchair users, older or cognitively impaired. Built for the WFEO World Engineering Day Hackathon, Challenge 1: Inclusive Mobility.

<img src="docs/screenshots/web-landing-hero.png" alt="Andlay landing page" width="860">

</div>

## The idea

- **Amina is blind.** She speaks a destination. The voice agent (Unity) plans the trip, finds the bus, and tells her when to get off.
- **Daniel uses a wheelchair.** He sees only buses with a ramp or low floor. One button tells the approaching driver he is waiting. The driver confirms, and Daniel sees it.
- **Any country.** The hierarchy is UN, then countries, then cities and regions, then drivers and buses. A new city is added through the admin site, not by changing code.

## The rider app

<table>
<tr>
<td align="center"><img src="docs/screenshots/mobile-assistant-empty.png" width="220"><br><sub>Unity, the voice agent</sub></td>
<td align="center"><img src="docs/screenshots/mobile-assistant-trip.png" width="220"><br><sub>Ask in plain words, get a route</sub></td>
<td align="center"><img src="docs/screenshots/mobile-plan-map.png" width="220"><br><sub>Plan and map</sub></td>
</tr>
<tr>
<td align="center"><img src="docs/screenshots/mobile-live-trip.png" width="220"><br><sub>Live Trip with spoken alerts</sub></td>
<td align="center"><img src="docs/screenshots/mobile-languages.png" width="220"><br><sub>56 languages</sub></td>
<td align="center"><img src="docs/screenshots/web-landing-mobile.png" width="220"><br><sub>The site on a phone</sub></td>
</tr>
</table>

Unity understands free requests such as "I want to go to Megenagna", "notify me when we get close", "there is a broken ramp here" or "tell my sister where I am". It can plan a trip, start Live Trip, call the driver for a ramp, report a barrier, share the trip with a caregiver and switch language.

## The admin site

A separate governance site with a role per level: UN super admin, country admin, region admin, city operator and OPD auditor. Only an OPD auditor (or super admin) can mark a vehicle's accessibility as verified.

<table>
<tr>
<td><img src="docs/screenshots/web-admin-dashboard.png" alt="Admin dashboard"></td>
<td><img src="docs/screenshots/web-admin-login.png" alt="Admin sign in"></td>
</tr>
</table>

## What is built

Only items with tests or checks behind them. The full list, with file pointers, is in [docs/facts.md](docs/facts.md).

- Live bus search with distance and ETA. Step-free riders never get a bus without a ramp or low floor.
- Notify-driver button with driver acknowledgement and rider confirmation.
- Voice agent with a language-model interpreter and a rule-based fallback; MCP server sharing the same tools.
- Journey planner scored by accessibility, safety, fare, walking, transfers and time, with plain-language reasons.
- Five accessibility profiles (voice-first, visual and haptic, step-free, cognitive, simplified) and a USSD fallback for feature phones.
- 56 languages in the registry, 5 of them reviewed as core. The rest of the interface is machine-translated at run time.
- Rider-reported barriers, queued offline and verified by an OPD auditor.
- Driver app with sign-in, live position broadcast and boarding-request acknowledgement.
- Admin hierarchy, signed driver sessions, login lockout, signed policy manifests, Postgres storage when `DB_URL` is set.
- Android release build installed and run on a real phone.
- Tests: shared 79, API 44, mobile 34, admin 2, all passing.

## Architecture

| Path | What it is |
|---|---|
| `apps/mobile` | Expo / React Native rider and driver app |
| `apps/api` | Node and TypeScript API, agent, MCP server |
| `apps/admin` | Vite and React governance site |
| `apps/landing` | Public landing site |
| `packages/shared` | Schemas, routing engine, intent parser, i18n, USSD, profiles |
| `services/voice` | Local natural voice (speech out) and speech-to-text service |
| `data/packs` | City packs (GTFS-derived) |
| `integrations/openclaw` | Optional skill using the MCP tools |

## Run it

```bash
pnpm install
pnpm build
pnpm test
```

Start the API, voice service, driver replay and phone port forwarding together:

```bash
scripts/demo-up.sh replay
```

Or run pieces on their own:

```bash
pnpm dev:api
pnpm dev:admin
pnpm dev:mobile
```

The voice agent's language model runs through a local Ollama install (`OLLAMA_URL`, `OLLAMA_MODEL`). Without it, rules answer instead. Deployment (Render for the API, Netlify for the site) is in [docs/DEPLOY.md](docs/DEPLOY.md). Set `IM_ADMIN_JWT_SECRET` and `IM_SECRETS_KEY` before any real deployment.

## Demo logins (seeded local data only)

| Who | ID | PIN |
|---|---|---|
| UN super admin | `UN-SUPER-01` | `9999` |
| Country admin (Ethiopia / US) | `ET-ADMIN-01` / `US-ADMIN-01` | `4321` |
| Region admin | `ET-AA-ADMIN-01` / `US-OR-ADMIN-01` | `4321` |
| OPD auditor | `ET-OPD-01` | `4321` |
| Drivers | `DEMO-ADDIS-01`, `DEMO-PDX-01`, `DEMO-KGL-01` | `1234` |

These are short demo PINs. A deployment replaces them with `IM_SEED_ADMIN_PIN` and `IM_SEED_DRIVER_PIN` (see [docs/DEPLOY.md](docs/DEPLOY.md)).

## Pilot data

Addis Ababa, Kigali and Helsinki are pilot data sets, not the scope.

- **Addis Ababa:** 78 routes, 798 stops. Source: AddisMapTransit GTFS (OpenStreetMap contributors, ODbL). 0 stops audited so far.
- **Kigali:** 55 routes, 2,607 stops. A 2019 historical collection; license not verified for redistribution.
- **Helsinki:** 60 central routes, 927 stops. Source: HSL, CC BY 4.0.

## Honest limitations

- No live agency GPS or GTFS-realtime feed. Live positions come from the driver app or the replay script.
- Accessibility field audits are pending for Addis and Kigali; stops stay "unaudited" until verified on the ground.
- Interface translations beyond the 5 core languages are machine-made and not reviewed by native speakers.
- The language model, natural voice and run-time translation run on a local machine. A cloud deployment falls back to rules and the phone's own voice.
- Spoken input and TalkBack traversal have not been fully checked end to end on a device.
- Boarding requests are held in memory and are lost on a server restart.
- Fares and vouchers are simulated. No real payments.

## UN SDG alignment

SDG 11 (target 11.2) accessible public transport. SDG 10 (target 10.2) inclusion through profiles, languages and a feature-phone fallback. SDG 4 and 8 safe commutes to school and work. SDG 5 and 9 stop safety, caregiver sharing and verified barrier reports.

More: [technical design](docs/TECHNICAL_DESIGN.md) · [feasibility study](docs/FEASIBILITY_STUDY.md) · [demo script](docs/demo-script.md) · [research notes](docs/research)
