import {
  AgentActionResponseSchema,
  assessRouteAndFleet,
  parseTransitIntent,
  resolveCityDistanceUnit,
  sanitizeAgentOutputForProfile,
  type AccessibilityProfile,
  type AgentActionResponse,
  type CityPack,
} from '@inclusive-mobility/shared';
import { defaultOllamaPool, type OllamaMessage, type OllamaPool } from './ollamaPool.js';
import { buildOpenClawSystemPrompt } from './prompts.js';
import { sanitizeAgentInput } from './sanitizer.js';
import { defaultSessionStore, type EphemeralSessionStore } from './sessionStore.js';
import { createTraceContext, recordTelemetrySpan } from '../telemetry.js';
import {
  executeOpenClawTool,
  type ToolExecutionContext,
  type ToolExecutionResult,
} from './tools/index.js';

export type AgentLoopState = 'PLAN' | 'TOOL_CALL' | 'OBSERVE' | 'SYNTHESIZE' | 'FALLBACK';

export const MAX_AGENT_TURNS = 3;
export const EXECUTOR_BUDGET_MS = 16_000;

export const EXECUTOR_TOOL_SCHEMAS = [
  {
    type: 'function',
    function: {
      name: 'find_accessible_routes',
      description: 'Plan an accessible route respecting step-free (<8% grade) and direct-only constraints.',
      parameters: {
        type: 'object',
        properties: {
          cityId: { type: 'string' },
          originStopId: { type: 'string' },
          destinationQuery: { type: 'string' },
          accessibilityProfile: { type: 'string' },
        },
        required: ['cityId', 'destinationQuery', 'accessibilityProfile'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_approaching_fleet',
      description: 'Get approaching bus count, low-floor verified count, and nearest bus distance/ETA.',
      parameters: {
        type: 'object',
        properties: {
          cityId: { type: 'string' },
          routeIds: { type: 'array', items: { type: 'string' } },
          stopId: { type: 'string' },
          accessibilityProfile: { type: 'string' },
        },
        required: ['cityId', 'stopId', 'accessibilityProfile'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'report_corridor_hazard',
      description: 'Queue a barrier hazard into the offline outbox and flag it in local routing state.',
      parameters: {
        type: 'object',
        properties: {
          cityId: { type: 'string' },
          stopId: { type: 'string' },
          hazardType: { type: 'string' },
          severity: { type: 'string' },
        },
        required: ['cityId', 'stopId', 'hazardType'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'trigger_caregiver_beacon',
      description: 'Generate a time-bounded, PII-free caregiver share token.',
      parameters: {
        type: 'object',
        properties: {
          cityId: { type: 'string' },
          routeId: { type: 'string' },
          currentStopId: { type: 'string' },
          etaMinutes: { type: 'number' },
        },
        required: ['cityId', 'routeId', 'currentStopId', 'etaMinutes'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'resolve_ussd_query',
      description: 'Resolve a 3GPP UCS2-paginated USSD route and fleet query.',
      parameters: {
        type: 'object',
        properties: {
          cityId: { type: 'string' },
          destinationQuery: { type: 'string' },
          page: { type: 'number' },
        },
        required: ['cityId', 'destinationQuery'],
      },
    },
  },
];

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

function parseToolArgs(raw: Record<string, unknown> | string): Record<string, unknown> {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw || '{}');
      return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return raw ?? {};
}

function buildDeterministicFallback(params: {
  pack: CityPack;
  message: string;
  profiles: AccessibilityProfile[];
  toolCtx: ToolExecutionContext;
  toolCallsExecuted: string[];
  startedAtMs: number;
  alertNote?: string;
}): AgentActionResponse {
  const { pack, message, profiles, toolCtx, toolCallsExecuted, startedAtMs, alertNote } = params;
  const parsed = parseTransitIntent(message, pack.city.stopAliases);
  const cityDrivers = Array.from(toolCtx.liveDrivers.values()).filter(
    (d) => d.cityId === pack.city.id,
  );
  const assessment = assessRouteAndFleet({
    pack,
    profiles,
    originQuery: parsed.originQuery ?? '',
    destinationQuery: parsed.destinationQuery ?? '',
    liveDrivers: cityDrivers,
    etas: toolCtx.etasByCity?.get(pack.city.id) ?? [],
  });

  const activeAlerts: string[] = [...(assessment.plan.safetyWarnings ?? [])];
  if (alertNote) activeAlerts.unshift(alertNote);

  return AgentActionResponseSchema.parse({
    spokenSummary: assessment.spokenSummary || assessment.plan.guidanceSteps.join(' '),
    visualCard: {
      title: assessment.plan.route
        ? `Route ${assessment.plan.route.code}`
        : `${pack.city.name} Guidance`,
      subtitle: assessment.plan.guidanceSteps[0] ?? 'Deterministic offline route ready.',
      routeCode: assessment.plan.route?.code,
      accessibilityStatus: assessment.plan.accessibilityStatus,
      distanceUnit: assessment.routine.distanceUnit,
    },
    cognitiveSteps:
      profiles.includes('cognitive') || profiles.includes('simplified')
        ? assessment.cognitiveSteps
        : undefined,
    activeAlerts,
    toolCallsExecuted,
    fallbackTriggered: true,
    latencyMs: Math.max(0, Date.now() - startedAtMs),
  });
}

function synthesizeFromObservations(params: {
  rawContent: string;
  pack: CityPack;
  profiles: AccessibilityProfile[];
  observations: ToolExecutionResult[];
  toolCallsExecuted: string[];
  startedAtMs: number;
  fallbackTriggered: boolean;
}): AgentActionResponse {
  const { rawContent, pack, profiles, observations, toolCallsExecuted, startedAtMs, fallbackTriggered } =
    params;

  // Attempt strict JSON parse if LLM returned structured JSON matching AgentActionResponseSchema
  try {
    const trimmed = rawContent.trim();
    const jsonCandidate = trimmed.startsWith('{')
      ? trimmed
      : trimmed.match(/\{[\s\S]*\}/)?.[0];
    if (jsonCandidate) {
      const parsedJson = JSON.parse(jsonCandidate) as Record<string, unknown>;
      const validated = AgentActionResponseSchema.safeParse({
        ...parsedJson,
        toolCallsExecuted,
        fallbackTriggered,
        latencyMs: Math.max(0, Date.now() - startedAtMs),
      });
      if (validated.success) {
        return validated.data;
      }
    }
  } catch {
    // Fall through to deterministic synthesis from structured tool observations
  }

  const unit = resolveCityDistanceUnit(pack.city);
  let routeCode: string | undefined;
  let accessibilityStatus: string | undefined;
  let cardTitle = `${pack.city.name} Transit`;
  let cardSubtitle = 'Accessible transit guidance ready.';
  const activeAlerts: string[] = [];
  const summaryParts: string[] = [];

  for (const obs of observations) {
    if (!obs.ok) {
      activeAlerts.push(`${obs.tool}: ${obs.message}`);
      continue;
    }
    if (obs.tool === 'find_accessible_routes') {
      routeCode = (obs.data.routeCode as string | null) ?? undefined;
      accessibilityStatus = (obs.data.accessibilityStatus as string | undefined) ?? undefined;
      const steps = (obs.data.guidanceSteps as string[] | undefined) ?? [];
      if (routeCode) {
        cardTitle = `Route ${routeCode}`;
        summaryParts.push(`Take Route ${routeCode} (${obs.data.transferCount ?? 0} transfers).`);
      }
      if (steps[0]) {
        cardSubtitle = steps[0];
      }
    } else if (obs.tool === 'get_approaching_fleet') {
      const count = Number(obs.data.approachingCount ?? 0);
      const nearest = obs.data.nearestBus as
        | { routeCode: string; distanceFormatted: string; etaMinutes: number }
        | null
        | undefined;
      if (nearest) {
        summaryParts.push(
          `${count} bus(es) approaching. Nearest is ${nearest.routeCode}, ${nearest.distanceFormatted} away (${nearest.etaMinutes} min).`,
        );
        cardSubtitle = `Nearest ${nearest.routeCode}: ${nearest.distanceFormatted} (${nearest.etaMinutes} min)`;
      } else {
        summaryParts.push(`${count} bus(es) approaching.`);
      }
    } else if (obs.tool === 'report_corridor_hazard') {
      summaryParts.push(`Barrier flagged (${obs.data.hazardId}).`);
    } else if (obs.tool === 'trigger_caregiver_beacon') {
      summaryParts.push(`Caregiver share beacon created (${obs.data.sharePath}).`);
    } else if (obs.tool === 'resolve_ussd_query') {
      summaryParts.push(String(obs.data.pageText ?? ''));
    }
  }

  const spokenSummary =
    summaryParts.length > 0
      ? summaryParts.join(' ')
      : rawContent.trim() || cardSubtitle;

  return AgentActionResponseSchema.parse({
    spokenSummary,
    visualCard: {
      title: cardTitle,
      subtitle: cardSubtitle,
      routeCode,
      accessibilityStatus,
      distanceUnit: unit,
    },
    cognitiveSteps:
      profiles.includes('cognitive') || profiles.includes('simplified')
        ? summaryParts.slice(0, 4).map((text, idx) => ({
            stepNumber: idx + 1,
            title: `Step ${idx + 1}`,
            instruction: text,
          }))
        : undefined,
    activeAlerts,
    toolCallsExecuted,
    fallbackTriggered,
    latencyMs: Math.max(0, Date.now() - startedAtMs),
  });
}

export interface ExecutorRunResult {
  response: AgentActionResponse;
  stateHistory: AgentLoopState[];
  turnsUsed: number;
  dedupShortCircuited: boolean;
}

export async function runOpenClawAgentLoop(params: {
  pack: CityPack;
  message: string;
  profiles: AccessibilityProfile[];
  language: string;
  toolCtx: ToolExecutionContext;
  pool?: OllamaPool;
  budgetMs?: number;
  sessionId?: string;
  sessionStore?: EphemeralSessionStore;
}): Promise<ExecutorRunResult> {
  const { pack, message, profiles, language } = params;
  const toolCtx: ToolExecutionContext = {
    ...params.toolCtx,
    tenantCityId: params.toolCtx.tenantCityId ?? pack.city.id,
  };
  const pool = params.pool ?? defaultOllamaPool;
  const budgetMs = params.budgetMs ?? EXECUTOR_BUDGET_MS;
  const sessionStore = params.sessionStore ?? defaultSessionStore;
  const startedAtMs = Date.now();
  const budgetController = new AbortController();
  const budgetTimer = setTimeout(() => budgetController.abort(), budgetMs);

  const stateHistory: AgentLoopState[] = [];
  const toolCallsExecuted: string[] = [];
  const observations: ToolExecutionResult[] = [];
  const seenToolKeys = new Set<string>();
  let turnsUsed = 0;
  let dedupShortCircuited = false;

  const activeProfile: AccessibilityProfile = profiles[0] ?? 'voice_first';
  const traceCtx = createTraceContext();
  let lastOllamaNodeId = 'none';
  let fallbackReason = 'none';
  const { sanitizedText } = sanitizeAgentInput(message);
  const existingSession = params.sessionId ? sessionStore.get(params.sessionId) : null;

  const sessionStateNote = existingSession
    ? `\nEphemeral session context (no PII): cityId=${existingSession.cityId}, lastDestinationStopId=${existingSession.lastDestinationStopId ?? 'none'}, activeRouteIds=${existingSession.activeRouteIds.join(',') || 'none'}.`
    : '';

  const messages: OllamaMessage[] = [
    {
      role: 'system',
      content: `${buildOpenClawSystemPrompt({ pack, profiles, language })}${sessionStateNote}`,
    },
    ...(existingSession?.turns.map((t) => ({
      role: t.role as 'user' | 'assistant',
      content: t.text,
    })) ?? []),
    { role: 'user', content: sanitizedText },
  ];

  const finalize = (raw: AgentActionResponse): AgentActionResponse => {
    const clean = sanitizeAgentOutputForProfile({ response: raw, profile: activeProfile });
    const endMs = Date.now();
    recordTelemetrySpan({
      traceId: traceCtx.traceId,
      spanId: traceCtx.rootSpanId,
      name: 'agent.executor',
      startTimeMs: startedAtMs,
      endTimeMs: endMs,
      durationMs: Math.max(0, endMs - startedAtMs),
      status: clean.fallbackTriggered ? 'ERROR' : 'OK',
      attributes: {
        'tenant.city_id': pack.city.id,
        'accessibility_profile': activeProfile,
        'agent.turn_count': turnsUsed,
        'agent.tools_called': toolCallsExecuted.join(','),
        'agent.fallback_triggered': clean.fallbackTriggered,
        'agent.fallback_reason': fallbackReason,
        'ollama.node_id': lastOllamaNodeId,
      },
    });
    if (params.sessionId) {
      const routeIds = clean.visualCard.routeCode
        ? pack.routes.filter((r) => r.code === clean.visualCard.routeCode).map((r) => r.id)
        : undefined;
      sessionStore.upsert({
        sessionId: params.sessionId,
        cityId: pack.city.id,
        activeRouteIds: routeIds,
        accessibilityProfile: activeProfile,
        appendTurns: [
          { role: 'user', text: sanitizedText },
          { role: 'assistant', text: clean.spokenSummary || clean.visualCard.subtitle },
        ],
      });
    }
    return clean;
  };

  try {
    for (let turn = 0; turn < MAX_AGENT_TURNS; turn += 1) {
      turnsUsed = turn + 1;
      stateHistory.push('PLAN');

      const llmStartMs = Date.now();
      const turnRes = await pool.chatWithFailover({
        messages,
        tools: EXECUTOR_TOOL_SCHEMAS,
        signal: budgetController.signal,
        startedAtMs,
      });
      const llmEndMs = Date.now();

      if (turnRes.ok) {
        lastOllamaNodeId = turnRes.nodeUrl;
      } else {
        fallbackReason = turnRes.fallback.reason;
      }

      recordTelemetrySpan({
        traceId: traceCtx.traceId,
        spanId: `${traceCtx.rootSpanId.slice(0, 12)}-llm-${turnsUsed}`,
        parentSpanId: traceCtx.rootSpanId,
        name: 'ollama.chat',
        startTimeMs: llmStartMs,
        endTimeMs: llmEndMs,
        durationMs: Math.max(0, llmEndMs - llmStartMs),
        status: turnRes.ok ? 'OK' : 'ERROR',
        attributes: {
          'tenant.city_id': pack.city.id,
          'accessibility_profile': activeProfile,
          'agent.turn_count': turnsUsed,
          'agent.tools_called': toolCallsExecuted.join(','),
          'agent.fallback_triggered': !turnRes.ok,
          'agent.fallback_reason': turnRes.ok ? 'none' : turnRes.fallback.reason,
          'ollama.node_id': turnRes.ok ? turnRes.nodeUrl : 'none',
        },
      });

      if (!turnRes.ok) {
        stateHistory.push('FALLBACK');
        const response =
          observations.length > 0
            ? synthesizeFromObservations({
                rawContent: '',
                pack,
                profiles,
                observations,
                toolCallsExecuted,
                startedAtMs,
                fallbackTriggered: true,
              })
            : buildDeterministicFallback({
                pack,
                message,
                profiles,
                toolCtx,
                toolCallsExecuted,
                startedAtMs,
                alertNote: turnRes.fallback.detail,
              });
        return { response: finalize(response), stateHistory, turnsUsed, dedupShortCircuited };
      }

      const replyMsg = turnRes.message;
      messages.push(replyMsg);
      const toolCalls = replyMsg.tool_calls ?? [];

      if (toolCalls.length === 0) {
        stateHistory.push('SYNTHESIZE');
        const response = synthesizeFromObservations({
          rawContent: replyMsg.content,
          pack,
          profiles,
          observations,
          toolCallsExecuted,
          startedAtMs,
          fallbackTriggered: false,
        });
        return { response: finalize(response), stateHistory, turnsUsed, dedupShortCircuited };
      }

      for (const tc of toolCalls) {
        const fnName = tc.function.name;
        const normalizedArgs = parseToolArgs(tc.function.arguments);
        const dedupKey = `${fnName}:${stableStringify(normalizedArgs)}`;

        if (seenToolKeys.has(dedupKey)) {
          dedupShortCircuited = true;
          stateHistory.push('SYNTHESIZE');
          const response = synthesizeFromObservations({
            rawContent: replyMsg.content,
            pack,
            profiles,
            observations,
            toolCallsExecuted,
            startedAtMs,
            fallbackTriggered: false,
          });
          return { response: finalize(response), stateHistory, turnsUsed, dedupShortCircuited };
        }
        seenToolKeys.add(dedupKey);

        stateHistory.push('TOOL_CALL');
        const toolStartMs = Date.now();
        const result = executeOpenClawTool(fnName, normalizedArgs, toolCtx);
        const toolEndMs = Date.now();
        toolCallsExecuted.push(fnName);

        recordTelemetrySpan({
          traceId: traceCtx.traceId,
          spanId: `${traceCtx.rootSpanId.slice(0, 12)}-tool-${toolCallsExecuted.length}`,
          parentSpanId: traceCtx.rootSpanId,
          name: `mcp.tool.${fnName}`,
          startTimeMs: toolStartMs,
          endTimeMs: toolEndMs,
          durationMs: Math.max(0, toolEndMs - toolStartMs),
          status: result.ok ? 'OK' : 'ERROR',
          attributes: {
            'tenant.city_id': pack.city.id,
            'accessibility_profile': activeProfile,
            'agent.turn_count': turnsUsed,
            'agent.tools_called': toolCallsExecuted.join(','),
            'agent.fallback_triggered': false,
            'agent.fallback_reason': 'none',
            'ollama.node_id': lastOllamaNodeId,
            'tool.ok': result.ok,
          },
        });

        stateHistory.push('OBSERVE');
        observations.push(result);
        messages.push({
          role: 'tool',
          content: JSON.stringify(result),
        });
      }
    }

    // Hard 3-turn cap reached without final answer: force synthesis if observations exist, else fallback
    if (observations.length > 0) {
      stateHistory.push('SYNTHESIZE');
      const response = synthesizeFromObservations({
        rawContent: '',
        pack,
        profiles,
        observations,
        toolCallsExecuted,
        startedAtMs,
        fallbackTriggered: false,
      });
      return { response: finalize(response), stateHistory, turnsUsed, dedupShortCircuited };
    }

    stateHistory.push('FALLBACK');
    const response = buildDeterministicFallback({
      pack,
      message,
      profiles,
      toolCtx,
      toolCallsExecuted,
      startedAtMs,
    });
    return { response: finalize(response), stateHistory, turnsUsed, dedupShortCircuited };
  } finally {
    clearTimeout(budgetTimer);
  }
}
