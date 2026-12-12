// Hands-free conversation: the agent greets, listens, confirms the place it heard, answers,
// offers to start the trip, and stops when the rider says so. All device access is injected,
// so the flow can be tested without a phone.
import { correctTranscript, similarity } from './speechCorrection';

export interface VoiceAgentDeps {
  speak(text: string): Promise<void>;
  /** Alternatives from one listen; [] when nothing was heard. */
  listen(): Promise<string[]>;
  /** Asks the assistant and returns what to say back. */
  ask(text: string): Promise<string>;
  /** Called after the rider says yes to starting the trip. */
  startTrip?(): Promise<void> | void;
  /** Sends a boarding request to the driver; returns a sentence to say back. */
  notifyDriver?(): Promise<string>;
  /** Files a barrier report from what the rider said; returns a sentence to say back. */
  reportBarrier?(description: string): Promise<string>;
  /** Switches the app language when the rider asks; returns a sentence to say back, or null if unknown. */
  switchLanguage?(spoken: string): Promise<string | null>;
  vocabulary: string[];
  agentName: string;
  onState?(state: VoiceAgentState): void;
  cancelled?(): boolean;
}

export type VoiceAgentState = 'greeting' | 'listening' | 'confirming' | 'thinking' | 'speaking' | 'ended';

