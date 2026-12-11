import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { RiderAccountCard } from '../components/RiderAccountCard';
import { COLORS, OVERLAY, SPACE } from '../theme/tokens';

/** One clear place for who you are: photo, name, phone, country, access needs, sign out. */
export function ProfileScreen({ onOpenHelp }: { onOpenHelp: () => void }) {
  return (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel="Your profile"
    >
      <Text style={styles.heading} accessibilityRole="header">
        Your profile
      </Text>
      <RiderAccountCard />
      <Pressable
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel="Help and accessibility settings"
        onPress={onOpenHelp}
      >
        <Ionicons name="help-circle-outline" size={26} color={COLORS.primaryDark} />
        <View style={{ flex: 1 }}>
          <Text style={styles.rowTitle}>Help and accessibility</Text>
          <Text style={styles.rowSub}>Safety reports, accessibility settings, driver console.</Text>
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
