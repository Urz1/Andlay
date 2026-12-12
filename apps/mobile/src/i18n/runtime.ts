// Runtime interface translation. English strings in the code are the source of truth.
// Lookup order: hand-written packs, then translations cached on the phone, then the API
// (machine translation, cached on the server). Anything missing stays in English.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CURATED } from './curated';

const API = (process.env.EXPO_PUBLIC_API_URL ?? process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:4061').replace(/\/$/, '');
const STORE = '@im_i18n_v1_';

let lang = 'en';
let dict: Record<string, string> = {};
let version = 0;
const listeners = new Set<() => void>();
const pending = new Set<string>();
const tried = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let busy = false;

export function subscribeI18n(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function getI18nVersion(): number {
  return version;
}
function bump(): void {
  version += 1;
  listeners.forEach((l) => l());
}

export async function setUiLanguage(code: string): Promise<void> {
  if (code === lang) return;
  lang = code;
  tried.clear();
  pending.clear();
  dict = { ...(CURATED[code] ?? {}) };
  bump();
  if (code === 'en') return;
  try {
    const raw = await AsyncStorage.getItem(STORE + code);
    if (raw && lang === code) {
      dict = { ...(JSON.parse(raw) as Record<string, string>), ...(CURATED[code] ?? {}) };
      bump();
    }
  } catch {
    // Cache is optional.
  }
}

export function currentUiLanguage(): string {
  return lang;
}

function translatable(s: string): boolean {
  const t = s.trim();
  if (t.length < 2 || t.length > 140) return false;
  if (!/[A-Za-z]/.test(t)) return false;
  if (/\d/.test(t)) return false; // dynamic values (distances, times, ids)
  if (/^[A-Z0-9_-]+$/.test(t) && t.length < 6) return false; // codes
  return true;
}

export function translate(s: string): string {
  if (lang === 'en' || typeof s !== 'string') return s;
  const lead = s.match(/^\s*/)?.[0] ?? '';
  const tail = s.match(/\s*$/)?.[0] ?? '';
  const core = s.trim();
  const hit = dict[core];
  if (hit) return lead + hit + tail;
  if (translatable(core) && !tried.has(core)) {
    pending.add(core);
    schedule();
  }
  return s;
}

function schedule(): void {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    void flush();
  }, 700);
}

async function flush(): Promise<void> {
  if (busy || lang === 'en' || pending.size === 0) return;
  busy = true;
  const code = lang;
  try {
    while (pending.size > 0 && lang === code) {
      const batch = [...pending].slice(0, 16);
      batch.forEach((b) => {
        pending.delete(b);
        tried.add(b);
      });
      try {
        const res = await fetch(`${API}/v1/i18n/translate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ language: code, strings: batch }),
        });
        if (!res.ok) continue;
        const body = (await res.json()) as { translations?: Record<string, string> };
        if (lang !== code || !body.translations) continue;
        dict = { ...dict, ...body.translations };
        void AsyncStorage.setItem(STORE + code, JSON.stringify(dict)).catch(() => undefined);
        bump();
      } catch {
        // Offline: keep English.
      }
    }
  } finally {
    busy = false;
  }
}
