import {
  findApproachingBusesForStop,
  findNearbyStops,
  haversineMeters,
  isHeadingTowardTarget,
  planAccessibleTrip,
  type AccessibilityProfile,
  type ApproachingBusNotice,
  type CityPack,
  type EtaEstimate,
  type JourneyPreference,
  type LiveBusMarker,
  type PlannedTrip,
} from '@inclusive-mobility/shared';
import { recordTelemetrySpan } from './telemetry.js';
import {
  defaultOllamaPool,
  type AgentFallbackSignal,
  type OllamaMessage,
  type OllamaPool,
} from './agent/ollamaPool.js';

export const DEFAULT_AGENT_BUDGET_MS = 16_000;
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? 'qwen2.5:7b';

export interface AssistantChatParams {
  pack: CityPack;
  etas: EtaEstimate[];
  liveDrivers: Map<string, LiveBusMarker>;
  message: string;
  profiles: AccessibilityProfile[];
  language: string;
  lat?: number;
  lon?: number;
  traceContext?: { traceId: string; rootSpanId: string };
  pool?: OllamaPool;
  budgetMs?: number;
}

export interface AssistantChatResult {
  reply: string;
  source: 'ollama';
  model: string;
  toolTurns?: number;
  toolNames?: string[];
  plan?: PlannedTrip | null;
  approachingBuses?: ApproachingBusNotice[];
  liveBuses?: LiveBusMarker[];
}

