import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { AccessibilityInfo } from 'react-native';
import type { AccessibilityProfile } from '@inclusive-mobility/shared';
import { AudioFocusBridge } from '../native/AudioFocusBridge';

export type HapticPattern = 'arrival' | 'approaching_stop' | 'alight_now' | 'error';

export interface MultimodalResult {
  spoken: boolean;
  ttsAvailable: boolean;
  fallbackNotice?: string;
}

/**
 * Checks via expo-speech getAvailableVoicesAsync whether the current device
 * has a voice installed for the target locale or its base language code.
 */
export async function isTtsVoiceAvailable(locale: string): Promise<boolean> {
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    if (!voices || voices.length === 0) return false;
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
}): Promise<MultimodalResult> {
  const { message, profiles, language = 'en-US', haptic } = params;

  if (haptic) {
    await triggerHapticPattern(haptic);
  }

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

  if (profiles.includes('voice_first') || profiles.includes('simplified')) {
    await AudioFocusBridge.prepareForAppSpeech();
    Speech.stop();
    Speech.speak(message, {
      language,
      rate: 0.95,
      onDone: () => {
        void AudioFocusBridge.releaseAppSpeech();
      },
      onStopped: () => {
        void AudioFocusBridge.releaseAppSpeech();
      },
    });
    return { spoken: true, ttsAvailable: true };
  }

  return { spoken: false, ttsAvailable: true };
}

export async function triggerHapticPattern(pattern: HapticPattern): Promise<void> {
  try {
    switch (pattern) {
      case 'arrival':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        break;
      case 'approaching_stop':
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        break;
      case 'alight_now':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
        break;
      case 'error':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        break;
    }
  } catch {
    // Haptics may be unavailable on emulators or unsupported devices
  }
}
