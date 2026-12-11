import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { RiderAccountCard } from '../components/RiderAccountCard';
import { uiString } from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';
import { COLORS, OVERLAY, SPACE } from '../theme/tokens';

/** One clear place for who you are: photo, name, phone, country, access needs, sign out. */
export function ProfileScreen({ onOpenHelp }: { onOpenHelp: () => void }) {
  const { language } = useAccessibility();
  return (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel={uiString('profile.title', language)}
    >
      <Text style={styles.heading} accessibilityRole="header">
        {uiString('profile.title', language)}
      </Text>
      <RiderAccountCard />
      <Pressable
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={uiString('profile.help', language)}
        onPress={onOpenHelp}
      >
        <Ionicons name="help-circle-outline" size={26} color={COLORS.primaryDark} />
        <View style={{ flex: 1 }}>
          <Text style={styles.rowTitle}>{uiString('profile.help', language)}</Text>
          <Text style={styles.rowSub}>{uiString('profile.helpSub', language)}</Text>
        </View>
        <Ionicons name="chevron-forward" size={22} color={COLORS.textSecondary} />
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: SPACE.lg, paddingTop: OVERLAY.top, paddingBottom: OVERLAY.bottom + SPACE.lg, gap: SPACE.lg },
  heading: { fontSize: 28, fontWeight: '800', color: COLORS.text },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  rowTitle: { fontSize: 18, fontWeight: '700', color: COLORS.text },
  rowSub: { fontSize: 16, color: COLORS.textSecondary },
});
