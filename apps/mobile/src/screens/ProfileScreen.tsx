import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { getLanguageMeta, uiString, type AccessibilityProfile } from '@inclusive-mobility/shared';
import { RiderAccountCard } from '../components/RiderAccountCard';
import { useAccessibility } from '../context/AccessibilityContext';
import { restoreRiderSession, saveRiderNeeds } from '../services/TransitApiClient';
import { PROFILE_DESCRIPTIONS, PROFILE_LABELS } from './SafetyAndProfileScreen';
import { COLORS, OVERLAY, SPACE } from '../theme/tokens';

const ORDER: AccessibilityProfile[] = ['voice_first', 'visual_haptic', 'step_free', 'cognitive', 'simplified'];
const ICONS: Record<AccessibilityProfile, keyof typeof Ionicons.glyphMap> = {
  voice_first: 'volume-high-outline',
  visual_haptic: 'ear-outline',
  step_free: 'accessibility-outline',
  cognitive: 'footsteps-outline',
  simplified: 'apps-outline',
};

/** Who you are, how the app should help you, and where to change it. */
export function ProfileScreen({ onOpenHelp }: { onOpenHelp: () => void }) {
  const { language, profiles, toggleProfile, cityPack } = useAccessibility();
  const [signedIn, setSignedIn] = useState(false);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const first = useRef(true);

  useEffect(() => {
    void restoreRiderSession().then((r) => setSignedIn(!!r));
    const t = setInterval(() => void restoreRiderSession().then((r) => setSignedIn(!!r)), 2500);
    return () => clearInterval(t);
  }, []);

  // When signed in, access needs follow you: save a moment after any change.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!signedIn) return;
    setSaved('saving');
    const t = setTimeout(() => {
      void saveRiderNeeds(profiles).then((r) => setSaved(r.ok ? 'saved' : 'failed'));
    }, 600);
    return () => clearTimeout(t);
  }, [profiles, signedIn]);

  const meta = getLanguageMeta(language);
  const languageLabel = meta.nativeName && meta.nativeName !== meta.name ? `${meta.name} · ${meta.nativeName}` : meta.name;
  const cityName = cityPack.city.name.split('(')[0].trim();
  const version = Constants.expoConfig?.version ?? '';

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel={uiString('profile.title', language)}
    >
      <RiderAccountCard />

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">My access needs</Text>
        <Text style={styles.sectionSub}>
          {signedIn
            ? saved === 'saving'
              ? 'Saving to your account…'
              : saved === 'failed'
                ? 'Could not save to your account. Check your connection.'
                : 'Changes are saved to your account.'
            : 'Turn on what helps you. Sign in to keep these on every phone.'}
        </Text>
        <View style={styles.group}>
          {ORDER.map((p, i) => (
            <View key={p} style={[styles.needRow, i > 0 && styles.divider]}>
              <View style={styles.iconWrap}>
                <Ionicons name={ICONS[p]} size={22} color="#0B1F3A" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{PROFILE_LABELS[p]}</Text>
                <Text style={styles.rowSub}>{PROFILE_DESCRIPTIONS[p]}</Text>
              </View>
              <Switch
                value={profiles.includes(p)}
                onValueChange={() => toggleProfile(p)}
                trackColor={{ true: '#1FA971', false: '#C9D2DF' }}
                accessibilityLabel={PROFILE_LABELS[p]}
              />
            </View>
          ))}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">Your settings</Text>
        <View style={styles.group}>
          <Pressable style={styles.linkRow} accessibilityRole="button" accessibilityLabel={`Language ${language}. Open settings.`} onPress={onOpenHelp}>
            <View style={styles.iconWrap}><Ionicons name="language-outline" size={22} color="#0B1F3A" /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>Language</Text>
              <Text style={styles.rowSub}>{languageLabel}</Text>
            </View>
            <Ionicons name="chevron-forward" size={22} color={COLORS.textSecondary} />
          </Pressable>
          <Pressable style={[styles.linkRow, styles.divider]} accessibilityRole="button" accessibilityLabel={`City ${cityName}. Open settings.`} onPress={onOpenHelp}>
            <View style={styles.iconWrap}><Ionicons name="location-outline" size={22} color="#0B1F3A" /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>City</Text>
              <Text style={styles.rowSub}>{cityName}</Text>
            </View>
            <Ionicons name="chevron-forward" size={22} color={COLORS.textSecondary} />
          </Pressable>
          <Pressable style={[styles.linkRow, styles.divider]} accessibilityRole="button" accessibilityLabel={uiString('profile.help', language)} onPress={onOpenHelp}>
            <View style={styles.iconWrap}><Ionicons name="help-circle-outline" size={22} color="#0B1F3A" /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{uiString('profile.help', language)}</Text>
              <Text style={styles.rowSub}>{uiString('profile.helpSub', language)}</Text>
            </View>
            <Ionicons name="chevron-forward" size={22} color={COLORS.textSecondary} />
          </Pressable>
        </View>
      </View>

      <View style={styles.privacy}>
        <Ionicons name="lock-closed-outline" size={20} color="#31435c" />
        <Text style={styles.privacyText}>
          Your photo stays on this phone. We keep only the name, phone number, country and access needs you give us, and you can delete them any time.
        </Text>
      </View>
      {version ? <Text style={styles.version}>Andlay {version}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: SPACE.lg, paddingTop: OVERLAY.top, paddingBottom: OVERLAY.bottom + SPACE.lg, gap: 24 },
  section: { gap: 8 },
  sectionTitle: { fontSize: 22, fontWeight: '800', color: '#0B1F3A', letterSpacing: -0.4 },
  sectionSub: { fontSize: 16, color: '#31435c' },
  group: { backgroundColor: '#FFFFFF', borderRadius: 20, overflow: 'hidden', boxShadow: '0 2px 12px rgba(11,31,58,0.08)' },
  needRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 10 },
  linkRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 10 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#D5DCE7' },
  iconWrap: { width: 44, height: 44, borderRadius: 14, backgroundColor: '#FFF3C4', alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: 18, fontWeight: '700', color: '#0B1F3A' },
  rowSub: { fontSize: 16, color: '#31435c' },
  privacy: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingHorizontal: 4 },
  privacyText: { flex: 1, fontSize: 15, lineHeight: 22, color: '#31435c' },
  version: { fontSize: 14, color: '#6B7A90', textAlign: 'center' },
});
