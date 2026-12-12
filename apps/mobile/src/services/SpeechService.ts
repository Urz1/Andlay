import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { AccessibilityInfo } from 'react-native';
import type { AccessibilityProfile } from '@inclusive-mobility/shared';
import { AudioFocusBridge } from '../native/AudioFocusBridge';
import { cancelAllSpeech, isRecentDuplicate, runSpeech } from './speechLock';
import { neuralSpeak, stopNeuralSpeech } from './neuralVoice';
import {
  scheduleSpeechItem,
  shouldSuppressTts,
  SPEECH_TRANSITION_GAP_MS,
  type QueuedSpeechItem,
  type SpeechPriority,
} from './speechQueue';

export { SPEECH_TRANSITION_GAP_MS, type SpeechPriority };
export type HapticPattern =
  | 'arrival'
  | 'approaching_stop'
  | 'alight_now'
  | 'error'
  | 'bus_approaching'
  | 'bus_arrived'
  | 'prepare_to_alight'
  | 'hazard_alert';

export interface MultimodalResult {
  spoken: boolean;
  ttsAvailable: boolean;
  queued?: boolean;
  fallbackNotice?: string;
}

let activeSpeechItem: QueuedSpeechItem | null = null;
let speechQueue: QueuedSpeechItem[] = [];
let transitionTimer: ReturnType<typeof setTimeout> | null = null;
let speechSeq = 0;

function speakQueuedItem(item: QueuedSpeechItem): void {
  activeSpeechItem = item;
  const finishAndDrain = () => {
    activeSpeechItem = null;
    if (speechQueue.length > 0) {
      const next = speechQueue.shift()!;
      transitionTimer = setTimeout(() => {
        speakQueuedItem(next);
      }, SPEECH_TRANSITION_GAP_MS);
    } else {
      void AudioFocusBridge.releaseAppSpeech();
    }
  };

  void runSpeech(
    () =>
      new Promise<void>((resolve) => {
        const guard = setTimeout(() => {
          finishAndDrain();
          resolve();
        }, 60_000);
        // Same natural voice as the Assistant. The phone's own voice is only the fallback.
        const speakWithPhoneVoice = () => Speech.speak(item.message, {
          language: item.language,
          rate: 0.95,
          onDone: () => {
            clearTimeout(guard);
            finishAndDrain();
            resolve();
          },
          onError: () => {
            clearTimeout(guard);
            finishAndDrain();
            resolve();
          },
          onStopped: () => {
            clearTimeout(guard);
            if (activeSpeechItem?.id === item.id) {
              activeSpeechItem = null;
            }
            if (speechQueue.length === 0) {
              void AudioFocusBridge.releaseAppSpeech();
            }
            resolve();
          },
        });
        if (item.language.toLowerCase().startsWith('en')) {
          void neuralSpeak(item.message).then((played) => {
            if (played) {
              clearTimeout(guard);
              finishAndDrain();
              resolve();
            } else {
              speakWithPhoneVoice();
            }
          });
        } else {
          speakWithPhoneVoice();
        }
      }),
  );
}

/** Stops everything the app is saying and forgets what was waiting to be said. */
export function stopAllAppSpeech(): void {
  if (transitionTimer) {
    clearTimeout(transitionTimer);
    transitionTimer = null;
  }
  speechQueue = [];
  activeSpeechItem = null;
  cancelAllSpeech();
  stopNeuralSpeech();
  void Speech.stop();
  void AudioFocusBridge.releaseAppSpeech();
}

/**
 * Checks via expo-speech getAvailableVoicesAsync whether the current device
 * has a voice installed for the target locale or its base language code.
 */
export async function isTtsVoiceAvailable(locale: string): Promise<boolean> {
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    if (!voices || voices.length === 0) {
      // On Web, speechSynthesis.getVoices() may be empty before voiceschanged; allow standard locales
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const base = locale.split('-')[0].toLowerCase();
        return ['en', 'fr', 'es', 'de', 'ar', 'zh'].includes(base);
      }
      return false;
    }
    const base = locale.split('-')[0].toLowerCase();
    return voices.some((v) => {
      const lang = (v.language ?? '').toLowerCase();
      return lang === locale.toLowerCase() || lang.startsWith(`${base}-`) || lang === base;
    });
  } catch {
    return false;
  }
}

