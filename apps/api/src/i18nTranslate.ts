import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SUPPORTED_LANGUAGES } from '@inclusive-mobility/shared';

/**
 * On-demand interface translation for languages that have no hand-written pack.
 * Strings are translated by the local model, cached on disk, and reused for every phone.
 * These are machine translations and are NOT reviewed by native speakers.
 */
const CACHE_FILE = process.env.IM_I18N_CACHE ?? join(process.cwd(), '.i18n-cache.json');
const OLLAMA = (process.env.OLLAMA_URL ?? 'http://localhost:11434').replace(/\/+$/, '');
const MODEL = process.env.IM_I18N_MODEL ?? process.env.OLLAMA_MODEL ?? 'qwen2.5:3b';
const KEEP = new Set(['Andlay', 'Unity', 'GPS', 'ETB', 'USSD', 'SOS']);

type Cache = Record<string, Record<string, string>>;
let cache: Cache | null = null;

function load(): Cache {
  if (cache) return cache;
  try {
    cache = existsSync(CACHE_FILE) ? (JSON.parse(readFileSync(CACHE_FILE, 'utf8')) as Cache) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function save(): void {
  try {
    writeFileSync(CACHE_FILE, JSON.stringify(cache ?? {}));
  } catch {
    // Cache is an optimisation only.
  }
}

export function languageName(code: string): string | null {
  const meta = SUPPORTED_LANGUAGES.find((l) => l.code === code);
  return meta ? meta.name : null;
}

async function translateBatch(language: string, strings: string[]): Promise<string[] | null> {
  const prompt =
    `Translate each English user-interface string into ${language}. ` +
    `Keep the meaning short and natural for a public transport app. ` +
    `Do not translate the names ${[...KEEP].join(', ')}. Keep punctuation, numbers and emoji. ` +
    `Reply with ONLY a JSON array of ${strings.length} strings, same order, no commentary.\n` +
    JSON.stringify(strings);
  try {
    const res = await fetch(`${OLLAMA}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        stream: false,
        format: 'json',
        options: { temperature: 0.1, num_predict: 700 },
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { message?: { content?: string } };
    const parsed = JSON.parse(body.message?.content ?? 'null') as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? Object.values(parsed as Record<string, unknown>).find(Array.isArray)
        : null;
    if (!Array.isArray(list) || list.length !== strings.length) return null;
    return list.map((x) => (typeof x === 'string' ? x : ''));
  } catch {
    return null;
  }
}

/** Returns cached translations immediately and translates the rest (best effort). */
export async function translateStrings(
  code: string,
  strings: string[],
): Promise<Record<string, string> | null> {
  const name = languageName(code);
  if (!name || code === 'en') return null;
  const store = load();
  const pack = (store[code] ??= {});
  const todo = [...new Set(strings)].filter((s) => s && !(s in pack));
  for (let i = 0; i < todo.length; i += 8) {
    const chunk = todo.slice(i, i + 8);
    const out = await translateBatch(name, chunk);
    if (!out) continue;
    chunk.forEach((src, k) => {
      const t = out[k]?.trim();
      if (t) pack[src] = t;
    });
    save();
  }
  const result: Record<string, string> = {};
  for (const s of strings) if (s in pack) result[s] = pack[s];
  return result;
}
