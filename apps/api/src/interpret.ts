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

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

function historyBlock(history?: ChatTurn[], context?: string): string {
  const turns = (history ?? [])
    .slice(-4)
    .map((t) => `${t.role === 'user' ? 'Rider' : 'Unity'}: ${t.text.slice(0, 140)}`)
    .join('\n');
  return (
    (context ? `\nWhat the app knows right now: ${context.slice(0, 600)}` : '') +
    (turns ? `\nConversation so far:\n${turns}` : '')
  );
}

export async function interpretRequest(input: {
  message: string;
  stops: string[];
  hasPlan: boolean;
  agentName?: string;
  history?: ChatTurn[];
  context?: string;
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
    `where_am_i (only when the rider asks where THEY are), next_bus (asks when a bus comes), chat also covers follow-up questions about the trip already planned (how long, how far, is it accessible, I am in a hurry), chat (greeting, thanks, questions about you; put a short answer in say). ` +
    `The rider may be continuing an earlier conversation: use the conversation and trip details below to understand follow-ups ` +
    `(for example "I am in a hurry", "what about a taxi", "and the way back") and answer them in "say" as a friendly, practical person would. ` +
    `Never invent bus times, fares or places.` +
    historyBlock(input.history, input.context);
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
      signal: AbortSignal.timeout(50_000),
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


/**
 * Turns verified facts into a short, human answer that fits the conversation.
 * The model may only use the facts it is given; the caller keeps a plain-text fallback.
 */
export async function converse(input: {
  message: string;
  facts: string;
  history?: ChatTurn[];
  context?: string;
  agentName?: string;
}): Promise<string | null> {
  const system =
    `You are ${input.agentName ?? 'Unity'}, the voice agent of a public-transport app for blind riders and wheelchair users. ` +
    `Speak like a calm, practical local guide. Answer the rider in 2 to 4 short sentences, in plain words, ready to be read aloud. ` +
    `Use ONLY the verified facts below. Never invent buses, times, fares, stops or distances. ` +
    `If the facts say a bus is not verified for step-free boarding, say so honestly and tell the rider what to do next. ` +
    `If the rider must walk to another stop, name it and say roughly how far. Do not list options that are not in the facts. ` +
    `Do not add any advice, option or sentence that is not stated in the facts; stop once the facts are conveyed. Do not use markdown or bullet points.\nVerified facts: ${input.facts.slice(0, 900)}` +
    historyBlock(input.history, input.context);
  try {
    const res = await fetch(`${OLLAMA}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        stream: false,
        keep_alive: '30m',
        options: { temperature: 0.2, num_predict: 160 },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: input.message.slice(0, 300) },
        ],
      }),
      signal: AbortSignal.timeout(35_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { message?: { content?: string } };
    const text = body.message?.content?.replace(/[*_#`]/g, '').trim();
    return text && text.length > 10 ? text.slice(0, 600) : null;
  } catch {
    return null;
  }
}
