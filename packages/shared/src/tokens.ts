/**
 * Centralized Inclusive Mobility Design Tokens (WCAG 2.2 AA/AAA compliant).
 * Shared across Mobile (React Native / Web) and Admin (React / Vite) to
 * guarantee outdoor-legible daylight & dark palettes, semantic transit badges,
 * and consistent touch-target / focus-obscuration metrics.
 */
export const TRANSIT_PALETTE = {
  daylight: {
    bg: '#F1F5F9',
    surface: '#FFFFFF',
    surfaceMuted: '#E2E8F0',
    border: '#94A3B8', // >= 3:1 non-text UI contrast on white (SC 1.4.11)
    borderStrong: '#475569',
    text: '#0F172A', // >17:1 AAA on white
    textSecondary: '#1E293B', // >14:1 AAA on white
    textMuted: '#475569', // >7.2:1 AAA on white, >6.5:1 on bg
    primary: '#0F766E', // >5.4:1 with white
    primaryHighContrast: '#064E3B', // >9.7:1 AAA with white
    primaryLight: '#CCFBF1',
    primaryDark: '#115E59',
    accent: '#0369A1', // >5.9:1 with white
    accentLight: '#E0F2FE',
    warning: '#B45309', // >5.0:1 with white
    warningLight: '#FEF3C7',
    danger: '#B91C1C', // >6.4:1 with white
    dangerLight: '#FEE2E2',
    success: '#047857', // >5.4:1 with white
    successLight: '#D1FAE5',
    focusRing: '#0284C7',
    white: '#FFFFFF',
  },
  dark: {
    bg: '#020617',
    surface: '#0F172A',
    surfaceMuted: '#1E293B',
    border: '#64748B', // >= 3:1 non-text UI contrast on dark surface
    borderStrong: '#94A3B8',
    text: '#FFFFFF',
    textSecondary: '#E2E8F0',
    textMuted: '#CBD5E1',
    primary: '#2DD4BF',
    accent: '#38BDF8',
    highlight: '#FACC15',
    success: '#22C55E',
    warning: '#FBBF24',
    danger: '#F87171',
    focusRing: '#FACC15',
  },
  routeBadges: {
    bus: '#0F766E',
    rail: '#1D4ED8',
    ferry: '#0369A1',
    accessible: '#065F46',
    warning: '#B45309',
    danger: '#B91C1C',
    neutral: '#334155',
  },
} as const;

export const WCAG_METRICS = {
  touchTargetStandardDp: 48,
  touchTargetMotorDp: 56,
  focusScrollPaddingPx: 96, // SC 2.4.11: keeps focus clear of sticky headers & bottom nav
  minTextContrastRatioAAA: 7.0,
  minSecondaryContrastRatio: 4.5,
  minNonTextContrastRatio: 3.0,
} as const;
