import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { haversineMeters } from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';
import { announceMultimodal } from '../services/SpeechService';
import { recordCompletedAccessibleTrip } from '../services/TransitApiClient';
import { COLORS, FONT, RADIUS, SHADOW, SPACE } from '../theme/tokens';

const PREPARE_RADIUS_METERS = 400;
const ALIGHT_RADIUS_METERS = 180;

type AlertStage = 'idle' | 'tracking' | 'prepare' | 'alight_now' | 'completed';

export function OnboardTrackerScreen() {
  const { cityPack, profiles, t, selectedStopId, setSelectedStopId } = useAccessibility();
  const [tracking, setTracking] = useState(false);
  const [stage, setStage] = useState<AlertStage>('idle');
  const [statusText, setStatusText] = useState('Ready to track your stop approach.');
  const [stopSearch, setStopSearch] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const subscriptionRef = useRef<Location.LocationSubscription | null>(null);
  const prepareAlertedRef = useRef(false);
  const alightAlertedRef = useRef(false);

  const targetStop =
    cityPack.stops.find((s) => s.id === selectedStopId) ?? cityPack.stops[0];

  useEffect(() => {
    setStage('idle');
    setStatusText('Ready to track your stop approach.');
    setPickerOpen(false);
  }, [cityPack.city.id]);

  useEffect(() => {
    return () => {
      subscriptionRef.current?.remove();
    };
  }, []);

  const triggerStageAlert = async (
    nextStage: 'prepare' | 'alight_now',
    meters: number,
  ) => {
    setStage(nextStage);
    const cue = targetStop?.accessibility.landmarkAudioCue ?? '';
    const msg =
      nextStage === 'prepare'
        ? `Get ready: ${targetStop.name} in ${meters} meters.`
        : `${t.approachingStop(targetStop.name, meters)} ${cue}`;
    setStatusText(msg);
    await announceMultimodal({
      message: msg,
      profiles,
      language: t.ttsLocale,
      haptic: nextStage === 'prepare' ? 'approaching_stop' : 'alight_now',
    });
  };

  const handleConfirmAlighted = async () => {
    subscriptionRef.current?.remove();
    subscriptionRef.current = null;
    setTracking(false);
    setStage('completed');
    const updatedTotal = await recordCompletedAccessibleTrip();
    const msg = updatedTotal
      ? `Trip completed at ${targetStop.name}. SDG 11 accessible trips: ${updatedTotal.toLocaleString()}.`
      : `Trip completed at ${targetStop.name}.`;
    setStatusText(msg);
    await announceMultimodal({
      message: msg,
      profiles,
      language: t.ttsLocale,
      haptic: 'arrival',
    });
  };

  const toggleTracking = async () => {
    if (tracking) {
      subscriptionRef.current?.remove();
      subscriptionRef.current = null;
      setTracking(false);
      setStage('idle');
      prepareAlertedRef.current = false;
      alightAlertedRef.current = false;
      setStatusText('Live trip alerts stopped.');
      return;
    }

    let permStatus = 'denied';
    try {
      const res = await Location.requestForegroundPermissionsAsync();
      permStatus = res.status;
    } catch {
      permStatus = 'denied';
    }
    if (permStatus !== 'granted') {
      const msg =
        'GPS permission unavailable on this browser. Use the Demo Alert Simulator below to test alerts.';
      setStatusText(msg);
      await announceMultimodal({ message: msg, profiles, haptic: 'error' });
      return;
    }

    prepareAlertedRef.current = false;
    alightAlertedRef.current = false;
    setTracking(true);
    setStage('tracking');
    setStatusText(`Tracking approach to ${targetStop.name}...`);
    await announceMultimodal({
      message: `Live trip alerts active for ${targetStop.name}.`,
      profiles,
      language: t.ttsLocale,
      haptic: 'arrival',
    });

    try {
      subscriptionRef.current = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.Balanced,
          timeInterval: 5000,
          distanceInterval: 25,
        },
        (loc) => {
          if (targetStop.lat === null || targetStop.lon === null) {
            setStatusText(
              `${targetStop.name}: GPS coordinates unaudited — field audit pending.`,
            );
            return;
          }
          const dist = Math.round(
            haversineMeters(
              loc.coords.latitude,
              loc.coords.longitude,
              targetStop.lat,
              targetStop.lon,
            ),
          );

          if (dist <= ALIGHT_RADIUS_METERS && !alightAlertedRef.current) {
            alightAlertedRef.current = true;
            void triggerStageAlert('alight_now', dist);
          } else if (dist <= PREPARE_RADIUS_METERS && !prepareAlertedRef.current) {
            prepareAlertedRef.current = true;
            void triggerStageAlert('prepare', dist);
          } else if (!alightAlertedRef.current) {
            setStatusText(`${dist} meters from ${targetStop.name}`);
          }
        },
      );
    } catch {
      setTracking(false);
      setStage('idle');
      setStatusText(
        'GPS watcher unavailable on this browser. Use the Demo Alert Simulator below.',
      );
    }
  };

  const heroColor =
    stage === 'alight_now'
      ? '#DC2626'
      : stage === 'prepare'
        ? '#D97706'
        : stage === 'completed'
          ? COLORS.success
          : stage === 'tracking'
            ? COLORS.primary
            : '#1E293B';

  const stageStep =
    stage === 'completed'
      ? 3
      : stage === 'alight_now'
        ? 2
        : stage === 'prepare'
          ? 1
          : stage === 'tracking'
            ? 0
            : -1;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={[styles.heroCard, { backgroundColor: heroColor }]} accessible accessibilityLiveRegion="assertive">
        <View style={styles.heroTop}>
          <Ionicons name="navigate-circle" size={24} color={COLORS.white} />
          <Text style={styles.heroStageLabel}>
            {stage === 'idle'
              ? 'LIVE TRIP TRACKER'
              : stage === 'tracking'
                ? 'EN ROUTE'
                : stage === 'prepare'
                  ? '400m PREPARE TO ALIGHT'
                  : stage === 'alight_now'
                    ? '180m ALIGHT NOW'
                    : 'ARRIVED'}
          </Text>
        </View>
        <Text style={styles.heroStatus}>{statusText}</Text>

        <View style={styles.stepperRow}>
          {['Riding', '400m Prep', '180m Alight', 'Arrived'].map((label, idx) => {
            const active = stageStep >= idx;
            return (
              <View key={label} style={styles.stepItem}>
                <View style={[styles.stepDot, active && styles.stepDotActive]} />
                <Text style={styles.stepLabel}>{label}</Text>
              </View>
            );
          })}
        </View>
      </View>

      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.destTitleRow}>
            <Ionicons name="flag" size={16} color={COLORS.primary} />
            <Text style={styles.cardTitle}>Destination Stop</Text>
          </View>
          <Pressable
            style={styles.changeBtn}
            onPress={() => setPickerOpen((o) => !o)}
            accessibilityRole="button"
            accessibilityLabel="Change destination stop"
          >
            <Text style={styles.changeBtnText}>
              {pickerOpen ? 'Done' : 'Change'}
            </Text>
          </Pressable>
        </View>

        <Text style={styles.stopName}>{targetStop?.name ?? 'No stop selected'}</Text>
        <Text style={styles.stopCue}>
          Landmark cue: {targetStop?.accessibility.landmarkAudioCue}
        </Text>

        {pickerOpen && (
          <View style={styles.pickerBox}>
            <TextInput
              style={styles.searchInput}
              value={stopSearch}
              onChangeText={setStopSearch}
              placeholder="Search stop name..."
              placeholderTextColor={COLORS.textMuted}
              accessibilityLabel="Search destination stop"
            />
            {cityPack.stops
              .filter(
                (s) =>
                  s.id === targetStop?.id ||
                  !stopSearch.trim() ||
                  s.name.toLowerCase().includes(stopSearch.trim().toLowerCase()),
              )
              .slice(0, 8)
              .map((stop) => {
                const selected = stop.id === targetStop?.id;
                return (
                  <Pressable
                    key={stop.id}
                    style={[styles.stopOption, selected && styles.stopSelected]}
                    onPress={() => {
                      setSelectedStopId(stop.id);
                      setPickerOpen(false);
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                  >
                    <Text style={selected ? styles.stopSelectedText : styles.stopText}>
                      {stop.name}
                    </Text>
                    {selected && (
                      <Ionicons name="checkmark" size={16} color={COLORS.white} />
                    )}
                  </Pressable>
                );
              })}
          </View>
        )}
      </View>

      <Pressable
        style={[styles.primaryBtn, tracking && styles.stopBtn]}
        onPress={() => void toggleTracking()}
        accessibilityRole="button"
        accessibilityLabel={
          tracking ? 'Stop live trip alerts' : 'Start live trip alerts'
        }
      >
        <Ionicons
          name={tracking ? 'stop-circle-outline' : 'play-circle-outline'}
          size={20}
          color={COLORS.white}
        />
        <Text style={styles.primaryBtnText}>
          {tracking ? 'Stop Live Alerts' : 'Start Live Trip Alerts'}
        </Text>
      </Pressable>

      <Pressable
        style={styles.completeBtn}
        onPress={() => void handleConfirmAlighted()}
        accessibilityRole="button"
        accessibilityLabel="Confirm alighted and complete accessible trip"
      >
        <Ionicons name="checkmark-done-circle-outline" size={20} color={COLORS.white} />
        <Text style={styles.primaryBtnText}>Confirm Alighted (Complete Trip)</Text>
      </Pressable>

      <View style={styles.card}>
        <Text style={styles.simTitle}>Indoor / Demo Alert Simulator</Text>
        <Text style={styles.simSub}>
          Preview the 2-stage audio, visual, and haptic arrival alerts without moving.
        </Text>
        <View style={styles.simRow}>
          <Pressable
            style={styles.prepareBtn}
            onPress={() => void triggerStageAlert('prepare', 380)}
            accessibilityRole="button"
          >
            <Text style={styles.simBtnText}>Sim 400m Prepare</Text>
          </Pressable>
          <Pressable
            style={styles.alightBtn}
            onPress={() => void triggerStageAlert('alight_now', 140)}
            accessibilityRole="button"
          >
            <Text style={styles.simBtnText}>Sim 180m Alight</Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: SPACE.lg, gap: SPACE.md },
  heroCard: {
    borderRadius: RADIUS.lg,
    padding: SPACE.lg,
    gap: SPACE.md,
    ...SHADOW.card,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heroStageLabel: {
    color: COLORS.white,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    fontFamily: FONT.family,
  },
  heroStatus: { color: COLORS.white, fontSize: 16, fontWeight: '700', lineHeight: 22, fontFamily: FONT.family },
  stepperRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.22)',
  },
  stepItem: { alignItems: 'center', gap: 4 },
  stepDot: {
    width: 10,
    height: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.35)',
  },
  stepDotActive: { backgroundColor: COLORS.white },
  stepLabel: { color: COLORS.white, fontSize: 11, fontWeight: '600' },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    gap: 8,
    ...SHADOW.card,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  destTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardTitle: { fontSize: 13, fontWeight: '700', color: COLORS.textSecondary },
  changeBtn: {
    backgroundColor: COLORS.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
  },
  changeBtnText: { color: COLORS.primaryDark, fontSize: 12, fontWeight: '700' },
  stopName: { fontSize: 17, fontWeight: '800', color: COLORS.text },
  stopCue: { fontSize: 13, color: COLORS.textSecondary },
  pickerBox: { gap: 6, marginTop: 6 },
  searchInput: {
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    color: COLORS.text,
  },
  stopOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: COLORS.surfaceMuted,
    padding: 10,
    borderRadius: RADIUS.sm,
  },
  stopSelected: { backgroundColor: COLORS.primary },
  stopText: { fontSize: 14, color: COLORS.text, fontWeight: '600' },
  stopSelectedText: { fontSize: 14, color: COLORS.white, fontWeight: '700' },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.primary,
    paddingVertical: 14,
    borderRadius: RADIUS.md,
    ...SHADOW.card,
  },
  stopBtn: { backgroundColor: COLORS.danger },
  completeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.accent,
    paddingVertical: 14,
    borderRadius: RADIUS.md,
    ...SHADOW.card,
  },
  primaryBtnText: { color: COLORS.white, fontSize: 15, fontWeight: '700' },
  simTitle: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  simSub: { fontSize: 12, color: COLORS.textSecondary },
  simRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  prepareBtn: {
    flex: 1,
    backgroundColor: COLORS.warning,
    paddingVertical: 11,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  alightBtn: {
    flex: 1,
    backgroundColor: COLORS.danger,
    paddingVertical: 11,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  simBtnText: { color: COLORS.white, fontSize: 13, fontWeight: '700' },
});
