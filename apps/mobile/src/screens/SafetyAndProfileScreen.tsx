import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  SUPPORTED_LANGUAGES,
  type AccessibilityProfile,
  type HazardReport,
} from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';
import { RiderAccountCard } from '../components/RiderAccountCard';
import { ShowDriverCardModal } from '../components/ShowDriverCardModal';
import { announceMultimodal } from '../services/SpeechService';
import {
  flushQueuedHazards,
  getPendingOutboxCount,
  queryUssdOfflineSafe,
} from '../services/TransitApiClient';
import { COLORS, OVERLAY, FONT, RADIUS, SHADOW, SPACE } from '../theme/tokens';

const HAZARD_CATEGORIES: { key: HazardReport['category']; label: string }[] = [
  { key: 'broken_ramp', label: 'Broken Ramp' },
  { key: 'blocked_curb_cut', label: 'Blocked Curb Cut' },
  { key: 'flooded_stop', label: 'Flooded Stop' },
  { key: 'out_of_service_elevator', label: 'Out-of-Service Elevator' },
  { key: 'blocked_sidewalk', label: 'Blocked Sidewalk' },
  { key: 'degraded_tactile', label: 'Degraded Tactile' },
  { key: 'missing_lighting', label: 'Missing Lighting' },
  { key: 'dangerous_crossing', label: 'Dangerous Crossing' },
  { key: 'missing_sidewalk', label: 'Missing Sidewalk' },
  { key: 'unsafe_transfer', label: 'Unsafe Transfer' },
  { key: 'overcrowding', label: 'Overcrowding' },
  { key: 'driver_refusal', label: 'Driver Refusal' },
];

const PROFILE_LABELS: Record<AccessibilityProfile, string> = {
  voice_first: 'Blind or low vision',
  visual_haptic: 'Deaf or hard of hearing',
  step_free: 'Wheelchair',
  cognitive: 'Step by step',
  simplified: 'Easy mode',
};

const PROFILE_DESCRIPTIONS: Record<AccessibilityProfile, string> = {
  voice_first: 'Spoken guidance',
  visual_haptic: 'Visual alerts, no speech',
  step_free: 'Ramp and low-floor buses only',
  cognitive: 'One step at a time',
  simplified: 'Big buttons, fewest changes',
};

interface SafetyAndProfileScreenProps {
  onOpenCityPicker: () => void;
  onOpenDriver?: () => void;
}