/**
 * Unified multimodal feedback service: delivers speech (when a voice exists),
 * screen-reader announcements, and distinct haptic pulses. When no TTS voice
 * is installed for the language, triggers a haptic fallback and returns a clear
 * fallback notice so the UI can enlarge on-screen text instead of failing silently.
 */
export async function announceMultimodal(params: {
  message: string;
  profiles: AccessibilityProfile[];
  language?: string;
  haptic?: HapticPattern;
  priority?: SpeechPriority;
}): Promise<MultimodalResult> {
  const { message, profiles, language = 'en-US', haptic } = params;
  const priority: SpeechPriority =
    params.priority ??
    (haptic === 'alight_now' ||
    haptic === 'prepare_to_alight' ||
    haptic === 'bus_arrived' ||
    haptic === 'error'
      ? 'critical'
      : haptic === 'approaching_stop' || haptic === 'bus_approaching' || haptic === 'hazard_alert'
        ? 'high'
        : 'normal');

  if (haptic) {
    await triggerHapticPattern(haptic);
  }

  // Zero TTS output is ever triggered when visual_haptic (Deaf/HoH) is active
  if (shouldSuppressTts(profiles)) {
    if (!haptic) {
      await triggerHapticPattern('approaching_stop');
    }
    return { spoken: false, ttsAvailable: false };
  }

  if (isRecentDuplicate(message)) return { spoken: true, ttsAvailable: true };

  const screenReaderEnabled = await AudioFocusBridge.isScreenReaderActive();
  if (screenReaderEnabled) {
    AccessibilityInfo.announceForAccessibility(message);
    return { spoken: true, ttsAvailable: true };
  }

  const voiceAvailable = await isTtsVoiceAvailable(language);
  if (!voiceAvailable) {
    // Ensure a tactile signal fires even if no haptic was requested
    if (!haptic) {
      await triggerHapticPattern('approaching_stop');
    }
    return {
      spoken: false,
      ttsAvailable: false,
      fallbackNotice: `No device voice installed for ${language}. Showing large on-screen text + haptic alert.`,
    };
  }

  if (
    profiles.includes('voice_first') ||
    profiles.includes('simplified') ||
    profiles.includes('cognitive')
  ) {
    await AudioFocusBridge.prepareForAppSpeech();
    speechSeq += 1;
    const incoming: QueuedSpeechItem = {
      id: `sp-${speechSeq}`,
      message,
      language,
      priority,
    };

    const decision = scheduleSpeechItem({
      active: activeSpeechItem,
      queue: speechQueue,
      incoming,
    });
    speechQueue = decision.nextQueue;

    if (decision.action === 'speak_now') {
      speakQueuedItem(incoming);
      return { spoken: true, ttsAvailable: true };
    }

    if (decision.action === 'interrupt') {
      if (transitionTimer) {
        clearTimeout(transitionTimer);
        transitionTimer = null;
      }
      cancelAllSpeech();
      stopNeuralSpeech();
      Speech.stop();
      if (incoming.priority === 'critical') {
        // Express fast-track: critical alighting/error cues speak immediately
        speakQueuedItem(incoming);
      } else {
        transitionTimer = setTimeout(() => {
          speakQueuedItem(incoming);
        }, SPEECH_TRANSITION_GAP_MS);
      }
      return { spoken: true, ttsAvailable: true };
    }

    return { spoken: true, ttsAvailable: true, queued: true };
  }

  return { spoken: false, ttsAvailable: true };
}

export async function triggerHapticPattern(pattern: HapticPattern): Promise<void> {
  try {
    switch (pattern) {
      case 'arrival':
      case 'bus_arrived':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        break;
      case 'approaching_stop':
      case 'bus_approaching':
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        break;
      case 'alight_now':
      case 'prepare_to_alight':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
        break;
      case 'error':
      case 'hazard_alert':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        break;
    }
  } catch {
    // Haptics may be unavailable on emulators or unsupported devices
  }
}
