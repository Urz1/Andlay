import { Platform } from 'react-native';

/**
 * Design system modeled after Transit App's calm, high-legibility minimalist
 * aesthetic: 8pt spacing grid, neutral surfaces, single emerald accent, and
 * Inter / neo-grotesque typography with strict color restraint.
 */
export const COLORS = {
  bg: '#F4F5F7',
  surface: '#FFFFFF',
  surfaceMuted: '#F3F4F6',
  border: '#E5E7EB',
  borderStrong: '#D1D5DB',
  text: '#111827',
  textSecondary: '#4B5563',
  textMuted: '#6B7280',
  primary: '#0D9488',
  primaryLight: '#CCFBF1',
  primaryDark: '#0F766E',
  accent: '#0284C7',
  accentLight: '#E0F2FE',
  warning: '#D97706',
  warningLight: '#FEF3C7',
  danger: '#DC2626',
  dangerLight: '#FEE2E2',
  success: '#059669',
  successLight: '#D1FAE5',
  white: '#FFFFFF',
} as const;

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
    shadowColor: '#111827',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 1,
  },
} as const;
