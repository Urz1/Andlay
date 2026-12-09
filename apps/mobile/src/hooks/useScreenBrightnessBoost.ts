import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

export interface BrightnessBoostState {
  boosted: boolean;
}

/**
 * Automatically boosts screen luminance / keeps screen awake while a
 * high-contrast Driver Communication Card is displayed, restoring state on close.
 */
export function useScreenBrightnessBoost(active: boolean): BrightnessBoostState {
  const [boosted, setBoosted] = useState(false);

  useEffect(() => {
    if (!active) {
      setBoosted(false);
      return;
    }

    let cancelled = false;
    let wakeLockSentinel: { release?: () => Promise<void> } | null = null;
    let previousWebFilter: string | null = null;

    const enableBoost = async () => {
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        try {
          previousWebFilter = document.documentElement.style.filter || '';
          document.documentElement.style.filter = 'brightness(1.12) contrast(1.06)';
        } catch {
          // Ignore DOM style restrictions
        }
        try {
          const nav = navigator as Navigator & {
            wakeLock?: { request: (type: 'screen') => Promise<{ release?: () => Promise<void> }> };
          };
          if (nav.wakeLock?.request) {
            wakeLockSentinel = await nav.wakeLock.request('screen');
          }
        } catch {
          // Wake lock may be denied without user gesture or HTTPS
        }
      }
      if (!cancelled) {
        setBoosted(true);
      }
    };

    void enableBoost();

    return () => {
      cancelled = true;
      setBoosted(false);
      if (Platform.OS === 'web' && typeof document !== 'undefined' && previousWebFilter !== null) {
        try {
          document.documentElement.style.filter = previousWebFilter;
        } catch {
          // Ignore DOM restore error
        }
      }
      if (wakeLockSentinel?.release) {
        void wakeLockSentinel.release().catch(() => undefined);
      }
    };
  }, [active]);

  return { boosted };
}
