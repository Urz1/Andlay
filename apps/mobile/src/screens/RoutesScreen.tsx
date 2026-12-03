import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  buildEtaEstimate,
  filterRoutesForProfiles,
  formatEtaSourceLabel,
} from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';
import { announceMultimodal } from '../services/SpeechService';

interface RoutesScreenProps {
  onNavigateToOnboard?: () => void;
}

export function RoutesScreen({ onNavigateToOnboard }: RoutesScreenProps) {
  const {
    cityPack,
    profiles,
    etas,
    refreshData,
    setSelectedStopId,
    reportBusBeacon,
    t,
  } = useAccessibility();
  const [expandedRouteId, setExpandedRouteId] = useState<string | null>(null);
  const [beaconFeedback, setBeaconFeedback] = useState<string | null>(null);

  const stopsById = useMemo(
    () => new Map(cityPack.stops.map((s) => [s.id, s])),
    [cityPack.stops],
  );

  const etaByRouteId = useMemo(
    () => new Map(etas.map((e) => [e.routeId, e])),
    [etas],
  );

  const visibleRoutes = useMemo(
    () => filterRoutesForProfiles(cityPack.routes, stopsById, profiles),
    [cityPack.routes, stopsById, profiles],
  );

  const hiddenCount = cityPack.routes.length - visibleRoutes.length;
  const fallbackModes = cityPack.city.enabledModes.filter(
    (m) => m === 'wav_ride' || m === 'assist_ride' || m === 'e_bajaj',
  );

  const handleReportBeacon = async (routeId: string, code: string) => {
    const ok = await reportBusBeacon(routeId, 2);
    const msg = ok
      ? `Live crowd beacon sent for ${code} (2 min).`
      : `Could not reach API for ${code} beacon.`;
    setBeaconFeedback(msg);
    await announceMultimodal({
      message: msg,
      profiles,
      language: t.ttsLocale,
      haptic: ok ? 'arrival' : 'error',
    });
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.heading} accessibilityRole="header">
          {t.tabs.routes} ({cityPack.city.name})
        </Text>
        <Pressable
          style={styles.refreshBtn}
          onPress={() => void refreshData()}
          accessibilityRole="button"
          accessibilityLabel="Refresh live ETAs"
        >
          <Text style={styles.refreshText}>Refresh</Text>
        </Pressable>
      </View>

      <Text style={styles.caption}>
        Showing {visibleRoutes.length} of {cityPack.routes.length} routes · Profiles:{' '}
        {profiles.join(', ')}
      </Text>

      {beaconFeedback && (
        <View style={styles.feedbackBanner} accessible accessibilityLiveRegion="polite">
          <Text style={styles.feedbackText}>{beaconFeedback}</Text>
        </View>
      )}

      {visibleRoutes.map((route) => {
        const isDemo = Boolean((cityPack.city as { demo?: boolean }).demo);
        const eta =
          etaByRouteId.get(route.id) ??
          buildEtaEstimate({ route, stopId: route.stopIds[0], isDemo });
        const sourceLabel = formatEtaSourceLabel(eta.dataSource);
        const expanded = expandedRouteId === route.id;
        const summary = `${route.code} ${route.name}. Next arrival in ${eta.minutesAway} minutes. Source: ${sourceLabel}. ${
          route.vehicleAccessibility.rampOrLift
            ? 'Wheelchair ramp available.'
            : 'High-step vehicle, no ramp.'
        }`;

        return (
          <View key={route.id} style={[styles.card, { borderLeftColor: route.colorHex }]}>
            <Pressable
              onPress={() => {
                setExpandedRouteId(expanded ? null : route.id);
                void announceMultimodal({
                  message: summary,
                  profiles,
                  language: t.ttsLocale,
                  haptic: 'arrival',
                });
              }}
              accessibilityRole="button"
              accessibilityLabel={summary}
              accessibilityHint="Double tap to expand stops and live actions"
            >
              <Text style={styles.routeTitle}>
                {route.code} — {route.name}
              </Text>
              <View style={styles.etaRow}>
                <Text style={styles.meta}>
                  ETA: {eta.minutesAway} min · {route.fareEstimateLocal} {route.currency}
                </Text>
                <View
                  style={styles.sourceBadge}
                  accessible
                  accessibilityLabel={`ETA source: ${sourceLabel}`}
                >
                  <Text style={styles.sourceBadgeText}>{sourceLabel}</Text>
                </View>
              </View>
              <Text style={styles.badges}>
                Floor: {route.vehicleAccessibility.floorType} | Audio:{' '}
                {route.vehicleAccessibility.audioStopAnnouncements ? 'Yes' : 'App-assisted'} |
                Crowding: {route.vehicleAccessibility.crowdingLevel}
              </Text>
            </Pressable>

            {expanded && (
              <View style={styles.expandedSection}>
                <Text style={styles.expandedTitle}>
                  Stops on {route.code}:{' '}
                  {route.stopIds
                    .map((id) => stopsById.get(id)?.name ?? id)
                    .join(' → ')}
                </Text>
                <View style={styles.routeActionRow}>
                  <Pressable
                    style={styles.beaconBtn}
                    onPress={() => void handleReportBeacon(route.id, route.code)}
                    accessibilityRole="button"
                    accessibilityLabel={`Report ${route.code} arriving in 2 minutes`}
                  >
                    <Text style={styles.btnText}>Report Bus Seen (2m)</Text>
                  </Pressable>
                  {onNavigateToOnboard && (
                    <Pressable
                      style={styles.onboardBtn}
                      onPress={() => {
                        const dest = route.stopIds[route.stopIds.length - 1];
                        if (dest) setSelectedStopId(dest);
                        onNavigateToOnboard();
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Track ${route.code} in On-Board Alerts`}
                    >
                      <Text style={styles.btnText}>Track On-Board</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            )}
          </View>
        );
      })}

      {hiddenCount > 0 && fallbackModes.length > 0 && (
        <View style={styles.fallbackCard} accessible>
          <Text style={styles.fallbackTitle}>
            Multimodal Accessible Fallback ({hiddenCount} inaccessible bus route hidden)
          </Text>
          <Text style={styles.meta}>
            Step-free alternatives in {cityPack.city.name}: {fallbackModes.join(', ')}
          </Text>
        </View>
      )}

      <Text style={styles.subheading} accessibilityRole="header">
        Audited Stops ({cityPack.stops.length})
      </Text>
      {cityPack.stops.map((stop) => (
        <View
          key={stop.id}
          style={styles.stopCard}
          accessible
          accessibilityLabel={`${stop.name}. Wheelchair boarding ${stop.accessibility.wheelchairBoarding}. Tactile paving ${stop.accessibility.tactilePavingStatus}. ${stop.accessibility.landmarkAudioCue}`}
        >
          <Text style={styles.stopTitle}>{stop.name}</Text>
          <Text style={styles.meta}>
            Boarding: {stop.accessibility.wheelchairBoarding} · Curb ramp:{' '}
            {stop.accessibility.curbRampSlopeOk === 'unaudited'
              ? 'unaudited'
              : stop.accessibility.curbRampSlopeOk
                ? 'OK'
                : 'Missing/Steep'}{' '}
            · Tactile: {stop.accessibility.tactilePavingStatus}
          </Text>
          <Text style={styles.cue}>{stop.accessibility.landmarkAudioCue}</Text>
          {onNavigateToOnboard && (
            <Pressable
              style={styles.stopAlertBtn}
              onPress={() => {
                setSelectedStopId(stop.id);
                onNavigateToOnboard();
              }}
              accessibilityRole="button"
              accessibilityLabel={`Set ${stop.name} as On-Board alert destination`}
            >
              <Text style={styles.stopAlertText}>Set as On-Board Alert Stop</Text>
            </Pressable>
          )}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  heading: { fontSize: 21, fontWeight: '700', color: '#0F172A', flex: 1 },
  refreshBtn: {
    backgroundColor: '#0F766E',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  refreshText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  subheading: { fontSize: 18, fontWeight: '700', color: '#0F172A', marginTop: 8 },
  caption: { fontSize: 14, color: '#475569' },
  feedbackBanner: {
    backgroundColor: '#DCFCE7',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  feedbackText: { color: '#166534', fontWeight: '600', fontSize: 14 },
  card: {
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 10,
    borderLeftWidth: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    gap: 4,
  },
  routeTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  etaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  sourceBadge: {
    backgroundColor: '#E2E8F0',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  sourceBadgeText: { fontSize: 12, fontWeight: '700', color: '#1E293B' },
  meta: { fontSize: 14, color: '#334155' },
  badges: { fontSize: 13, color: '#0F766E', fontWeight: '600' },
  expandedSection: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 8,
  },
  expandedTitle: { fontSize: 13, color: '#1E293B', fontWeight: '600' },
  routeActionRow: { flexDirection: 'row', gap: 8 },
  beaconBtn: {
    flex: 1,
    backgroundColor: '#1D4ED8',
    padding: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  onboardBtn: {
    flex: 1,
    backgroundColor: '#0F766E',
    padding: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  btnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  fallbackCard: {
    backgroundColor: '#FEF3C7',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FCD34D',
    gap: 4,
  },
  fallbackTitle: { fontSize: 14, fontWeight: '700', color: '#92400E' },
  stopCard: {
    backgroundColor: '#F8FAFC',
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    gap: 4,
  },
  stopTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  cue: { fontSize: 14, color: '#1E293B', fontStyle: 'italic' },
  stopAlertBtn: {
    marginTop: 6,
    backgroundColor: '#E2E8F0',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  stopAlertText: { color: '#0F172A', fontSize: 13, fontWeight: '700' },
});
