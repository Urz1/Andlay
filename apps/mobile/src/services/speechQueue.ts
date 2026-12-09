export type SpeechPriority = 'normal' | 'high' | 'critical';

export const SPEECH_TRANSITION_GAP_MS = 180;

export const SPEECH_PRIORITY_RANK: Record<SpeechPriority, number> = {
  normal: 0,
  high: 1,
  critical: 2,
};

export interface QueuedSpeechItem {
  id: string;
  message: string;
  language: string;
  priority: SpeechPriority;
}

const MAX_NORMAL_QUEUE_DEPTH = 3;

/**
 * Pure priority queue decision helper for SpeechService:
 * - Returns 'speak_now' if nothing is active
 * - Returns 'interrupt' if incoming priority strictly exceeds active priority
 * - Otherwise inserts into queue (ordered by priority descending, FIFO within tier)
 */
export function scheduleSpeechItem(params: {
  active: QueuedSpeechItem | null;
  queue: QueuedSpeechItem[];
  incoming: QueuedSpeechItem;
}): {
  action: 'speak_now' | 'interrupt' | 'queued';
  nextQueue: QueuedSpeechItem[];
} {
  const { active, queue, incoming } = params;
  if (!active) {
    return { action: 'speak_now', nextQueue: queue };
  }

  if (
    incoming.priority === 'critical' ||
    SPEECH_PRIORITY_RANK[incoming.priority] > SPEECH_PRIORITY_RANK[active.priority]
  ) {
    // Express-preempt active utterance; drop stale 'normal' items on critical override
    const nextQueue =
      incoming.priority === 'critical'
        ? queue.filter((item) => item.priority !== 'normal')
        : queue;
    return { action: 'interrupt', nextQueue };
  }

  const nextQueue = [...queue, incoming].sort(
    (a, b) => SPEECH_PRIORITY_RANK[b.priority] - SPEECH_PRIORITY_RANK[a.priority],
  );

  // Cap normal-tier backlog so riders never hear stale announcements
  let normalCount = 0;
  const bounded = nextQueue.filter((item) => {
    if (item.priority !== 'normal') return true;
    normalCount += 1;
    return normalCount <= MAX_NORMAL_QUEUE_DEPTH;
  });

  return { action: 'queued', nextQueue: bounded };
}

/**
 * Deaf (visual_haptic) mode must never emit TTS or screen-reader speech output;
 * all feedback routes strictly through visual banners and haptic signatures.
 */
export function shouldSuppressTts(profiles: readonly string[]): boolean {
  return profiles.includes('visual_haptic');
}
