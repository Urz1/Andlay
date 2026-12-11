// Local neural voice: Kokoro speech and Whisper hearing, served by services/voice on the same PC as the API.
// Every call falls back to the phone's own voice and recogniser when the service cannot be reached.
import * as FileSystem from 'expo-file-system';
import { createAudioPlayer } from 'expo-audio';

const API = (process.env.EXPO_PUBLIC_API_BASE_URL ?? process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4061').replace(/\/$/, '');
const BASE = (process.env.EXPO_PUBLIC_VOICE_URL ?? 'http://localhost:4062').replace(/\/$/, '');
const cache = new Map<string, string>();
let player: ReturnType<typeof createAudioPlayer> | null = null;
let finishPlayback: (() => void) | null = null;
let down = 0; // timestamp until which the service is treated as unreachable

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function fetchTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

/** Speaks with the neural voice. Resolves true when it played; false means use the fallback voice. */
export async function neuralSpeak(text: string): Promise<boolean> {
  if (Date.now() < down) return false;
  try {
    let uri = cache.get(text);
    if (!uri) {
      const res = await fetchTimeout(
        `${API}/v1/voice/tts`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) },
        20000,
      );
      if (!res.ok) throw new Error(String(res.status));
      const ext = (res.headers.get('content-type') ?? '').includes('mpeg') ? 'mp3' : 'wav';
      uri = `${FileSystem.cacheDirectory}tts-${cache.size}-${Date.now()}.${ext}`;
      await FileSystem.writeAsStringAsync(uri, toBase64(await res.arrayBuffer()), { encoding: FileSystem.EncodingType.Base64 });
      if (text.length < 120) cache.set(text, uri);
    }
    await new Promise<void>((resolve) => {
      stopNeuralSpeech();
      const p = createAudioPlayer(uri!);
      player = p;
      const guard = setTimeout(done, 30000);
      function done() {
        clearTimeout(guard);
        if (finishPlayback === done) finishPlayback = null;
        resolve();
      }
      finishPlayback = done;
      p.addListener('playbackStatusUpdate', (st) => {
        if (st.didJustFinish) done();
      });
      p.play();
    });
    return true;
  } catch {
    down = Date.now() + 60000;
    return false;
  }
}

export function stopNeuralSpeech(): void {
  const f = finishPlayback;
  finishPlayback = null;
  f?.();
  try {
    player?.pause();
    player?.remove();
  } catch {
    /* nothing playing */
  }
  player = null;
}

/** Whisper transcript of a recorded wav; '' when the service is unreachable or heard nothing. */
export async function neuralTranscribe(fileUri: string, vocabulary: string[]): Promise<string> {
  if (Date.now() < down) return '';
  try {
    const res = await FileSystem.uploadAsync(`${BASE}/stt`, fileUri, {
      httpMethod: 'POST',
      uploadType: FileSystem.FileSystemUploadType.MULTIPART,
      fieldName: 'audio',
      parameters: { vocabulary: vocabulary.slice(0, 120).join(', ') },
    });
    if (res.status !== 200) return '';
    return (JSON.parse(res.body) as { text?: string }).text?.trim() ?? '';
  } catch {
    return '';
  }
}
