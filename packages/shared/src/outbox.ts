import { z } from 'zod';
import { HazardReportSchema, StopAccessibilitySchema } from './schemas.js';

export const OutboxMutationTypeSchema = z.enum([
  'hazard_report',
  'stop_audit',
  'crowd_beacon',
  'trip_completed',
]);
export type OutboxMutationType = z.infer<typeof OutboxMutationTypeSchema>;

export const OutboxStatusSchema = z.enum([
  'pending',
  'in_flight',
  'synced',
  'dead_letter',
]);
export type OutboxStatus = z.infer<typeof OutboxStatusSchema>;

export const VersionVectorSchema = z.record(
  z.string().min(1),
  z.number().int().nonnegative(),
);
export type VersionVector = z.infer<typeof VersionVectorSchema>;

export const OfflineHazardPayloadSchema = z.object({
  cityId: z.string().min(1),
  stopId: z.string().optional(),
  category: HazardReportSchema.shape.category,
  description: z.string().min(1),
});

export const OfflineStopAuditPayloadSchema = z.object({
  cityId: z.string().min(1),
  stopId: z.string().min(1),
  accessibility: StopAccessibilitySchema.partial(),
});

export const OutboxMutationSchema = z.object({
  id: z.string().uuid(),
  idempotencyKey: z.string().min(8),
  type: OutboxMutationTypeSchema,
  cityId: z.string().min(1),
  payload: z.record(z.unknown()),
  versionVector: VersionVectorSchema.optional(),
  attempts: z.number().int().nonnegative().default(0),
  maxRetries: z.number().int().positive().default(5),
  status: OutboxStatusSchema.default('pending'),
  nextRetryAtIso: z.string().optional(),
  createdAtIso: z.string(),
  lastError: z.string().optional(),
});
export type OutboxMutation = z.infer<typeof OutboxMutationSchema>;

/**
 * Generates an RFC 4122 v4 UUID using crypto.randomUUID when available.
 */
export function generateOutboxUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  // Fallback for environments without crypto.randomUUID
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Builds a deterministic or unique idempotency key for offline hazards and stop audits.
 */
export function buildIdempotencyKey(
  type: OutboxMutationType,
  cityId: string,
  entityKey: string,
  nonce: string = generateOutboxUuid().slice(0, 8),
): string {
  return `${type}:${cityId}:${entityKey}:${nonce}`;
}

/**
 * Creates a validated store-and-forward outbox item with UUID and explicit idempotency key.
 */
export function createOutboxMutation(params: {
  type: OutboxMutationType;
  cityId: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
  versionVector?: VersionVector;
  maxRetries?: number;
  createdAtIso?: string;
}): OutboxMutation {
  const id = generateOutboxUuid();
  const idempotencyKey =
    params.idempotencyKey?.trim() ||
    buildIdempotencyKey(params.type, params.cityId, id.slice(0, 12), 'v1');

  return OutboxMutationSchema.parse({
    id,
    idempotencyKey,
    type: params.type,
    cityId: params.cityId,
    payload: params.payload,
    versionVector: params.versionVector,
    attempts: 0,
    maxRetries: params.maxRetries ?? 5,
    status: 'pending',
    createdAtIso: params.createdAtIso ?? new Date().toISOString(),
  });
}

/**
 * Enqueues a mutation while deduplicating on explicit idempotencyKey.
 */
export function enqueueOutboxMutation(
  queue: OutboxMutation[],
  item: OutboxMutation,
): OutboxMutation[] {
  const validated = OutboxMutationSchema.parse(item);
  if (queue.some((existing) => existing.idempotencyKey === validated.idempotencyKey)) {
    return queue;
  }
  return [...queue, validated];
}

/**
 * Truncated binary exponential backoff with equal jitter:
 * ceiling = min(capMs, baseMs * 2^min(6, attempts))
 * delay   = ceiling/2 + rand * (ceiling/2)  (prevents thundering herd)
 */
export function computeRetryBackoffMs(
  attempts: number,
  options: {
    baseMs?: number;
    capMs?: number;
    jitter?: boolean;
    randomFn?: () => number;
  } = {},
): number {
  const baseMs = options.baseMs ?? 1000;
  const capMs = options.capMs ?? 60_000;
  const exp = Math.min(6, Math.max(0, attempts));
  const ceiling = Math.min(capMs, baseMs * 2 ** exp);
  if (options.jitter === false) {
    return ceiling;
  }
  const rand = Math.min(1, Math.max(0, (options.randomFn ?? Math.random)()));
  const half = ceiling / 2;
  return Math.round(half + rand * half);
}

export function computeSseReconnectDelayMs(
  attempt: number,
  options: { baseMs?: number; capMs?: number; randomFn?: () => number } = {},
): number {
  return computeRetryBackoffMs(attempt, {
    baseMs: options.baseMs ?? 1000,
    capMs: options.capMs ?? 30_000,
    jitter: true,
    randomFn: options.randomFn,
  });
}