const STOP = /\b(stop|cancel|goodbye|good bye|bye|that'?s all|that is all|no thanks?|no thank you|nothing|never ?mind|quit|exit|be quiet|shut up)\b/i;
const YES = /\b(yes|yeah|yep|yup|sure|correct|right|ok|okay|go ahead|please|start|do it)\b/i;
const NO = /\b(no|nope|wrong|not that|incorrect|nah)\b/i;
const DESTINATION_PHRASE = /\b(?:go|going|get|take me|travel|head|ride|bus|route|way)\b.*\b(?:to|towards?)\s+(.+)$/i;
const DESTINATION_BARE = /^(?:to\s+)?(.+)$/i;

export function isStop(text: string): boolean {
  return STOP.test(text);
}

function yesNo(text: string): 'yes' | 'no' | 'unclear' {
  if (NO.test(text) && !YES.test(text)) return 'no';
  if (YES.test(text) && !NO.test(text)) return 'yes';
  return 'unclear';
}

/** Short enough to listen to: at most three sentences and about 320 characters. */
export function toSpeech(reply: string): string {
  const flat = reply.replace(/\s+/g, ' ').trim();
  const parts = flat.split(/(?<=[.!?])\s+/).slice(0, 3).join(' ');
  return parts.length > 320 ? `${parts.slice(0, 317)}…` : parts;
}

const FROM_TO = /\bfrom\s+(.+?)\s+to\s+(.+)$/i;

function matchedOrigin(text: string, vocabulary: string[]): string | null {
  const m = text.match(FROM_TO);
  if (!m) return null;
  let best: { v: string; s: number } | null = null;
  for (const v of vocabulary) {
    const sc = similarity(m[1].trim(), v);
    if (sc >= 0.72 && (!best || sc > best.s)) best = { v, s: sc };
  }
  return best?.v ?? null;
}

function matchedStop(text: string, vocabulary: string[]): string | null {
  const m = text.match(FROM_TO) ? [null, text.match(FROM_TO)![2]] : text.match(DESTINATION_PHRASE) ?? text.match(DESTINATION_BARE);
  const tail = ((m?.[1] as string | undefined) ?? text).replace(/[?.!]+$/, '').trim();
  if (!tail || tail.split(' ').length > 5) return null;
  let best: { v: string; s: number } | null = null;
  for (const v of vocabulary) {
    const s = similarity(tail, v);
    if (s >= 0.72 && (!best || s > best.s)) best = { v, s };
  }
  return best?.v ?? null;
}

/** Closest known stops to what was heard, best first. */
export function suggestStops(text: string, vocabulary: string[], max = 2): string[] {
  const m = text.match(DESTINATION_PHRASE) ?? text.match(DESTINATION_BARE);
  const tail = (m?.[1] ?? text).replace(/[?.!]+$/, '').trim();
  if (!tail || tail.split(' ').length > 5) return [];
  return vocabulary
    .map((v) => ({ v, s: similarity(tail, v) }))
    .filter((x) => x.s >= 0.45)
    .sort((a, b) => b.s - a.s)
    .slice(0, max)
    .map((x) => x.v);
}

const REPEAT = /\b(again|repeat|say that again|pardon|what)\b/i;
const NOTIFY = /\b(notify|tell|alert|let)\b.*\bdriver\b|\bwheelchair\b.*\b(board|driver)\b/i;

const BARRIER = /\b(report|there'?s|there is|i see|i found)\b.*\b(blocked|broken|barrier|obstacle|hazard|no ramp|elevator|lift|stairs|construction|pothole)\b/i;
const SWITCH_LANG = /\b(?:speak|talk|switch|change|use|answer)\b.*?\b(?:to|in)\s+([a-z]+(?: [a-z]+)?)\s*$/i;

export async function runVoiceConversation(deps: VoiceAgentDeps): Promise<void> {
  let n = 0;
  const pick = (...opts: string[]) => opts[n++ % opts.length];
  const say = async (text: string, state: VoiceAgentState = 'speaking') => {
    deps.onState?.(state);
    await deps.speak(text);
  };
  const hear = async (): Promise<string[]> => {
    deps.onState?.('listening');
    return deps.listen();
  };
  const done = () => deps.cancelled?.() === true;
  const bye = () => say(`Okay. Say ${deps.agentName} whenever you need me.`);

  await say(`Hi, I'm ${deps.agentName}. Where would you like to go?`, 'greeting');
  let silent = 0;
  let lastAnswer = '';
  while (!done()) {
    const heard = await hear();
    if (done()) break;
    if (heard.length === 0) {
      silent += 1;
      if (silent >= 2) {
        await say(`I'll stop listening. Say ${deps.agentName} when you need me.`);
        break;
      }
      await say(pick("I'm still here. Just tell me where you'd like to go.", "Sorry, I didn't hear anything. Where to?"));
      continue;
    }
    silent = 0;
    // Barrier reports often say "stop" ("blocked at the stop"), so they are checked first.
    if (deps.switchLanguage) {
      const m = heard.map((h) => h.match(SWITCH_LANG)).find(Boolean);
      if (m) {
        const reply = await deps.switchLanguage(m[1]);
        if (reply) {
          await say(reply);
          continue;
        }
      }
    }
    if (deps.reportBarrier) {
      const said = heard.find((h) => BARRIER.test(h));
      if (said) {
        await say(await deps.reportBarrier(said));
        continue;
      }
    }

    if (heard.some(isStop)) {
      await bye();
      break;
    }
    if (lastAnswer && heard.some((h) => REPEAT.test(h))) {
      await say(lastAnswer);
      continue;
    }
    if (deps.notifyDriver && heard.some((h) => NOTIFY.test(h))) {
      await say(await deps.notifyDriver());
      continue;
    }

    const text = correctTranscript(heard, deps.vocabulary);
    const origin = matchedOrigin(text, deps.vocabulary);
    let stop = matchedStop(text, deps.vocabulary);
    let request = text;

    if (!stop) {
      const looksLikePlace = DESTINATION_PHRASE.test(text) || text.split(' ').length <= 3;
      const options = looksLikePlace ? suggestStops(text, deps.vocabulary) : [];
      if (options.length > 0) {
        const said = options.length === 1 ? options[0] : `${options[0]} or ${options[1]}`;
        await say(`Hmm, I'm not sure I got that. Did you mean ${said}?`, 'confirming');
        const reply = await hear();
        if (done()) break;
        if (reply.some(isStop)) {
          await bye();
          break;
        }
        const chosen = reply.length ? options.find((o) => reply.join(' ').toLowerCase().includes(o.toLowerCase().split(' ')[0])) : undefined;
        if (chosen) stop = chosen;
        else if (yesNo(reply.join(' ')) === 'yes') stop = options[0];
        else {
          await say("No problem. Say the place name again, a little slower, or tell me a landmark nearby.");
          continue;
        }
        request = `I want to go to ${stop}`;
      } else if (looksLikePlace && DESTINATION_PHRASE.test(text)) {
        await say("Sorry, I couldn't match that place. Could you say it again, slowly? Or name a big landmark nearby.");
        continue;
      }
    } else {
      await say(pick(`You want to go to ${stop}, from ${origin ?? 'where you are now'}. Is that right?`, `Got it, ${stop}. Starting from ${origin ?? 'where you are'}. Is that right?`), 'confirming');
      const reply = await hear();
      if (done()) break;
      if (reply.some(isStop)) {
        await bye();
        break;
      }
      const answer = yesNo(reply.join(' '));
      if (answer === 'no' || reply.length === 0) {
        await say('Sorry about that. Where would you like to go?');
        continue;
      }
      request = origin ? `I want to go from ${origin} to ${stop}` : `I want to go to ${stop}`;
    }

    await say(pick('One moment while I check the buses.', 'Okay, let me look at the buses for you.'), 'thinking');
    deps.onState?.('thinking');
    let answerText = '';
    try {
      answerText = toSpeech(await deps.ask(request));
    } catch {
      answerText = 'Sorry, I could not reach the bus service. Please try again in a moment.';
    }
    if (done()) break;
    lastAnswer = answerText;
    await say(answerText);

    if (deps.startTrip && stop) {
      await say('Want me to start the trip? I will tell you when to get ready and when to get off.', 'confirming');
      const reply = await hear();
      if (reply.some(isStop)) {
        await bye();
        break;
      }
      if (yesNo(reply.join(' ')) === 'yes') {
        await deps.startTrip();
        await say("Trip started. I'll warn you at four hundred meters and again when it's time to get off.");
        break;
      }
      if (deps.notifyDriver) await say('If you use a wheelchair, say "notify the driver" and I will let them know you are waiting.');
    }
    await say(pick('Anything else I can help with?', 'Where else would you like to go?'));
  }
  deps.onState?.('ended');
}
