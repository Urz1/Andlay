// Voice provider settings. A super admin may bring their own API key (ElevenLabs or OpenAI) for speech;
// otherwise speech comes from the local neural service. The key is encrypted at rest with AES-256-GCM,
// is write-only through the API (only the last four characters are ever shown) and is never logged.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type VoiceProviderName = 'local' | 'elevenlabs' | 'openai';

interface Stored {
  provider: VoiceProviderName;
  voice?: string;
  keyEnc?: { iv: string; tag: string; data: string };
  last4?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface VoiceProviderPublic {
  provider: VoiceProviderName;
  voice?: string;
  hasKey: boolean;
  last4?: string;
  updatedAt?: string;
  updatedBy?: string;
  /** True when no IM_SECRETS_KEY is set: the encryption key is a development default. */
  devEncryptionKey: boolean;
}

const PROVIDERS: VoiceProviderName[] = ['local', 'elevenlabs', 'openai'];

export function createVoiceProviderStore(filePath: string | undefined, secret = process.env.IM_SECRETS_KEY) {
  const devKey = !secret;
  const key = scryptSync(secret ?? 'inclusive-mobility-dev-only', 'im-voice-provider', 32);
  let mem: Stored = { provider: 'local' };
  if (filePath && existsSync(filePath)) {
    try {
      mem = JSON.parse(readFileSync(filePath, 'utf8')) as Stored;
    } catch {
      mem = { provider: 'local' };
    }
  }
  const save = () => {
    if (!filePath) return;
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(mem), { mode: 0o600 });
  };
  const encrypt = (plain: string) => {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
  };
  const decrypt = (e: NonNullable<Stored['keyEnc']>): string | null => {
    try {
      const d = createDecipheriv('aes-256-gcm', key, Buffer.from(e.iv, 'base64'));
      d.setAuthTag(Buffer.from(e.tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(e.data, 'base64')), d.final()]).toString('utf8');
    } catch {
      return null;
    }
  };
  return {
    view(): VoiceProviderPublic {
      return {
        provider: mem.provider,
        voice: mem.voice,
        hasKey: Boolean(mem.keyEnc),
        last4: mem.last4,
        updatedAt: mem.updatedAt,
        updatedBy: mem.updatedBy,
        devEncryptionKey: devKey,
      };
    },
    set(input: { provider?: unknown; apiKey?: unknown; voice?: unknown }, by: string): string | null {
      if (!PROVIDERS.includes(input.provider as VoiceProviderName)) return 'provider must be local, elevenlabs or openai';
      const provider = input.provider as VoiceProviderName;
      const next: Stored = { provider, updatedAt: new Date().toISOString(), updatedBy: by };
      if (typeof input.voice === 'string' && /^[\w .-]{1,64}$/.test(input.voice)) next.voice = input.voice;
      if (provider !== 'local') {
        if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
          const k = input.apiKey.trim();
          if (k.length < 16 || k.length > 256 || /\s/.test(k)) return 'apiKey looks invalid';
          next.keyEnc = encrypt(k);
          next.last4 = k.slice(-4);
        } else if (mem.keyEnc && mem.provider === provider) {
          next.keyEnc = mem.keyEnc;
          next.last4 = mem.last4;
        } else return 'apiKey is required for this provider';
      }
      mem = next;
      save();
      return null;
    },
    clear(by: string) {
      mem = { provider: 'local', updatedAt: new Date().toISOString(), updatedBy: by };
      save();
    },
    /** Only the speech route calls this; the key never leaves the server. */
    secret(): { provider: VoiceProviderName; voice?: string; apiKey?: string } {
      return { provider: mem.provider, voice: mem.voice, apiKey: mem.keyEnc ? (decrypt(mem.keyEnc) ?? undefined) : undefined };
    },
  };
}

export interface SpeechResult {
  body: Buffer;
  contentType: string;
}

/** Speech from the configured provider, falling back to the local neural service on any provider failure. */
export async function synthesize(
  text: string,
  cfg: { provider: VoiceProviderName; voice?: string; apiKey?: string },
  localUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SpeechResult | null> {
  const clean = text.trim().slice(0, 600);
  if (!clean) return null;
  const timeout = () => AbortSignal.timeout(20_000);
  try {
    if (cfg.provider === 'elevenlabs' && cfg.apiKey) {
      const voice = cfg.voice ?? '21m00Tcm4TlvDq8ikWAM';
      const r = await fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}`, {
        method: 'POST',
        headers: { 'xi-api-key': cfg.apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
        body: JSON.stringify({ text: clean, model_id: 'eleven_flash_v2_5' }),
        signal: timeout(),
      });
      if (r.ok) return { body: Buffer.from(await r.arrayBuffer()), contentType: 'audio/mpeg' };
    } else if (cfg.provider === 'openai' && cfg.apiKey) {
      const r = await fetchImpl('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-4o-mini-tts', voice: cfg.voice ?? 'alloy', input: clean, response_format: 'mp3' }),
        signal: timeout(),
      });
      if (r.ok) return { body: Buffer.from(await r.arrayBuffer()), contentType: 'audio/mpeg' };
    }
  } catch {
    // fall through to the local voice
  }
  try {
    const form = new FormData();
    form.append('text', clean);
    const r = await fetchImpl(`${localUrl}/tts`, { method: 'POST', body: form, signal: timeout() });
    if (r.ok) return { body: Buffer.from(await r.arrayBuffer()), contentType: 'audio/wav' };
  } catch {
    // service not running
  }
  return null;
}
