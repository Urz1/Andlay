import { AccessibilityInfo, NativeModules } from 'react-native';

interface NativeAudioFocusModule {
  requestTransientDucking: () => Promise<boolean>;
  abandonAudioFocus: () => Promise<void>;
}

const nativeAudioFocus = NativeModules.AudioFocusModule as
  | NativeAudioFocusModule
  | undefined;

/**
 * Coordinates app voice playback with Android TalkBack and iOS VoiceOver
 * so conversational responses never talk over the OS screen reader.
 */
export const AudioFocusBridge = {
  async isScreenReaderActive(): Promise<boolean> {
    try {
      return await AccessibilityInfo.isScreenReaderEnabled();
    } catch {
      return false;
    }
  },

  async prepareForAppSpeech(): Promise<void> {
    if (nativeAudioFocus?.requestTransientDucking) {
      await nativeAudioFocus.requestTransientDucking();
    }
  },

  async releaseAppSpeech(): Promise<void> {
    if (nativeAudioFocus?.abandonAudioFocus) {
      await nativeAudioFocus.abandonAudioFocus();
    }
  },
};
