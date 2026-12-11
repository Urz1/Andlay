import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONT, RADIUS, SHADOW, WCAG_METRICS } from '../theme/tokens';

export type NavTabKey = 'voice' | 'routes' | 'onboard' | 'safety';

export interface NavTabItem {
  key: NavTabKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
  hint: string;
  badgeDot?: boolean;
}

function TabVectorIcon({
  tabKey,
  selected,
  ionName,
}: {
  tabKey: NavTabKey;
  selected: boolean;
  ionName: keyof typeof Ionicons.glyphMap;
}) {
  const color = selected ? COLORS.primaryDark : COLORS.textSecondary;

  if (Platform.OS === 'web') {
    const strokeWidth = selected ? 2.2 : 1.85;
    if (tabKey === 'voice') {
      return (
        <svg width={22} height={22} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"
            fill={selected ? COLORS.primaryLight : 'none'}
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="9.5" cy="12" r="1" fill={color} />
          <circle cx="12.5" cy="12" r="1" fill={color} />
          <circle cx="15.5" cy="12" r="1" fill={color} />
        </svg>
      );
    }
    if (tabKey === 'routes') {
      return (
        <svg width={22} height={22} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <polygon
            points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"
            fill={selected ? COLORS.primaryLight : 'none'}
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <line x1="9" y1="3" x2="9" y2="18" stroke={color} strokeWidth={strokeWidth} />
          <line x1="15" y1="6" x2="15" y2="21" stroke={color} strokeWidth={strokeWidth} />
        </svg>
      );
    }
    if (tabKey === 'onboard') {
      return (
        <svg width={22} height={22} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <polygon
            points="3 11 22 2 13 21 11 13 3 11"
            fill={selected ? COLORS.primaryLight : 'none'}
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    }
    return (
      <svg width={22} height={22} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"
          fill={selected ? COLORS.primaryLight : 'none'}
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <polyline
          points="9 12 11 14 15 10"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return <Ionicons name={ionName} size={22} color={color} />;
}

/**
 * Telegram-inspired bottom navigation bar with rounded active pill highlights,
 * crisp inline SVG icons on Web (guaranteed visible without font loading),
 * and >= 48dp accessible touch targets.
 */
export function TelegramBottomNav({
  tabs,
  activeTab,
  onSelect,
}: {
  tabs: NavTabItem[];
  activeTab: NavTabKey;
  onSelect: (key: NavTabKey) => void;
}) {
  return (
    <View style={styles.barWrap}>
      <View style={styles.bar} accessibilityRole="tablist">
        {tabs.map((tab) => {
          const selected = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              style={[styles.tabItem, selected && styles.tabItemSelected]}
              onPress={() => onSelect(tab.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={tab.label}
              accessibilityHint={tab.hint}
            >
              <View style={[styles.iconPill, selected && styles.iconPillSelected]}>
                <TabVectorIcon
                  tabKey={tab.key}
                  selected={selected}
                  ionName={selected ? tab.activeIcon : tab.icon}
                />
                {tab.badgeDot && <View style={styles.badgeDot} />}
              </View>
              <Text
                style={[styles.label, selected && styles.labelSelected]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Floating pill: no full-width slab, no hairline; the page shows around it.
  barWrap: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 10,
    backgroundColor: 'transparent',
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderRadius: 32,
    paddingHorizontal: 6,
    paddingVertical: 6,
    ...SHADOW.raised,
  },
  tabItem: {
    flex: 1,
    minHeight: WCAG_METRICS.touchTargetMotorDp,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.lg,
    paddingVertical: 4,
    paddingHorizontal: 4,
    gap: 3,
  },
  // The glowing icon is the only selected-state cue; no second background behind the whole tab.
  tabItemSelected: {},
  iconPill: {
    position: 'relative',
    paddingHorizontal: 14,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPillSelected: {},
  badgeDot: {
    position: 'absolute',
    top: 2,
    right: 10,
    width: 7,
    height: 7,
    borderRadius: 999,
    backgroundColor: COLORS.primary,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSecondary,
    fontFamily: FONT.family,
  },
  labelSelected: {
    color: COLORS.primaryDark,
    fontWeight: '700',
  },
});
