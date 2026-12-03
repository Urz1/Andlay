import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  SAMPLE_CITY_PACKS,
  SUPPORTED_LANGUAGES,
  type AccessibilityProfile,
  type HazardReport,
} from '@inclusive-mobility/shared';

const HAZARD_CATEGORIES: { key: HazardReport['category']; label: string }[] = [
  { key: 'blocked_sidewalk', label: 'Blocked Sidewalk' },
  { key: 'broken_ramp', label: 'Broken Ramp' },
  { key: 'degraded_tactile', label: 'Degraded Tactile' },
  { key: 'missing_lighting', label: 'Missing Lighting' },
  { key: 'overcrowding', label: 'Overcrowding' },
  { key: 'driver_refusal', label: 'Driver Refusal' },
];
import { useAccessibility } from '../context/AccessibilityContext';
import { announceMultimodal } from '../services/SpeechService';

const PROFILE_LABELS: Record<AccessibilityProfile, string> = {
  voice_first: 'Voice-First (Blind / Low-Vision)',
  visual_haptic: 'Visual & Haptic (Deaf / Hard-of-Hearing)',
  step_free: 'Step-Free & Surface (Wheelchair / Mobility)',
  simplified: 'Easy Mode (Cognitive / Seniors / Students)',
};

export function SafetyAndProfileScreen() {
  const {
    profiles,
    toggleProfile,
    language,
    setLanguage,
    cityId,
    setCityId,
    cityPack,
    localHazards,
    addHazard,
    refreshData,
  } = useAccessibility();
  const [hazardNote, setHazardNote] = useState('');
  const [hazardCategory, setHazardCategory] =
    useState<HazardReport['category']>('blocked_sidewalk');
  const [hazardStopId, setHazardStopId] = useState<string>(
    cityPack.stops[0]?.id ?? '',
  );
  const [langSearch, setLangSearch] = useState('');
  const [shareStatus, setShareStatus] = useState<string | null>(null);

  const activeHazardStopId = cityPack.stops.some((s) => s.id === hazardStopId)
    ? hazardStopId
    : (cityPack.stops[0]?.id ?? '');

  const filteredLanguages = SUPPORTED_LANGUAGES.filter((l) => {
    const q = langSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      l.name.toLowerCase().includes(q) ||
      l.nativeName.toLowerCase().includes(q) ||
      l.code.toLowerCase().includes(q)
    );
  });

  const handleReportHazard = async () => {
    const trimmed = hazardNote.trim();
    if (!trimmed) return;
    await addHazard({
      cityId: cityPack.city.id,
      stopId: activeHazardStopId || undefined,
      category: hazardCategory,
      description: trimmed,
    });
    setHazardNote('');
    await announceMultimodal({
      message: 'Accessibility barrier reported for OPD verification.',
      profiles,
      haptic: 'arrival',
    });
  };

  const handleShareTrip = async () => {
    const shareMessage = `Inclusive Mobility live trip update in ${cityPack.city.name}: currently riding near ${cityPack.stops[0]?.name ?? 'transit corridor'}.`;
    try {
      await Share.share({ message: shareMessage });
      setShareStatus(`Shared: ${shareMessage}`);
    } catch {
      setShareStatus(`Ready to share with caregiver: ${shareMessage}`);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.heading} accessibilityRole="header">
        Accessibility Profiles & City
      </Text>

      {(Object.keys(PROFILE_LABELS) as AccessibilityProfile[]).map((profile) => {
        const active = profiles.includes(profile);
        return (
          <Pressable
            key={profile}
            style={[styles.toggleRow, active && styles.toggleActive]}
            onPress={() => toggleProfile(profile)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: active }}
            accessibilityLabel={PROFILE_LABELS[profile]}
          >
            <Text style={active ? styles.activeText : styles.inactiveText}>
              {active ? '✓ ' : ''}
              {PROFILE_LABELS[profile]}
            </Text>
          </Pressable>
        );
      })}

      <Text style={styles.subheading} accessibilityRole="header">
        Language (5 reviewed core; experimental others)
      </Text>
      <TextInput
        style={styles.input}
        value={langSearch}
        onChangeText={setLangSearch}
        placeholder="Search core (am, om, ti, so, en) or experimental languages..."
        placeholderTextColor="#64748B"
        accessibilityLabel="Search languages"
      />
      <View style={styles.cityRow}>
        {filteredLanguages.map((lang) => {
          const selected = language === lang.code;
          const badge = lang.tier === 'experimental' ? ' [experimental]' : '';
          return (
            <Pressable
              key={lang.code}
              style={[styles.cityChip, selected && styles.toggleActive]}
              onPress={() => setLanguage(lang.code)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`${lang.name} (${lang.nativeName})${badge}`}
            >
              <Text style={selected ? styles.activeText : styles.inactiveText}>
                {lang.nativeName} ({lang.code}){badge}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.subheading} accessibilityRole="header">
        Active City Pack
      </Text>
      <View style={styles.cityRow}>
        {Object.values(SAMPLE_CITY_PACKS).map((pack) => {
          const selected = pack.city.id === cityId;
          return (
            <Pressable
              key={pack.city.id}
              style={[styles.cityChip, selected && styles.toggleActive]}
              onPress={() => setCityId(pack.city.id)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`Switch city to ${pack.city.name}`}
            >
              <Text style={selected ? styles.activeText : styles.inactiveText}>
                {pack.city.name}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Pressable
        style={styles.sosButton}
        onPress={() => void handleShareTrip()}
        accessibilityRole="button"
        accessibilityLabel="Share live trip with trusted caregiver"
      >
        <Text style={styles.sosText}>Share Live Trip / Caregiver SOS</Text>
      </Pressable>
      {shareStatus && (
        <View style={styles.shareBanner} accessible accessibilityLiveRegion="polite">
          <Text style={styles.inactiveText}>{shareStatus}</Text>
        </View>
      )}

      <Text style={styles.subheading} accessibilityRole="header">
        Report Accessibility Barrier (SDG 9)
      </Text>
      <View style={styles.cityRow}>
        {HAZARD_CATEGORIES.map((cat) => {
          const selected = hazardCategory === cat.key;
          return (
            <Pressable
              key={cat.key}
              style={[styles.cityChip, selected && styles.toggleActive]}
              onPress={() => setHazardCategory(cat.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={cat.label}
            >
              <Text style={selected ? styles.activeText : styles.inactiveText}>
                {cat.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.cityRow}>
        {cityPack.stops.map((stop) => {
          const selected = activeHazardStopId === stop.id;
          return (
            <Pressable
              key={stop.id}
              style={[styles.cityChip, selected && styles.toggleActive]}
              onPress={() => setHazardStopId(stop.id)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={`Stop: ${stop.name}`}
            >
              <Text style={selected ? styles.activeText : styles.inactiveText}>
                {stop.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <TextInput
        style={styles.input}
        value={hazardNote}
        onChangeText={setHazardNote}
        placeholder="e.g., Broken curb ramp or blocked tactile path..."
        placeholderTextColor="#64748B"
        accessibilityLabel="Barrier description"
      />
      <Pressable
        style={styles.reportButton}
        onPress={() => void handleReportHazard()}
        accessibilityRole="button"
        accessibilityLabel="Submit barrier report"
      >
        <Text style={styles.sosText}>Submit Barrier Report</Text>
      </Pressable>

      <View style={styles.hazardHeader}>
        <Text style={styles.subheading}>
          Active Hazards ({localHazards.length})
        </Text>
        <Pressable
          style={styles.refreshBtn}
          onPress={() => void refreshData()}
          accessibilityRole="button"
          accessibilityLabel="Refresh hazard statuses"
        >
          <Text style={styles.refreshText}>Refresh</Text>
        </Pressable>
      </View>
      {localHazards.map((h) => (
        <View key={h.id} style={styles.hazardCard}>
          <Text style={styles.hazardTitle}>
            {h.category.replace('_', ' ')} ({h.status})
          </Text>
          <Text style={styles.inactiveText}>{h.description}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 10 },
  heading: { fontSize: 22, fontWeight: '700', color: '#0F172A' },
  subheading: { fontSize: 16, fontWeight: '700', color: '#1E293B', marginTop: 8 },
  toggleRow: {
    padding: 14,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
  },
  toggleActive: {
    backgroundColor: '#0F766E',
  },
  activeText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  inactiveText: { color: '#0F172A', fontSize: 15 },
  cityRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  cityChip: { padding: 12, borderRadius: 10, backgroundColor: '#E2E8F0' },
  sosButton: {
    backgroundColor: '#B91C1C',
    padding: 15,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 4,
  },
  reportButton: {
    backgroundColor: '#1D4ED8',
    padding: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  sosText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  input: {
    borderWidth: 1,
    borderColor: '#94A3B8',
    borderRadius: 10,
    padding: 12,
    fontSize: 15,
    backgroundColor: '#FFFFFF',
    color: '#0F172A',
  },
  hazardCard: {
    backgroundColor: '#FEF2F2',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  hazardTitle: { fontWeight: '700', color: '#991B1B', fontSize: 14 },
  hazardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
  },
  refreshBtn: {
    backgroundColor: '#0F766E',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  refreshText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  shareBanner: {
    backgroundColor: '#DCFCE7',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
});
