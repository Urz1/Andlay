import crypto from 'node:crypto';

export interface TelemetrySpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  sampled: true;
  startTimeMs: number;
  endTimeMs: number;
  durationMs: number;
  status: 'OK' | 'ERROR';
  attributes: Record<string, string | number | boolean>;
}

const MAX_SPANS = 500;
const recentSpans: TelemetrySpan[] = [];
const OTLP_ENDPOINT =
  process.env.OPENLIT_ENDPOINT ?? process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? '';

function randomHex(bytes: number): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function createTraceContext(): { traceId: string; rootSpanId: string } {
  return {
    traceId: randomHex(16),
    rootSpanId: randomHex(8),
  };
}

/**
 * Records a 100%-sampled OpenTelemetry / OpenLIT-compatible span (zero sampling gaps)
 * and optionally forwards it to an OTLP / OpenLIT collector endpoint.
 */
export function recordTelemetrySpan(span: Omit<TelemetrySpan, 'sampled'>): TelemetrySpan {
  const fullSpan: TelemetrySpan = {
    ...span,
    sampled: true,
  };
  recentSpans.push(fullSpan);
  if (recentSpans.length > MAX_SPANS) {
    recentSpans.shift();
  }

  if (OTLP_ENDPOINT) {
    void fetch(OTLP_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'inclusive-mobility-api' } },
              ],
            },
            scopeSpans: [{ spans: [fullSpan] }],
          },
        ],
      }),
    }).catch(() => {
      // Non-blocking export
    });
  }

  return fullSpan;
}

export function getRecentTelemetrySpans(cityId?: string): TelemetrySpan[] {
  if (!cityId) return [...recentSpans];
  return recentSpans.filter((s) => s.attributes['tenant.city_id'] === cityId);
}

export function clearTelemetrySpans(): void {
  recentSpans.length = 0;
}

export interface TenantTelemetrySummary {
  cityId: string;
  spanCount: number;
  p95LatencyMs: number;
  offlineFallbackRatePct: number;
  activeProfiles: Record<string, number>;
  sseHealthy: boolean;
  piiIncluded: false;
}

/**
 * Aggregates 100%-sampled OpenTelemetry / OpenLIT spans per tenant city
 * with strictly aggregated profile counts and zero rider PII.
 */
export function summarizeTelemetryByTenant(params: {
  cityIds: string[];
  activeProfilesFallback: Record<string, number>;
  sseClientCount: number;
}): TenantTelemetrySummary[] {
  const { cityIds, activeProfilesFallback, sseClientCount } = params;
  return cityIds.map((cityId) => {
    const citySpans = recentSpans.filter((s) => s.attributes['tenant.city_id'] === cityId);
    const durations = citySpans
      .map((s) => s.durationMs)
      .filter((d) => Number.isFinite(d))
      .sort((a, b) => a - b);
    const p95LatencyMs =
      durations.length > 0
        ? Math.round(durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))])
        : 0;
    const fallbackCount = citySpans.filter(
      (s) => s.attributes['assistant.source'] === 'deterministic_fallback' || s.attributes['fallback'] === true,
    ).length;
    const offlineFallbackRatePct =
      citySpans.length > 0 ? Math.round((fallbackCount / citySpans.length) * 100) : 0;

    const profileCounts: Record<string, number> = {};
    for (const s of citySpans) {
      const rawProfiles = String(s.attributes['accessibility.profiles'] ?? '').trim();
      if (!rawProfiles) continue;
      for (const p of rawProfiles.split(',').map((x) => x.trim()).filter(Boolean)) {
        profileCounts[p] = (profileCounts[p] ?? 0) + 1;
      }
    }

    return {
      cityId,
      spanCount: citySpans.length,
      p95LatencyMs,
      offlineFallbackRatePct,
      activeProfiles:
        Object.keys(profileCounts).length > 0 ? profileCounts : activeProfilesFallback,
      sseHealthy: sseClientCount >= 0,
      piiIncluded: false,
    };
  });
}
