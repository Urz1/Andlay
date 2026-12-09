---
name: inclusive-mobility
description: Plan accessible public transit trips, check real-time approaching buses (distance, headingTowardRider, live ETA), find nearby wheelchair-accessible stops, and report barrier hazards via the Inclusive Mobility API and MCP server.
---

# Inclusive Mobility — OpenClaw Skill

Use this skill when the user asks to plan an accessible bus/LRT trip, find which live buses are currently heading toward them, locate nearby step-free stops, or report an accessibility barrier.

## Available MCP Tools

These are the same tools the in-app Ollama agent uses (one shared registry, `AGENT_TOOL_DEFINITIONS`). Every call needs a `cityId` from `list_cities`; pass the rider's `lat`/`lon` when you have a GPS fix and `profiles` (`voice_first`, `visual_haptic`, `step_free`, `cognitive`, `simplified`) so results fit the rider. Results are `{ ok: true, data }` or `{ ok: false, error, message }`; read the message and correct yourself.

1. `list_cities` — Discover supported cities with country, currency and stop/route counts.
2. `find_accessible_routes` — `destinationQuery` (+ optional `originQuery`). Returns route code, fare, accessibility status and guidance steps.
3. `get_approaching_fleet` — Live buses heading to the rider: `approachingCount`, `nearestBus` (`distanceFormatted`, `etaMinutes`, `stepFree`, `accessibilitySource` of `verified` / `operator_declared` / `driver_declared`). With the `step_free` profile, buses without a ramp or low floor are excluded.
4. `find_nearby_stops` — Closest stops with wheelchair-boarding audit status.
5. `report_corridor_hazard` — `stopId` + `hazardType` (`broken_ramp`, `degraded_tactile`, `missing_lighting`, `dangerous_crossing`, `missing_sidewalk`, `unsafe_transfer`, `overcrowding`, `driver_refusal`).
6. `trigger_caregiver_beacon` — One-hour, personal-data-free trip share link.
7. `resolve_ussd_query` — Short paginated text answer for feature phones.

## Guided Rider Workflow (for Blind / Visually Impaired Users)

1. Pick the `cityId` from `list_cities` (or the rider's city).
2. Call `find_accessible_routes` with the spoken destination (add the `step_free` profile for wheelchair users).
3. Call `get_approaching_fleet` with the rider's GPS to see which live bus is heading toward them.
4. Give a concise, spoken-friendly answer: which bus, exact distance and ETA, whether it is verified step-free, and any unaudited-stop warning. Never invent numbers; use only tool results.

## Setup in OpenClaw

1. Build the API/MCP server: `pnpm --filter @inclusive-mobility/api build`
2. Ensure the Inclusive Mobility API is running (`pnpm dev:api`, default `http://localhost:4000`).
3. Copy `integrations/openclaw/inclusive-mobility` into `~/.openclaw/skills/inclusive-mobility` and add `integrations/openclaw/openclaw.mcp.json` to your OpenClaw MCP configuration.
