import { Platform } from 'react-native';
import { TRANSIT_PALETTE, WCAG_METRICS } from '@inclusive-mobility/shared';

/**
 * Centralized outdoor-legible daylight & dark palettes, semantic transit
 * route badges, and WCAG 2.2 touch-target / focus-obscuration metrics.
 */
export const COLORS = TRANSIT_PALETTE.daylight;
export const DARK_COLORS = TRANSIT_PALETTE.dark;
export const ROUTE_BADGE_COLORS = TRANSIT_PALETTE.routeBadges;
export { WCAG_METRICS };

export const FONT = {
  family: Platform.OS === 'web'
    ? 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    : undefined,
  h1: { fontSize: 18, fontWeight: '700' as const, letterSpacing: -0.3 },
  h2: { fontSize: 15, fontWeight: '700' as const, letterSpacing: -0.2 },
  body: { fontSize: 14, fontWeight: '500' as const, lineHeight: 20 },
  caption: { fontSize: 12, fontWeight: '500' as const, lineHeight: 16 },
  micro: { fontSize: 11, fontWeight: '600' as const, lineHeight: 14 },
  eta: { fontSize: 20, fontWeight: '800' as const, letterSpacing: -0.4 },
} as const;

export const SPACE = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;

export const RADIUS = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

export const SHADOW = {
  card: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 1,
  },
  raised: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 14,
    elevation: 8,
  },
} as const;

/** The header and tab bar float over the page. Scrolling content reserves this much so nothing hides behind them. */
export const OVERLAY = { top: 80, bottom: 104 } as const;
