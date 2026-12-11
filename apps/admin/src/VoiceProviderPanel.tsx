import { useCallback, useEffect, useState } from 'react';

interface View {
  provider: 'local' | 'elevenlabs' | 'openai';
  voice?: string;
  hasKey: boolean;
  last4?: string;
  updatedAt?: string;
  updatedBy?: string;
  devEncryptionKey: boolean;
}

interface Props {
  apiBase: string;
  authHeaders: (includeJson?: boolean) => Record<string, string>;
}

const LABEL: Record<View['provider'], string> = {
  local: 'Local neural voice (default, no key, nothing leaves this server)',
  elevenlabs: 'ElevenLabs (your API key)',
  openai: 'OpenAI speech (your API key)',
};

export function VoiceProviderPanel({ apiBase, authHeaders }: Props) {
  const [view, setView] = useState<View | null>(null);
  const [provider, setProvider] = useState<View['provider']>('local');
  const [apiKey, setApiKey] = useState('');
  const [voice, setVoice] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const res = await fetch(`${apiBase}/v1/admin/voice-provider`, { headers: authHeaders(false) });
    if (!res.ok) {
      setNote(res.status === 403 ? 'Only a Super Admin can manage voice keys.' : 'Could not load voice settings.');
      return;
    }
    const v = (await res.json()) as View;
    setView(v);
    setProvider(v.provider);
    setVoice(v.voice ?? '');
  }, [apiBase, authHeaders]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setNote('Saving…');
    const res = await fetch(`${apiBase}/v1/admin/voice-provider`, {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({ provider, voice: voice || undefined, apiKey: apiKey || undefined }),
    });
    const body = (await res.json()) as View & { error?: string };
    if (!res.ok) {
      setNote(body.error ?? 'Could not save.');
      return;
    }
    setApiKey('');
    setView(body);
    setNote('Saved. The key is stored encrypted and cannot be read back.');
  };

  const clear = async () => {
    const res = await fetch(`${apiBase}/v1/admin/voice-provider/clear`, { method: 'POST', headers: authHeaders(true), body: '{}' });
    if (res.ok) {
      const v = (await res.json()) as View;
      setView(v);
      setProvider('local');
      setVoice('');
      setNote('Key removed. Speech is back on the local neural voice.');
    }
  };

  return (
    <section className="panel-card" aria-labelledby="voice-provider-title">
      <div className="panel-header">
        <h2 className="panel-title" id="voice-provider-title">Voice provider</h2>
      </div>
      <p style={{ fontSize: 16 }}>
        Riders hear Unity through this voice. Bring your own key only if you want a cloud voice. When a cloud voice is
        on, the sentences Unity speaks are sent to that provider.
      </p>
      <div className="form-row">
        <label htmlFor="vp-provider" style={{ fontSize: 16, fontWeight: 700 }}>Provider</label>
        <select id="vp-provider" value={provider} onChange={(e) => setProvider(e.target.value as View['provider'])}>
          {(Object.keys(LABEL) as View['provider'][]).map((p) => (
            <option key={p} value={p}>{LABEL[p]}</option>
          ))}
        </select>
      </div>
      {provider !== 'local' && (
        <>
          <div className="form-row">
            <label htmlFor="vp-key" style={{ fontSize: 16, fontWeight: 700 }}>API key</label>
            <input
              id="vp-key"
              name="voice-api-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={view?.hasKey && view.provider === provider ? `Saved, ends in ${view.last4}. Paste a new key to replace it` : 'Paste your API key…'}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </div>
          <div className="form-row">
            <label htmlFor="vp-voice" style={{ fontSize: 16, fontWeight: 700 }}>Voice (optional)</label>
            <input id="vp-voice" name="voice-name" autoComplete="off" spellCheck={false} value={voice} onChange={(e) => setVoice(e.target.value)} placeholder="Voice name or ID…" />
          </div>
        </>
      )}
      <div className="form-row">
        <button type="button" className="btn btn-primary" onClick={() => void save()}>Save voice settings</button>
        {view?.hasKey && (
          <button type="button" className="btn" onClick={() => void clear()}>Remove key</button>
        )}
      </div>
      <p role="status" aria-live="polite" style={{ fontSize: 16 }}>{note}</p>
      {view?.devEncryptionKey && (
        <p style={{ fontSize: 16 }}>
          Set IM_SECRETS_KEY on the server before storing a real key. Right now a development default encrypts it.
        </p>
      )}
    </section>
  );
}