const OLLAMA_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'plan_accessible_trip',
      description:
        'Plan an accessible public transit route between originQuery and destinationQuery in the active city.',
      parameters: {
        type: 'object',
        properties: {
          originQuery: { type: 'string', description: 'Origin stop or area name' },
          destinationQuery: { type: 'string', description: 'Destination stop or area name' },
          preference: {
            type: 'string',
            enum: ['balanced', 'accessibility', 'safety', 'affordability', 'less_walk', 'fastest'],
          },
        },
        required: ['originQuery', 'destinationQuery'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_live_approaching_buses',
      description:
        'Get live GPS buses currently operating in the city, sorted with buses heading toward the rider first, including distanceMeters, speedKmh, and etaMinutes.',
      parameters: {
        type: 'object',
        properties: {
          lat: { type: 'number', description: 'Rider latitude (optional)' },
          lon: { type: 'number', description: 'Rider longitude (optional)' },
          routeCode: { type: 'string', description: 'Optional route code filter' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_nearby_stops',
      description: 'Find nearby transit stops around coordinates.',
      parameters: {
        type: 'object',
        properties: {
          lat: { type: 'number' },
          lon: { type: 'number' },
          radiusMeters: { type: 'number' },
        },
        required: ['lat', 'lon'],
      },
    },
  },
];

function computeLiveBusesForRider(
  liveDrivers: Map<string, LiveBusMarker>,
  cityId: string,
  lat?: number,
  lon?: number,
  routeCode?: string,
): LiveBusMarker[] {
  const hasCoords = typeof lat === 'number' && Number.isFinite(lat) && typeof lon === 'number' && Number.isFinite(lon);
  const filterCode = routeCode?.trim().toLowerCase();
  const list: LiveBusMarker[] = [];

  for (const drv of liveDrivers.values()) {
    if (drv.cityId !== cityId) continue;
    if (filterCode && drv.routeCode.toLowerCase() !== filterCode) continue;
    if (hasCoords) {
      const dist = Math.round(haversineMeters(drv.lat, drv.lon, lat!, lon!));
      const speedMps = Math.max(3, (drv.speedKmh || 20) / 3.6);
      const etaMinutes = Math.max(1, Math.round(dist / speedMps / 60));
      const toward = isHeadingTowardTarget(drv.lat, drv.lon, drv.headingDeg, lat!, lon!);
      list.push({ ...drv, distanceMeters: dist, etaMinutes, headingTowardRider: toward });
    } else {
      list.push(drv);
    }
  }

  return list.sort((a, b) => {
    if (a.headingTowardRider !== b.headingTowardRider) {
      return a.headingTowardRider ? -1 : 1;
    }
    return (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0);
  });
}

export async function runOllamaAssistantChat(
  params: AssistantChatParams,
): Promise<AssistantChatResult | AgentFallbackSignal> {
  const { pack, etas, liveDrivers, message, profiles, language, lat, lon } = params;
  const pool = params.pool ?? defaultOllamaPool;
  const budgetMs = params.budgetMs ?? DEFAULT_AGENT_BUDGET_MS;
  const startedAtMs = Date.now();
  const budgetController = new AbortController();
  const budgetTimer = setTimeout(() => budgetController.abort(), budgetMs);
  const sampleStops = pack.stops
    .filter((s) => s.nameStatus !== 'unknown')
    .slice(0, 10)
    .map((s) => s.name.split('(')[0].trim())
    .join(', ');

  const messages: OllamaMessage[] = [
    {
      role: 'system',
      content: [
        `You are the Inclusive Mobility voice transit assistant for ${pack.city.name} (${pack.city.currency}).`,
        `Active user accessibility profiles: ${profiles.join(', ') || 'voice_first'}. Preferred language code: ${language}.`,
        `Sample known stops: ${sampleStops}.`,
        'Always call tools to get real routes and live GPS bus positions before answering. Never invent bus routes, ETAs, or distances.',
        'Speak warmly, clearly, and concisely for eyes-free audio playback: highlight which bus is heading toward the rider, exact distance in meters, live ETA range/confidence, and any transfer or unaudited-stop safety notes.',
      ].join('\n'),
    },
    { role: 'user', content: message },
  ];

  let lastPlan: PlannedTrip | null = null;
  let lastApproaching: ApproachingBusNotice[] = [];
  let lastLiveBuses: LiveBusMarker[] = [];
  const calledTools: string[] = [];

  try {
    for (let turn = 0; turn < 3; turn++) {
      if (budgetController.signal.aborted) {
        return {
          kind: 'agent_fallback',
          reason: 'budget_exceeded',
          elapsedMs: Date.now() - startedAtMs,
          attemptedNodes: [],
          detail: `Exceeded ${budgetMs}ms execution budget.`,
        };
      }
      const turnRes = await pool.chatWithFailover({
        messages,
        tools: OLLAMA_TOOLS,
        signal: budgetController.signal,
        startedAtMs,
      });
      if (!turnRes.ok) {
        return turnRes.fallback;
      }
      const replyMsg = turnRes.message;
      messages.push(replyMsg);

      const toolCalls = replyMsg.tool_calls ?? [];
      if (toolCalls.length === 0) {
        return {
          reply: replyMsg.content.trim(),
          source: 'ollama',
          model: turnRes.model,
          toolTurns: turn + 1,
          toolNames: calledTools,
          plan: lastPlan,
          approachingBuses: lastApproaching.length > 0 ? lastApproaching : undefined,
          liveBuses: lastLiveBuses.length > 0 ? lastLiveBuses : undefined,
        };
      }

    for (const tc of toolCalls) {
      const fnName = tc.function.name;
      calledTools.push(fnName);
      const toolStartMs = Date.now();
      const rawArgs = tc.function.arguments;
      const args: Record<string, unknown> =
        typeof rawArgs === 'string'
          ? (JSON.parse(rawArgs || '{}') as Record<string, unknown>)
          : (rawArgs ?? {});

      let toolOutput: unknown = {};
      if (fnName === 'plan_accessible_trip') {
        const originQuery = String(args.originQuery ?? '');
        const destinationQuery = String(args.destinationQuery ?? '');
        const preference = (typeof args.preference === 'string'
          ? args.preference
          : 'balanced') as JourneyPreference;
        lastPlan = planAccessibleTrip({
          pack,
          profiles,
          originQuery,
          destinationQuery,
          preference,
        });
        lastApproaching = findApproachingBusesForStop({
          pack,
          originStopId: lastPlan.stops[0]?.id,
          originQuery,
          destinationQuery,
          etas,
          profiles,
          limit: 4,
        });
        const refStop = lastPlan.stops.find((s) => s.lat !== null && s.lon !== null);
        lastLiveBuses = computeLiveBusesForRider(
          liveDrivers,
          pack.city.id,
          refStop?.lat ?? lat,
          refStop?.lon ?? lon,
        );
        toolOutput = {
          plan: {
            kind: lastPlan.kind,
            routeCode: lastPlan.route?.code,
            routeName: lastPlan.route?.name,
            totalFare: lastPlan.totalFare,
            currency: lastPlan.currency ?? pack.city.currency,
            accessibilityStatus: lastPlan.accessibilityStatus,
            guidanceSteps: lastPlan.guidanceSteps,
          },
          approachingBuses: lastApproaching.map((b) => ({
            routeCode: b.route.code,
            etaMinutes: b.etaMinutes,
            passesThroughDestination: b.passesThroughDestination,
            departureGuidance: b.departureGuidance,
          })),
          liveGpsBuses: lastLiveBuses,
        };
      } else if (fnName === 'get_live_approaching_buses') {
        const qLat = typeof args.lat === 'number' ? args.lat : lat;
        const qLon = typeof args.lon === 'number' ? args.lon : lon;
        const routeCode = typeof args.routeCode === 'string' ? args.routeCode : undefined;
        lastLiveBuses = computeLiveBusesForRider(liveDrivers, pack.city.id, qLat, qLon, routeCode);
        toolOutput = { liveGpsBuses: lastLiveBuses };
      } else if (fnName === 'find_nearby_stops') {
        const qLat = Number(args.lat ?? lat ?? 0);
        const qLon = Number(args.lon ?? lon ?? 0);
        const radiusMeters = typeof args.radiusMeters === 'number' ? args.radiusMeters : 800;
        toolOutput = findNearbyStops(pack, qLat, qLon, radiusMeters, 6);
      }

      if (params.traceContext) {
        const toolEndMs = Date.now();
        recordTelemetrySpan({
          traceId: params.traceContext.traceId,
          spanId: `${params.traceContext.rootSpanId.slice(0, 12)}-${calledTools.length}`,
          parentSpanId: params.traceContext.rootSpanId,
          name: `mcp.tool.${fnName}`,
          startTimeMs: toolStartMs,
          endTimeMs: toolEndMs,
          durationMs: toolEndMs - toolStartMs,
          status: 'OK',
          attributes: {
            'tenant.city_id': pack.city.id,
            'tool.name': fnName,
            'llm.model': OLLAMA_MODEL,
          },
        });
      }

      messages.push({
        role: 'tool',
        content: JSON.stringify(toolOutput),
      });
    }
    }

    return {
      kind: 'agent_fallback',
      reason: 'pool_exhausted',
      elapsedMs: Date.now() - startedAtMs,
      attemptedNodes: [],
      detail: 'Reached max tool turns without final assistant message.',
    };
  } finally {
    clearTimeout(budgetTimer);
  }
}
