/**
 * Turns free speech the rule-based parser did not understand into one action the app can run.
 * The local model only chooses an action and fills in slots; the phone executes it.
 */
const OLLAMA = (process.env.OLLAMA_URL ?? 'http://localhost:11434').replace(/\/+$/, '');
const MODEL = process.env.IM_INTERPRET_MODEL ?? process.env.OLLAMA_MODEL ?? 'qwen2.5:3b';

export const INTERPRET_ACTIONS = [
  'plan_trip',
  'start_alerts',
  'request_ramp',
  'report_barrier',
  'share_trip',
  'switch_language',
  'cancel_trip',
  'where_am_i',
  'next_bus',
  'chat',
] as const;
export type InterpretAction = (typeof INTERPRET_ACTIONS)[number];

export interface Interpretation {
  action: InterpretAction;
  destination?: string;
  origin?: string;
  language?: string;
  description?: string;
  say?: string;
}

function clip(v: unknown, max = 120): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
}

export async function interpretRequest(input: {
  message: string;
  stops: string[];
  hasPlan: boolean;
  agentName?: string;
}): Promise<Interpretation | null> {
  const system =
    `You are ${input.agentName ?? 'Unity'}, the voice agent of a public-transport app for blind riders and wheelchair users. ` +
    `Read the rider's message and choose ONE action. Reply with ONLY JSON: ` +
    `{"action": one of ${INTERPRET_ACTIONS.join('|')}, "destination": stop name or null, "origin": stop name or null, ` +
    `"language": language name or null, "description": barrier text or null, "say": one short friendly sentence or null}.\n` +
    `Actions: plan_trip (wants to go somewhere; put only the place name in destination, for example Kality or Megenagna, not the building type), ` +
    `start_alerts (wants warnings or to begin the trip${input.hasPlan ? '' : '; only if a trip is already planned'}), ` +
    `request_ramp (needs the driver or ramp or help boarding), report_barrier (something blocked, broken or unsafe), ` +
    `share_trip (send or tell someone else where I am, share location or trip with family, a friend or a caregiver, or an emergency), switch_language, cancel_trip, ` +
    `where_am_i (only when the rider asks where THEY are), next_bus (asks when a bus comes), chat (greeting, thanks, questions about you; put a short answer in say). ` +
    `Never invent bus times, fares or places.`;
  try {
    const res = await fetch(`${OLLAMA}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        stream: false,
        format: 'json',
        keep_alive: '30m',
        options: { temperature: 0, num_predict: 140 },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: input.message.slice(0, 300) },
        ],
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { message?: { content?: string } };
    if (process.env.IM_INTERPRET_DEBUG) console.log('[interpret]', body.message?.content);
    const parsed = JSON.parse(body.message?.content ?? 'null') as Record<string, unknown> | null;
    if (!parsed) return null;
    // Small models sometimes answer with only a sentence: treat that as chat.
    const raw = typeof parsed.action === 'string' ? parsed.action.toLowerCase() : 'chat';
    const action = INTERPRET_ACTIONS.find((a) => raw === a) ?? INTERPRET_ACTIONS.find((a) => raw.includes(a));
    if (!action) return null;
    return {
      action,
      destination: clip(parsed.destination),
      origin: clip(parsed.origin),
      language: clip(parsed.language, 40),
      description: clip(parsed.description, 200),
      say: clip(parsed.say, 220),
    };
  } catch {
    return null;
  }
}

/** Loads the model once at start so the first rider request is not slow. */
export function warmInterpreter(): void {
  void interpretRequest({ message: 'hello', stops: [], hasPlan: false });
}
