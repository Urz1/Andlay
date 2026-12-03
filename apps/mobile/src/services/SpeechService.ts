import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { AccessibilityInfo } from 'react-native';
import type { AccessibilityProfile } from '@inclusive-mobility/shared';
import { AudioFocusBridge } from '../native/AudioFocusBridge';

export type HapticPattern = 'arrival' | 'approaching_stop' | 'alight_now' | 'error';

/**
 * Unified multimodal feedback service: delivers speech, screen-reader
 * announcements, and distinct haptic pulses based on active profiles.
 */
export async function announceMultimodal(params: {
  message: string;
  profiles: AccessibilityProfile[];
  language?: string;
  haptic?: HapticPattern;
}): Promise<void> {
  const { message, profiles, language = 'en-US', haptic } = params;

  if (haptic) {
    await triggerHapticPattern(haptic);
  }

  const screenReaderEnabled = await AudioFocusBridge.isScreenReaderActive();
  if (screenReaderEnabled) {
    AccessibilityInfo.announceForAccessibility(message);
    return;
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
  }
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
