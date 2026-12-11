export type TelemetryEventKind =
  | 'routing_latency'
  | 'wake_word'
  | 'speech_preempt'
  | 'gps_snap';

export interface FieldTelemetryEvent {
  kind: TelemetryEventKind;
  durationMs?: number;
  meta?: Record<string, string | number | boolean>;
  createdAtIso: string;
}

export const MAX_TELEMETRY_BUFFER = 50;
export const TELEMETRY_BATCH_THRESHOLD = 10;

/**
 * Lightweight, offline-safe batched telemetry collector for field trials.
 * Caps buffer size to prevent unbounded memory growth and silently preserves
 * unsent events on transient network failures.
 */
export class FieldTelemetryBatcher {
  private buffer: FieldTelemetryEvent[] = [];
  private activeFlush: Promise<{ sent: number; ok: boolean }> | null = null;

  constructor(
    private readonly getEndpoint: () => string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  record(
    event: Omit<FieldTelemetryEvent, 'createdAtIso'> & { createdAtIso?: string },
  ): void {
    const entry: FieldTelemetryEvent = {
      ...event,
      createdAtIso: event.createdAtIso ?? new Date().toISOString(),
    };
    this.buffer.push(entry);
    if (this.buffer.length > MAX_TELEMETRY_BUFFER) {
      this.buffer = this.buffer.slice(this.buffer.length - MAX_TELEMETRY_BUFFER);
    }
    if (this.buffer.length >= TELEMETRY_BATCH_THRESHOLD && !this.activeFlush) {
      void this.flush();
    }
  }

  getBufferedCount(): number {
    return this.buffer.length;
  }

  async flush(): Promise<{ sent: number; ok: boolean }> {
    if (this.activeFlush) {
      await this.activeFlush;
    }
    if (this.buffer.length === 0) {
      return { sent: 0, ok: true };
    }
    const runFlush = async (): Promise<{ sent: number; ok: boolean }> => {
      const batch = this.buffer.slice();
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        const res = await this.fetchFn(this.getEndpoint(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ events: batch }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          this.buffer = this.buffer.slice(batch.length);
          return { sent: batch.length, ok: true };
        }
        return { sent: 0, ok: false };
      } catch {
        return { sent: 0, ok: false };
      } finally {
        this.activeFlush = null;
      }
    };
    this.activeFlush = runFlush();
    return this.activeFlush;
  }
}

const DEFAULT_API_BASE =
  (
    globalThis as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.EXPO_PUBLIC_API_BASE_URL || 'http://localhost:4061';

export const fieldTelemetry = new FieldTelemetryBatcher(
  () => `${DEFAULT_API_BASE}/v1/telemetry/batch`,
);
