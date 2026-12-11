// One voice at a time. Every spoken line (queued alerts, neural voice, phone voice) runs through here.
let tail: Promise<void> = Promise.resolve();
let epoch = 0;
const recent = new Map<string, number>();

/** True when the same words were started less than `windowMs` ago (double triggers, repeated greetings). */
export function isRecentDuplicate(text: string, windowMs = 4000): boolean {
  const now = Date.now();
  const key = text.trim().toLowerCase();
  const last = recent.get(key);
  recent.set(key, now);
  if (recent.size > 40) for (const [k, t] of recent) if (now - t > 60_000) recent.delete(k);
  return last !== undefined && now - last < windowMs;
}

/** Runs `job` after every earlier spoken line has finished. A job queued before cancelAllSpeech() is dropped. */
export function runSpeech(job: () => Promise<void>): Promise<void> {
  const mine = epoch;
  const next = tail.then(() => (mine === epoch ? job() : undefined)).catch(() => undefined);
  tail = next;
  return next;
}

/** Drops every waiting line. The caller stops whatever is playing now. */
export function cancelAllSpeech(): void {
  epoch += 1;
}
