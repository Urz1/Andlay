import type { AccessibilityProfile } from '@inclusive-mobility/shared';

export interface EphemeralSessionTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface EphemeralAgentSession {
  sessionId: string;
  cityId: string;
  lastDestinationStopId?: string;
  activeRouteIds: string[];
  accessibilityProfile: AccessibilityProfile;
  turns: EphemeralSessionTurn[];
  lastAccessedAtMs: number;
}

export const DEFAULT_SESSION_TTL_MS = 15 * 60_000;
export const MAX_PRIOR_TURNS = 4;

/**
 * Bounded, in-memory TTL session store holding strictly structured transit state
 * (zero user names, phone numbers, or home addresses).
 */
export class EphemeralSessionStore {
  private readonly sessions = new Map<string, EphemeralAgentSession>();
  private readonly ttlMs: number;
  private readonly maxTurns: number;

  constructor(options: { ttlMs?: number; maxTurns?: number } = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_SESSION_TTL_MS;
    this.maxTurns = options.maxTurns ?? MAX_PRIOR_TURNS;
  }

  private pruneExpired(nowMs: number): void {
    for (const [id, sess] of this.sessions.entries()) {
      if (nowMs - sess.lastAccessedAtMs > this.ttlMs) {
        this.sessions.delete(id);
      }
    }
  }

  get(sessionId: string, nowMs: number = Date.now()): EphemeralAgentSession | null {
    this.pruneExpired(nowMs);
    const sess = this.sessions.get(sessionId);
    if (!sess) return null;
    sess.lastAccessedAtMs = nowMs;
    return {
      ...sess,
      activeRouteIds: [...sess.activeRouteIds],
      turns: sess.turns.map((t) => ({ ...t })),
    };
  }

  upsert(
    params: {
      sessionId: string;
      cityId: string;
      lastDestinationStopId?: string;
      activeRouteIds?: string[];
      accessibilityProfile: AccessibilityProfile;
      appendTurns?: EphemeralSessionTurn[];
    },
    nowMs: number = Date.now(),
  ): EphemeralAgentSession {
    this.pruneExpired(nowMs);
    const existing = this.sessions.get(params.sessionId);
    const mergedTurns = [
      ...(existing?.turns ?? []),
      ...(params.appendTurns ?? []),
    ].slice(-this.maxTurns);

    const next: EphemeralAgentSession = {
      sessionId: params.sessionId,
      cityId: params.cityId,
      lastDestinationStopId:
        params.lastDestinationStopId ?? existing?.lastDestinationStopId,
      activeRouteIds:
        params.activeRouteIds && params.activeRouteIds.length > 0
          ? [...params.activeRouteIds]
          : [...(existing?.activeRouteIds ?? [])],
      accessibilityProfile: params.accessibilityProfile,
      turns: mergedTurns,
      lastAccessedAtMs: nowMs,
    };
    this.sessions.set(params.sessionId, next);
    return {
      ...next,
      activeRouteIds: [...next.activeRouteIds],
      turns: next.turns.map((t) => ({ ...t })),
    };
  }

  size(nowMs: number = Date.now()): number {
    this.pruneExpired(nowMs);
    return this.sessions.size;
  }
}

export const defaultSessionStore = new EphemeralSessionStore();
