// Phone speech glue for the hands-free agent: speak and wait, listen once, listen for the wake name.
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { isRecentDuplicate, runSpeech } from './speechLock';
import { stopAllAppSpeech } from './SpeechService';
import { neuralSpeak, neuralTranscribe } from './neuralVoice';

const voiceCache = new Map<string, string | undefined>();

/** Picks the most natural installed voice for the language: network or enhanced quality first. */
async function bestVoice(lang: string): Promise<string | undefined> {
  if (voiceCache.has(lang)) return voiceCache.get(lang);
  let id: string | undefined;
  try {
    const base = lang.slice(0, 2).toLowerCase();
    const voices = (await Speech.getAvailableVoicesAsync()).filter((v) => v.language.toLowerCase().startsWith(base));
    const score = (v: (typeof voices)[number]) =>
      (v.quality === 'Enhanced' ? 4 : 0) +
      (/network|neural|wavenet|studio|premium/i.test(v.identifier) ? 3 : 0) +
      (v.language.toLowerCase().replace('_', '-') === lang.toLowerCase().replace('_', '-') ? 1 : 0) -
      (/local|compact|legacy/i.test(v.identifier) ? 1 : 0);
    id = voices.sort((a, b) => score(b) - score(a))[0]?.identifier;
  } catch {
    id = undefined;
  }
  voiceCache.set(lang, id);
  return id;
}

export function speakAndWait(text: string, lang: string): Promise<void> {
  if (isRecentDuplicate(text)) return Promise.resolve();
  return runSpeech(async () => {
    if (lang.toLowerCase().startsWith('en') && (await neuralSpeak(text))) return;
    const voice = await bestVoice(lang);
    await new Promise<void>((resolve) => {
      const guard = setTimeout(resolve, 20000);
      const finish = () => {
        clearTimeout(guard);
        resolve();
      };
      Speech.speak(text, { language: lang, voice, rate: 0.92, pitch: 1.04, onDone: finish, onStopped: finish, onError: finish });
    });
  });
}

export function stopSpeaking(): void {
  stopAllAppSpeech();
}

/** Listens for one utterance and returns the recogniser's alternatives ([] when nothing heard). */
export function listenOnce(lang: string, vocabulary: string[], onPartial?: (t: string) => void): Promise<string[]> {
  return new Promise((resolve) => {
    let alternatives: string[] = [];
    let settled = false;
    let audioUri: string | null = null;
    const subs: { remove(): void }[] = [];
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      subs.forEach((s) => s.remove());
      if (audioUri && lang.toLowerCase().startsWith('en')) {
        // Whisper hears local names far better; its text goes first, the phone's guesses stay as backups.
        void neuralTranscribe(audioUri, vocabulary).then((w) => resolve(w ? [w, ...alternatives] : alternatives));
      } else resolve(alternatives);
    };
    const guard = setTimeout(() => {
      try { ExpoSpeechRecognitionModule.stop(); } catch { /* already stopped */ }
      finish();
    }, 12000);
    subs.push(
      ExpoSpeechRecognitionModule.addListener('result', (ev) => {
        alternatives = (ev.results ?? []).map((r) => r.transcript).filter(Boolean);
        if (alternatives[0]) onPartial?.(alternatives[0]);
      }),
      ExpoSpeechRecognitionModule.addListener('audioend', (ev) => {
        audioUri = ev.uri ?? audioUri;
      }),
      ExpoSpeechRecognitionModule.addListener('error', finish),
      ExpoSpeechRecognitionModule.addListener('end', finish),
    );
    try {
      ExpoSpeechRecognitionModule.start({
        lang,
        interimResults: true,
        continuous: false,
        maxAlternatives: 5,
        contextualStrings: vocabulary,
        recordingOptions: { persist: true },
      });
    } catch {
      finish();
    }
  });
}

/** Keeps listening while the app is open; calls onWake when the agent's name is heard. */
export function startNativeWake(phrase: string, lang: string, onWake: () => void): { stop(): void } {
  let stopped = false;
  let running = false;
  const name = phrase.toLowerCase();
  const loop = async () => {
    if (running || stopped) return;
    running = true;
    const heard = await listenOnce(lang, [phrase]);
    running = false;
    if (stopped) return;
    if (heard.some((h) => h.toLowerCase().includes(name))) {
      stopped = true;
      onWake();
      return;
    }
    setTimeout(loop, 400);
  };
  void ExpoSpeechRecognitionModule.requestPermissionsAsync().then((p) => {
    if (p.granted) void loop();
  });
  return {
    stop() {
      stopped = true;
      try { ExpoSpeechRecognitionModule.abort(); } catch { /* idle */ }
    },
  };
}