export function SafetyAndProfileScreen({
  onOpenCityPicker,
  onOpenDriver,
}: SafetyAndProfileScreenProps) {
  const {
    profiles,
    routineConfig,
    toggleProfile,
    language,
    setLanguage,
    cityPack,
    localHazards,
    addHazard,
    refreshData,
    wakeWordEnabled,
    setWakeWordEnabled,
    wakePhrase,
    setWakePhrase,
    wakeStatus,
    selectedStopId,
    userCoords,
  } = useAccessibility();

  const [hazardNote, setHazardNote] = useState('');
  const [hazardCategory, setHazardCategory] =
    useState<HazardReport['category']>('blocked_sidewalk');
  const [hazardStopId, setHazardStopId] = useState<string>(
    cityPack.stops[0]?.id ?? '',
  );
  const [langModalOpen, setLangModalOpen] = useState(false);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [stopPickerOpen, setStopPickerOpen] = useState(false);
  const [langSearch, setLangSearch] = useState('');
  const [hazardStopSearch, setHazardStopSearch] = useState('');
  const [shareStatus, setShareStatus] = useState<string | null>(null);
  const [ussdRiderId, setUssdRiderId] = useState<string>('rider-001');
  const [ussdResult, setUssdResult] = useState<string | null>(null);
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0);
  const [syncingOutbox, setSyncingOutbox] = useState(false);
  const [driverCardOpen, setDriverCardOpen] = useState(false);

  // Barrier reports start at the stop nearest the rider, not an arbitrary first stop.
  const hazardStopTouched = React.useRef(false);
  useEffect(() => {
    if (!userCoords || hazardStopTouched.current) return;
    let best: { id: string; d: number } | undefined;
    for (const st of cityPack.stops) {
      if (st.lat === null || st.lon === null) continue;
      const d = Math.hypot(
        (st.lat - userCoords.lat) * 111_320,
        (st.lon - userCoords.lon) * 111_320 * Math.cos((userCoords.lat * Math.PI) / 180),
      );
      if (!best || d < best.d) best = { id: st.id, d };
    }
    if (best) setHazardStopId(best.id);
  }, [userCoords, cityPack.stops]);

  useEffect(() => {
    void getPendingOutboxCount().then(setPendingOutboxCount);
  }, [localHazards.length]);

  const handleFlushOutbox = async () => {
    setSyncingOutbox(true);
    await flushQueuedHazards();
    const remaining = await getPendingOutboxCount();
    setPendingOutboxCount(remaining);
    setSyncingOutbox(false);
  };

  const activeHazardStop =
    cityPack.stops.find((s) => s.id === hazardStopId) ?? cityPack.stops[0];

  const activeLangObj =
    SUPPORTED_LANGUAGES.find((l) => l.code === language) ?? SUPPORTED_LANGUAGES[0];

  const activeCatLabel =
    HAZARD_CATEGORIES.find((c) => c.key === hazardCategory)?.label ??
    'Blocked Sidewalk';

  const filteredHazardStops = cityPack.stops
    .filter(
      (s) =>
        !hazardStopSearch.trim() ||
        s.name.toLowerCase().includes(hazardStopSearch.trim().toLowerCase()),
    )
    .slice(0, 8);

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
      stopId: activeHazardStop?.id,
      category: hazardCategory,
      description: trimmed,
    });
    setHazardNote('');
    setReportModalOpen(false);
    await announceMultimodal({
      message: 'Accessibility barrier reported.',
      profiles,
      haptic: 'arrival',
    });
  };

  const handleShareTrip = async () => {
    const dest = cityPack.stops.find((st) => st.id === selectedStopId);
    const where = userCoords
      ? `I am here: https://maps.google.com/?q=${userCoords.lat.toFixed(5)},${userCoords.lon.toFixed(5)}`
      : 'My location is not available yet.';
    const shareMessage = `Andlay (${cityPack.city.name.split('(')[0].trim()}). ${where}${
      dest ? ` I am travelling to ${dest.name.split('(')[0].trim()}.` : ''
    }`;
    try {
      await Share.share({ message: shareMessage });
      setShareStatus(shareMessage);
    } catch {
      setShareStatus(shareMessage);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <RiderAccountCard />
      {onOpenDriver && (
        <Pressable
          style={[styles.listRow, { minHeight: 56 }]}
          onPress={onOpenDriver}
          accessibilityRole="button"
          accessibilityLabel="I am a bus driver. Open the driver console."
        >
          <View style={styles.rowIconWrap}>
            <Ionicons name="bus-outline" size={18} color={COLORS.primary} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowLabel}>Bus drivers</Text>
            <Text style={styles.rowValue}>Open the driver console</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
        </Pressable>
      )}
      <Text style={styles.groupHeader}>CITY &amp; LANGUAGE</Text>
      <View style={styles.groupCard}>
        <Pressable
          style={styles.listRow}
          onPress={onOpenCityPicker}
          accessibilityRole="button"
        >
          <View style={styles.rowIconWrap}>
            <Ionicons name="location-outline" size={18} color={COLORS.primary} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowLabel}>Active City</Text>
            <Text style={styles.rowValue} numberOfLines={1} ellipsizeMode="tail">
              {cityPack.city.name.split('(')[0].trim()}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
        </Pressable>

        <View style={styles.divider} />

        <Pressable
          style={styles.listRow}
          onPress={() => setLangModalOpen(true)}
          accessibilityRole="button"
        >
          <View style={styles.rowIconWrap}>
            <Ionicons name="language-outline" size={18} color={COLORS.primary} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowLabel}>Language</Text>
            <Text style={styles.rowValue} numberOfLines={1} ellipsizeMode="tail">
              {activeLangObj.nativeName} ({activeLangObj.code})
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
        </Pressable>
      </View>

      <Text style={styles.groupHeader}>ACCESSIBILITY PROFILES</Text>
      <View style={styles.groupCard}>
        {(Object.keys(PROFILE_LABELS) as AccessibilityProfile[]).map((profile, idx) => {
          const active = profiles.includes(profile);
          return (
            <React.Fragment key={profile}>
              {idx > 0 && <View style={styles.divider} />}
              <Pressable
                style={styles.listRow}
                onPress={() => toggleProfile(profile)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: active }}
              >
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>{PROFILE_LABELS[profile]}</Text>
                  <Text style={styles.rowSub}>{PROFILE_DESCRIPTIONS[profile]}</Text>
                </View>
                <Ionicons
                  name={active ? 'checkmark-circle' : 'ellipse-outline'}
                  size={22}
                  color={active ? COLORS.primary : COLORS.borderStrong}
                />
              </Pressable>
            </React.Fragment>
          );
        })}
      </View>

      <Text style={styles.groupHeader}>HANDS-FREE VOICE LAUNCH</Text>
      <View style={styles.groupCard}>
        <Pressable
          style={styles.listRow}
          onPress={() => void handleFlushOutbox()}
          accessibilityRole="button"
          accessibilityLabel={`Offline outbox status: ${pendingOutboxCount} pending`}
        >
          <View style={styles.rowIconWrap}>
            <Ionicons
              name={pendingOutboxCount > 0 ? 'cloud-upload-outline' : 'cloud-done-outline'}
              size={18}
              color={pendingOutboxCount > 0 ? '#D97706' : COLORS.primary}
            />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowLabel}>OPD Offline Outbox</Text>
            <Text style={styles.rowSub} numberOfLines={1}>
              {syncingOutbox
                ? 'Syncing optimistic mutations to OPD...'
                : pendingOutboxCount > 0
                  ? `${pendingOutboxCount} pending mutation(s) · Tap to sync`
                  : 'All synced'}
            </Text>
          </View>
        </Pressable>
        <View style={styles.divider} />
        <Pressable
          style={styles.listRow}
          onPress={() => setWakeWordEnabled(!wakeWordEnabled)}
          accessibilityRole="switch"
          accessibilityState={{ checked: wakeWordEnabled }}
        >
          <View style={styles.rowIconWrap}>
            <Ionicons
              name={wakeWordEnabled ? 'mic' : 'mic-outline'}
              size={18}
              color={COLORS.primary}
            />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowLabel}>Hands-free</Text>
            <Text style={styles.rowSub} numberOfLines={1}>
              {wakeWordEnabled
                ? wakeStatus === 'unsupported'
                  ? 'Not available here'
                  : `Say “${wakePhrase}”`
                : 'Off'}
            </Text>
          </View>
          <Ionicons
            name={wakeWordEnabled ? 'checkmark-circle' : 'ellipse-outline'}
            size={22}
            color={wakeWordEnabled ? COLORS.primary : COLORS.borderStrong}
          />
        </Pressable>

        <View style={styles.divider} />

        <View style={styles.wakeInputRow}>
          <Text style={styles.rowLabel}>Wake Phrase</Text>
          <TextInput
            style={styles.wakeInput}
            value={wakePhrase}
            onChangeText={setWakePhrase}
            placeholder="Inclusive"
            placeholderTextColor={COLORS.textMuted}
            accessibilityLabel="Custom wake phrase"
          />
        </View>

      </View>

      <Text style={styles.groupHeader}>SAFETY &amp; BARRIERS</Text>
      <View style={styles.groupCard}>
        <Pressable
          style={styles.listRow}
          onPress={() => void handleShareTrip()}
          accessibilityRole="button"
        >
          <View style={styles.rowIconWrap}>
            <Ionicons name="share-outline" size={18} color={COLORS.primary} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowLabel}>Share Live Trip</Text>
            <Text style={styles.rowSub} numberOfLines={1}>
              Send to caregiver
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
        </Pressable>

        <View style={styles.divider} />

        <Pressable
          style={styles.listRow}
          onPress={() => setReportModalOpen(true)}
          accessibilityRole="button"
        >
          <View style={styles.rowIconWrap}>
            <Ionicons name="warning-outline" size={18} color={COLORS.warning} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowLabel}>Report Barrier</Text>
            <Text style={styles.rowSub} numberOfLines={1}>
              {localHazards.length} active report(s)
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
        </Pressable>
        <View style={styles.divider} />
        <Pressable
          style={styles.listRow}
          onPress={() => setDriverCardOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Open full-screen Show Driver communication card"
        >
          <View style={styles.rowIconWrap}>
            <Ionicons name="card-outline" size={18} color={COLORS.primary} />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowLabel}>Show Driver Card</Text>
            <Text style={styles.rowSub} numberOfLines={1}>
              Show the driver
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
        </Pressable>
      </View>

      <ShowDriverCardModal
        visible={driverCardOpen}
        onClose={() => setDriverCardOpen(false)}
        destinationName={
          cityPack.stops.find((st) => st.id === selectedStopId)?.name ?? 'Destination not set yet'
        }
        profiles={profiles}
      />

      {shareStatus && (
        <View style={styles.feedbackCard}>
          <Text style={styles.feedbackText}>{shareStatus}</Text>
        </View>
      )}

      {localHazards.length > 0 && (
        <View style={styles.groupCard}>
          <View style={styles.hazardHeaderRow}>
            <Text style={styles.rowLabel}>Recent Reports</Text>
            <Pressable accessibilityRole="button" onPress={() => void refreshData()}>
              <Text style={styles.linkText}>Refresh</Text>
            </Pressable>
          </View>
          {localHazards.slice(0, 4).map((h, idx) => (
            <React.Fragment key={h.id}>
              {idx > 0 && <View style={styles.divider} />}
              <View style={styles.hazardRow}>
                <Text style={styles.hazardTitle}>
                  {h.category.replace(/_/g, ' ')} · {h.status}
                </Text>
                <Text style={styles.rowSub} numberOfLines={2}>
                  {h.description}
                </Text>
              </View>
            </React.Fragment>
          ))}
        </View>
      )}

      <Text style={styles.groupHeader}>CONCESSIONS &amp; USSD</Text>
      <View style={[styles.groupCard, { padding: SPACE.lg, gap: SPACE.md }]}>
        <TextInput
          style={styles.input}
          value={ussdRiderId}
          onChangeText={setUssdRiderId}
          placeholder="Rider ID (e.g. rider-001)"
          placeholderTextColor={COLORS.textMuted}
          accessibilityLabel="Rider ID for USSD balance check"
        />
        <View style={styles.ussdRow}>
          <Pressable accessibilityRole="button"
            style={styles.secondaryBtn}
            onPress={() =>
              void queryUssdOfflineSafe({
                cityId: cityPack.city.id,
                action: 'fare',
                tier: 'person_with_disability',
                baseFare: cityPack.routes[0]?.fareEstimateLocal ?? 0,
              }).then(setUssdResult)
            }
          >
            <Text style={styles.secondaryBtnText}>PWD Fare</Text>
          </Pressable>
          <Pressable accessibilityRole="button"
            style={styles.secondaryBtn}
            onPress={() =>
              void queryUssdOfflineSafe({
                cityId: cityPack.city.id,
                action: 'balance',
                riderId: ussdRiderId.trim() || 'rider-001',
              }).then(setUssdResult)
            }
          >
            <Text style={styles.secondaryBtnText}>Balance</Text>
          </Pressable>
        </View>
        {ussdResult && <Text style={styles.feedbackText}>{ussdResult}</Text>}
      </View>

      <Modal visible={langModalOpen} transparent animationType="slide" onRequestClose={() => setLangModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Language ({SUPPORTED_LANGUAGES.length})</Text>
              <Pressable accessibilityRole="button" onPress={() => setLangModalOpen(false)} style={styles.closeIcon}>
                <Ionicons name="close" size={20} color={COLORS.textSecondary} />
              </Pressable>
            </View>
            <TextInput
              style={styles.input}
              value={langSearch}
              onChangeText={setLangSearch}
              placeholder="Search language..."
              placeholderTextColor={COLORS.textMuted}
            />
            <ScrollView contentContainerStyle={styles.modalList}>
              {filteredLanguages.map((lang) => {
                const selected = language === lang.code;
                return (
                  <Pressable accessibilityRole="button"
                    key={lang.code}
                    style={[styles.modalItem, selected && styles.modalItemSelected]}
                    onPress={() => {
                      setLanguage(lang.code);
                      setLangModalOpen(false);
                    }}
                  >
                    <Text style={selected ? styles.modalItemTextSelected : styles.modalItemText}>
                      {lang.nativeName} · {lang.name} ({lang.code})
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal visible={reportModalOpen} transparent animationType="slide" onRequestClose={() => setReportModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Report Barrier</Text>
              <Pressable accessibilityRole="button" onPress={() => setReportModalOpen(false)} style={styles.closeIcon}>
                <Ionicons name="close" size={20} color={COLORS.textSecondary} />
              </Pressable>
            </View>

            <Pressable accessibilityRole="button" style={styles.modalSelector} onPress={() => setCatModalOpen(true)}>
              <View style={styles.rowTextWrap}>
                <Text style={styles.rowSub}>Category</Text>
                <Text style={styles.rowLabel}>{activeCatLabel}</Text>
              </View>
              <Ionicons name="chevron-down" size={18} color={COLORS.textMuted} />
            </Pressable>

            <Pressable accessibilityRole="button" style={styles.modalSelector} onPress={() => setStopPickerOpen((o) => !o)}>
              <View style={styles.rowTextWrap}>
                <Text style={styles.rowSub}>Stop</Text>
                <Text style={styles.rowLabel} numberOfLines={1}>
                  {activeHazardStop?.name ?? 'Select stop'}
                </Text>
              </View>
              <Ionicons name={stopPickerOpen ? 'chevron-up' : 'chevron-down'} size={18} color={COLORS.textMuted} />
            </Pressable>

            {stopPickerOpen && (
              <View style={{ gap: 6 }}>
                <TextInput
                  style={styles.input}
                  value={hazardStopSearch}
                  onChangeText={setHazardStopSearch}
                  placeholder="Search stop..."
                  placeholderTextColor={COLORS.textMuted}
                />
                {filteredHazardStops.map((stop) => {
                  const selected = activeHazardStop?.id === stop.id;
                  return (
                    <Pressable accessibilityRole="button"
                      key={stop.id}
                      style={[styles.modalItem, selected && styles.modalItemSelected]}
                      onPress={() => {
                        hazardStopTouched.current = true;
                        setHazardStopId(stop.id);
                        setStopPickerOpen(false);
                      }}
                    >
                      <Text style={selected ? styles.modalItemTextSelected : styles.modalItemText}>
                        {stop.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}

            <TextInput
              style={styles.input}
              value={hazardNote}
              onChangeText={setHazardNote}
              placeholder="Describe the barrier..."
              placeholderTextColor={COLORS.textMuted}
            />

            <Pressable accessibilityRole="button" style={styles.primaryBtn} onPress={() => void handleReportHazard()}>
              <Text style={styles.primaryBtnText}>Submit Report</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal visible={catModalOpen} transparent animationType="fade" onRequestClose={() => setCatModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Category</Text>
              <Pressable accessibilityRole="button" onPress={() => setCatModalOpen(false)} style={styles.closeIcon}>
                <Ionicons name="close" size={20} color={COLORS.textSecondary} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.modalList}>
              {HAZARD_CATEGORIES.map((cat) => {
                const selected = hazardCategory === cat.key;
                return (
                  <Pressable accessibilityRole="button"
                    key={cat.key}
                    style={[styles.modalItem, selected && styles.modalItemSelected]}
                    onPress={() => {
                      setHazardCategory(cat.key);
                      setCatModalOpen(false);
                    }}
                  >
                    <Text style={selected ? styles.modalItemTextSelected : styles.modalItemText}>
                      {cat.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg + OVERLAY.top,
    paddingBottom: SPACE.lg + OVERLAY.bottom,
    gap: SPACE.md,
  },
  groupHeader: {
    ...FONT.micro,
    color: COLORS.textMuted,
    letterSpacing: 0.7,
    marginTop: SPACE.xs,
    marginLeft: SPACE.xs,
    fontFamily: FONT.family,
  },
  groupCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
    ...SHADOW.card,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACE.lg,
    paddingVertical: 13,
    gap: SPACE.md,
  },
  rowIconWrap: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowLabel: {
    ...FONT.body,
    fontWeight: '600',
    color: COLORS.text,
    fontFamily: FONT.family,
  },
  rowLabelFlex: {
    ...FONT.body,
    fontWeight: '600',
    color: COLORS.text,
    flex: 1,
    minWidth: 0,
    fontFamily: FONT.family,
  },
  rowValue: {
    ...FONT.caption,
    color: COLORS.textSecondary,
    fontFamily: FONT.family,
  },
  rowSub: {
    ...FONT.caption,
    color: COLORS.textMuted,
    fontFamily: FONT.family,
  },
  wakeInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    gap: SPACE.md,
  },
  wakeInput: {
    flex: 1,
    maxWidth: 180,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACE.md,
    paddingVertical: 6,
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.text,
    textAlign: 'right',
    fontFamily: FONT.family,
  },
  divider: {
    height: 1,
    backgroundColor: COLORS.border,
    marginLeft: SPACE.lg,
  },
  hazardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  linkText: {
    ...FONT.caption,
    fontWeight: '700',
    color: COLORS.primary,
    fontFamily: FONT.family,
  },
  hazardRow: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.md,
    gap: 2,
  },
  hazardTitle: {
    ...FONT.caption,
    fontWeight: '700',
    color: COLORS.text,
    textTransform: 'capitalize',
    fontFamily: FONT.family,
  },
  feedbackCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACE.md,
  },
  feedbackText: {
    ...FONT.caption,
    color: COLORS.text,
    fontFamily: FONT.family,
  },
  input: {
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACE.md,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.text,
    fontFamily: FONT.family,
  },
  ussdRow: { flexDirection: 'row', gap: SPACE.sm },
  secondaryBtn: {
    flex: 1,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingVertical: 11,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: COLORS.text,
    fontSize: 13,
    fontWeight: '600',
    fontFamily: FONT.family,
  },
  primaryBtn: {
    backgroundColor: COLORS.primary,
    paddingVertical: 13,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: COLORS.white,
    fontSize: 14,
    fontWeight: '700',
    fontFamily: FONT.family,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.45)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  modalSheet: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '78%',
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
    padding: SPACE.lg,
    gap: SPACE.md,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalTitle: {
    ...FONT.h1,
    color: COLORS.text,
    fontFamily: FONT.family,
  },
  closeIcon: {
    width: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceMuted,
  },
  modalSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.sm,
    padding: SPACE.md,
  },
  modalList: { gap: 6, paddingBottom: SPACE.md },
  modalItem: {
    backgroundColor: COLORS.surfaceMuted,
    padding: SPACE.md,
    borderRadius: RADIUS.sm,
  },
  modalItemSelected: { backgroundColor: COLORS.primary },
  modalItemText: {
    ...FONT.body,
    color: COLORS.text,
    fontFamily: FONT.family,
  },
  modalItemTextSelected: {
    ...FONT.body,
    fontWeight: '700',
    color: COLORS.white,
    fontFamily: FONT.family,
  },
});