export interface OutboxFlushResult {
  queue: OutboxMutation[];
  syncedCount: number;
  failedCount: number;
  deadLetterCount: number;
}

/**
 * Store-and-forward flush: delivers due pending mutations in order,
 * applies exponential backoff on failure, and dead-letters after maxRetries.
 */
export async function flushOutboxQueue(
  queue: OutboxMutation[],
  sender: (item: OutboxMutation) => Promise<void>,
  nowMs: number = Date.now(),
): Promise<OutboxFlushResult> {
  const nextQueue: OutboxMutation[] = [];
  let syncedCount = 0;
  let failedCount = 0;
  let deadLetterCount = 0;

  for (const item of queue) {
    if (item.status === 'synced') {
      continue;
    }
    if (item.status === 'dead_letter') {
      nextQueue.push(item);
      deadLetterCount++;
      continue;
    }
    if (item.nextRetryAtIso && Date.parse(item.nextRetryAtIso) > nowMs) {
      nextQueue.push(item);
      continue;
    }

    try {
      await sender(item);
      syncedCount++;
    } catch (err) {
      const nextAttempts = item.attempts + 1;
      const exhausted = nextAttempts >= item.maxRetries;
      if (exhausted) {
        deadLetterCount++;
      } else {
        failedCount++;
      }
      nextQueue.push({
        ...item,
        attempts: nextAttempts,
        status: exhausted ? 'dead_letter' : 'pending',
        nextRetryAtIso: exhausted
          ? undefined
          : new Date(nowMs + computeRetryBackoffMs(nextAttempts)).toISOString(),
        lastError: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    queue: nextQueue,
    syncedCount,
    failedCount,
    deadLetterCount,
  };
}

export interface StopAuditSnapshot {
  updatedAtIso: string;
  opdVerified?: boolean;
  versionVector?: VersionVector;
  fields: Record<string, unknown>;
}

export type VectorRelation = 'equal' | 'after' | 'before' | 'concurrent';

/**
 * Compares two strict version vectors across dispersed nodes.
 */
export function compareVersionVectors(
  a: VersionVector = {},
  b: VersionVector = {},
): VectorRelation {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  let aGreater = false;
  let bGreater = false;
  for (const key of keys) {
    const va = a[key] ?? 0;
    const vb = b[key] ?? 0;
    if (va > vb) aGreater = true;
    if (vb > va) bGreater = true;
  }
  if (aGreater && bGreater) return 'concurrent';
  if (aGreater) return 'after';
  if (bGreater) return 'before';
  return 'equal';
}

export function mergeVersionVectors(
  a: VersionVector = {},
  b: VersionVector = {},
): VersionVector {
  const merged: VersionVector = { ...a };
  for (const [nodeId, counter] of Object.entries(b)) {
    merged[nodeId] = Math.max(merged[nodeId] ?? 0, counter);
  }
  return merged;
}

/**
 * Reconciles conflicting offline vs server stop accessibility updates when a device reconnects:
 * 1. OPD-verified state takes precedence over unverified optimistic edits.
 * 2. Strict version vector dominance resolves causal updates deterministically.
 * 3. Concurrent divergences merge fields with deterministic LWW tie-breaking + merged vector.
 */
export function reconcileStopAuditConflict(
  serverState: StopAuditSnapshot,
  localOffline: StopAuditSnapshot,
): StopAuditSnapshot & { winner: 'server' | 'local' | 'merged'; relation: VectorRelation } {
  const mergedVector = mergeVersionVectors(
    serverState.versionVector,
    localOffline.versionVector,
  );
  const relation = compareVersionVectors(
    localOffline.versionVector,
    serverState.versionVector,
  );

  if (serverState.opdVerified && !localOffline.opdVerified) {
    return {
      ...serverState,
      versionVector: mergedVector,
      fields: { ...localOffline.fields, ...serverState.fields },
      winner: 'merged',
      relation,
    };
  }

  if (relation === 'after') {
    return {
      ...localOffline,
      versionVector: mergedVector,
      fields: { ...serverState.fields, ...localOffline.fields },
      winner: 'local',
      relation,
    };
  }
  if (relation === 'before') {
    return {
      ...serverState,
      versionVector: mergedVector,
      fields: { ...localOffline.fields, ...serverState.fields },
      winner: 'server',
      relation,
    };
  }

  // Concurrent or equal -> deterministic LWW tie-breaker
  const serverMs = Date.parse(serverState.updatedAtIso) || 0;
  const localMs = Date.parse(localOffline.updatedAtIso) || 0;
  if (localMs >= serverMs) {
    return {
      ...localOffline,
      versionVector: mergedVector,
      fields: { ...serverState.fields, ...localOffline.fields },
      winner: 'local',
      relation,
    };
  }
  return {
    ...serverState,
    versionVector: mergedVector,
    fields: { ...localOffline.fields, ...serverState.fields },
    winner: 'server',
    relation,
  };
}
