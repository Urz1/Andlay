import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { haversineMeters } from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';
import { announceMultimodal } from '../services/SpeechService';
import { recordCompletedAccessibleTrip } from '../services/TransitApiClient';

const PREPARE_RADIUS_METERS = 400;
const ALIGHT_RADIUS_METERS = 180;

type AlertStage = 'idle' | 'tracking' | 'prepare' | 'alight_now' | 'completed';

export function OnboardTrackerScreen() {
  const { cityPack, profiles, t, selectedStopId, setSelectedStopId } = useAccessibility();
  const [tracking, setTracking] = useState(false);
  const [stage, setStage] = useState<AlertStage>('idle');
  const [statusText, setStatusText] = useState('Idle. Select your destination stop.');
  const subscriptionRef = useRef<Location.LocationSubscription | null>(null);
  const prepareAlertedRef = useRef(false);
  const alightAlertedRef = useRef(false);

  const targetStop =
    cityPack.stops.find((s) => s.id === selectedStopId) ?? cityPack.stops[0];

  useEffect(() => {
    setStage('idle');
    setStatusText('Idle. Select your destination stop.');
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
      setStatusText('On-board alerts stopped.');
      return;
    }

    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      const msg = 'Location permission is required for on-board next-stop alerts.';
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
      message: `On-board alerts active for ${targetStop.name}.`,
      profiles,
      language: t.ttsLocale,
      haptic: 'arrival',
    });

    subscriptionRef.current = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: 5000,
        distanceInterval: 25,
      },
      (loc) => {
        if (targetStop.lat === null || targetStop.lon === null) {
          setStatusText(
            `${targetStop.name}: GPS coordinates unaudited — complete field audit CSV.`,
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
  };

  const bannerStyle =
    stage === 'alight_now'
      ? styles.alightBanner
      : stage === 'prepare'
        ? styles.prepareBanner
        : stage === 'completed'
          ? styles.completedBanner
          : styles.statusBox;

  const bannerTextStyle =
    stage === 'prepare' || stage === 'alight_now'
      ? styles.darkBannerText
      : styles.statusText;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.heading} accessibilityRole="header">
        On-Board Next-Stop Alerts
      </Text>
      <Text style={styles.caption}>
        2-stage audio, high-contrast visual, and haptic alerts (400m prepare + 180m
        alight) with landmark cues.
      </Text>

      <View
        style={bannerStyle}
        accessible
        accessibilityLiveRegion="assertive"
        accessibilityLabel={`Tracker status: ${statusText}`}
      >
        <Text style={bannerTextStyle}>{statusText}</Text>
      </View>

      <Text style={styles.subheading}>Destination Stop</Text>
      {cityPack.stops.map((stop) => {
        const selected = stop.id === targetStop?.id;
        return (
          <Pressable
            key={stop.id}
            style={[styles.stopOption, selected && styles.stopSelected]}
            onPress={() => setSelectedStopId(stop.id)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={`Destination ${stop.name}`}
          >
            <Text style={selected ? styles.stopSelectedText : styles.stopText}>
              {stop.name}
            </Text>
          </Pressable>
        );
      })}

      <Pressable
        style={[styles.actionButton, tracking && styles.stopButton]}
        onPress={() => void toggleTracking()}
        accessibilityRole="button"
        accessibilityLabel={
          tracking ? 'Stop on-board alerts' : 'Start on-board next-stop alerts'
        }
      >
        <Text style={styles.actionText}>
          {tracking ? 'Stop Alerts' : 'Start On-Board Alerts'}
        </Text>
      </Pressable>

      <View style={styles.demoRow}>
        <Pressable
          style={styles.prepareBtn}
          onPress={() => void triggerStageAlert('prepare', 380)}
          accessibilityRole="button"
          accessibilityLabel="Simulate 400m prepare alert"
        >
          <Text style={styles.demoBtnText}>Sim 400m Prepare</Text>
        </Pressable>
        <Pressable
          style={styles.alightBtn}
          onPress={() => void triggerStageAlert('alight_now', 140)}
          accessibilityRole="button"
          accessibilityLabel="Simulate 140m alight now alert"
        >
          <Text style={styles.demoBtnText}>Sim Alight Now</Text>
        </Pressable>
      </View>

      <Pressable
        style={styles.completeBtn}
        onPress={() => void handleConfirmAlighted()}
        accessibilityRole="button"
        accessibilityLabel="Confirm alighted and complete accessible trip"
      >
        <Text style={styles.actionText}>Confirm Alighted (Complete Trip)</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  heading: { fontSize: 22, fontWeight: '700', color: '#0F172A' },
  subheading: { fontSize: 16, fontWeight: '700', color: '#1E293B' },
  caption: { fontSize: 14, color: '#475569' },
  statusBox: {
    backgroundColor: '#1E293B',
    padding: 16,
    borderRadius: 12,
  },
  prepareBanner: {
    backgroundColor: '#FDE047',
    padding: 16,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#CA8A04',
  },
  alightBanner: {
    backgroundColor: '#FCA5A5',
    padding: 16,
    borderRadius: 12,
    borderWidth: 3,
    borderColor: '#B91C1C',
  },
  completedBanner: {
    backgroundColor: '#065F46',
    padding: 16,
    borderRadius: 12,
  },
  statusText: { color: '#F8FAFC', fontSize: 16, fontWeight: '600' },
  darkBannerText: { color: '#0F172A', fontSize: 16, fontWeight: '700' },
  stopOption: {
    padding: 14,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
  },
  stopSelected: {
    backgroundColor: '#0F766E',
  },
  stopText: { color: '#0F172A', fontSize: 15, fontWeight: '600' },
  stopSelectedText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  actionButton: {
    backgroundColor: '#0F766E',
    paddingVertical: 16,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 4,
  },
  stopButton: { backgroundColor: '#B91C1C' },
  demoRow: { flexDirection: 'row', gap: 8 },
  prepareBtn: {
    flex: 1,
    backgroundColor: '#CA8A04',
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
  },
  alightBtn: {
    flex: 1,
    backgroundColor: '#1D4ED8',
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
  },
  demoBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  completeBtn: {
    backgroundColor: '#047857',
    paddingVertical: 15,
    borderRadius: 10,
    alignItems: 'center',
  },
  actionText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
});
