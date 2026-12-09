---
name: inclusive-mobility
description: Plan accessible public transit trips, check real-time approaching buses (distance, headingTowardRider, live ETA), find nearby wheelchair-accessible stops, and report barrier hazards via the Inclusive Mobility API and MCP server.
---

# Inclusive Mobility — OpenClaw Skill

Use this skill when the user asks to plan an accessible bus/LRT trip, find which live buses are currently heading toward them, locate nearby step-free stops, or report an accessibility barrier.

## Available MCP Tools

When the `inclusive-mobility` MCP server (`apps/api/dist/mcp.js`) is connected, call these tools directly:

1. `list_cities` — Discover supported transit cities (`addis-central-spine`, `kigali`, `nairobi`, etc.) with currency and stop/route counts.
2. `plan_accessible_trip` — Plan a trip with `cityId`, `originQuery`, `destinationQuery`, `profiles` (`voice_first`, `visual_haptic`, `step_free`, `simplified`), and `preference` (`balanced`, `accessibility`, `safety`, `affordability`, `less_walk`, `fastest`).
3. `get_live_approaching_buses` — Check live driver GPS positions (`cityId`, `lat`, `lon`, optional `routeCode`), sorted with `headingTowardRider: true` first, returning exact `distanceMeters` and `etaMinutes`.
4. `find_nearby_stops` — Find stops within `radiusMeters` of `(lat, lon)` with wheelchair boarding status.
5. `report_accessibility_hazard` — Submit a barrier (`broken_ramp`, `degraded_tactile`, `missing_lighting`, `dangerous_crossing`, `missing_sidewalk`, `unsafe_transfer`, `overcrowding`, `driver_refusal`) for OPD verification.

## Guided Rider Workflow (for Blind / Visually Impaired Users)

1. Confirm or infer `cityId` via `list_cities` (default `addis-central-spine` or user's city).
2. Call `plan_accessible_trip` with `profiles: ["voice_first"]` (add `"step_free"` if wheelchair/step-free access is requested) to get the exact boarding stop, route code(s), and destination path.
3. Using the origin stop coordinates `(lat, lon)` and planned route code(s), call `get_live_approaching_buses` to filter for buses with `headingTowardRider === true` that match the user's route.
4. Give a concise, spoken-friendly answer:
   - Which bus route to board and its destination headsign
   - Exact distance in meters and live ETA in minutes
   - Any transfer or unaudited-stop safety warnings

## Setup in OpenClaw

1. Build the API/MCP server: `pnpm --filter @inclusive-mobility/api build`
2. Ensure the Inclusive Mobility API is running (`pnpm dev:api`, default `http://localhost:4000`).
3. Copy `integrations/openclaw/inclusive-mobility` into `~/.openclaw/skills/inclusive-mobility` and add `integrations/openclaw/openclaw.mcp.json` to your OpenClaw MCP configuration.
