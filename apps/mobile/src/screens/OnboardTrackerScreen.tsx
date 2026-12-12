import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import {
  haversineMeters,
  type LiveBusMarker,
  getRoutePatterns,
  type TransitStop,
  resolveToolProfile,
} from '@inclusive-mobility/shared';
import { JourneyMapCard } from '../components/JourneyMapCard';
import { ShowDriverCardModal } from '../components/ShowDriverCardModal';
import { useAccessibility } from '../context/AccessibilityContext';
import { announceMultimodal } from '../services/SpeechService';
import {
  fetchLiveDrivers,
  recordCompletedAccessibleTrip,
  sendDriverBoardingRequest,
  fetchBoardingRequestStatus,
  subscribeRiderApproachStream,
} from '../services/TransitApiClient';
import { COLORS, OVERLAY, FONT, RADIUS, SHADOW, SPACE } from '../theme/tokens';

const PREPARE_RADIUS_METERS = 400;
const ALIGHT_RADIUS_METERS = 180;
const DRIVER_STALE_MS = 90_000;

type AlertStage = 'idle' | 'tracking' | 'prepare' | 'alight_now' | 'completed';
type MovementTrend = 'approaching' | 'moving_away' | 'steady';

interface DriverTelemetry {
  marker: LiveBusMarker;
  distanceMeters: number | null;
  etaMinutes: number | null;
  isMoving: boolean;
  trend: MovementTrend;
  lastMovedAtMs: number;
  receivedAtMs: number;
}

function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} km`;
  }
  return `${Math.round(meters)} m`;
}

export function OnboardTrackerScreen() {
  const {
    cityPack,
    profiles,
    routineConfig,
    t,
    selectedStopId,
    setSelectedStopId,
    localHazards,
  } = useAccessibility();

  const [alertsArmed, setAlertsArmed] = useState(false);
  const [driverCardOpen, setDriverCardOpen] = useState(false);
  const [stage, setStage] = useState<AlertStage>('idle');
  const [statusText, setStatusText] = useState(
    'Listening for live driver movement in this city...',
  );
  const [streamConnected, setStreamConnected] = useState(false);
  const [driversById, setDriversById] = useState<Record<string, DriverTelemetry>>({});
  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(null);
  const [stopSearch, setStopSearch] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [rampRequestStatus, setRampRequestStatus] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const subscriptionRef = useRef<Location.LocationSubscription | null>(null);
  const prepareAlertedRef = useRef(false);
  const alightAlertedRef = useRef(false);
  const prevSamplesRef = useRef<
    Record<string, { lat: number; lon: number; dist: number | null; lastMovedAtMs: number }>
  >({});

  // No stop is assumed: until a trip is planned or a stop is chosen the rider is asked to pick one.
  const targetStop = cityPack.stops.find((s) => s.id === selectedStopId);

  const triggerStageAlert = useCallback(
    async (nextStage: 'prepare' | 'alight_now', meters: number, routeCode?: string) => {
      if (!targetStop) return;
      setStage(nextStage);
      const rawCue = targetStop.accessibility.landmarkAudioCue ?? '';
      // Internal audit notes are not for riders.
      const cue = /unaudited|pending|verification/i.test(rawCue) ? '' : rawCue;
      const busPrefix = routeCode ? `Bus ${routeCode}: ` : '';
      const msg =
        nextStage === 'prepare'
          ? `${busPrefix}Get ready — ${targetStop.name} in ${meters} meters.`
          : `${busPrefix}${t.approachingStop(targetStop.name, meters)} ${cue}`;
      setStatusText(msg);
      await announceMultimodal({
        message: msg,
        profiles,
        language: t.ttsLocale,
        haptic: nextStage === 'prepare' ? 'approaching_stop' : 'alight_now',
      });
    },
    [profiles, t, targetStop],
  );

  // Reset per-city state when switching cities
  useEffect(() => {
    setStage('idle');
    setAlertsArmed(false);
    setDriversById({});
    setSelectedDriverId(null);
    prevSamplesRef.current = {};
    prepareAlertedRef.current = false;
    alightAlertedRef.current = false;
    setStatusText('Listening for live driver movement in this city...');
    setPickerOpen(false);
  }, [cityPack.city.id]);

  // Reset approach alert latches when target stop changes
  useEffect(() => {
    prepareAlertedRef.current = false;
    alightAlertedRef.current = false;
    if (stage === 'prepare' || stage === 'alight_now' || stage === 'completed') {
      setStage(Object.keys(driversById).length > 0 ? 'tracking' : 'idle');
    }
  }, [targetStop?.id]);

  // Clean up device GPS watcher on unmount
  useEffect(() => {
    return () => {
      subscriptionRef.current?.remove();
    };
  }, []);

  const ingestDriverMarker = useCallback(
    (marker: LiveBusMarker) => {
      const now = Date.now();
      const stopLat = targetStop?.lat ?? null;
      const stopLon = targetStop?.lon ?? null;
      const dist =
        stopLat !== null && stopLon !== null
          ? Math.round(haversineMeters(marker.lat, marker.lon, stopLat, stopLon))
          : null;

      const prev = prevSamplesRef.current[marker.driverId];
      const movedMeters = prev
        ? haversineMeters(prev.lat, prev.lon, marker.lat, marker.lon)
        : 0;
      const isMoving = marker.speedKmh >= 1.5 || movedMeters >= 3;
      const lastMovedAtMs = isMoving
        ? now
        : prev?.lastMovedAtMs ?? (marker.speedKmh >= 1.5 ? now : 0);

      let trend: MovementTrend = 'steady';
      if (prev && prev.dist !== null && dist !== null) {
        const delta = prev.dist - dist;
        if (delta >= 3) trend = 'approaching';
        else if (delta <= -3) trend = 'moving_away';
      }

      prevSamplesRef.current[marker.driverId] = {
        lat: marker.lat,
        lon: marker.lon,
        dist,
        lastMovedAtMs,
      };

      const effectiveSpeedKmh = marker.speedKmh > 2 ? marker.speedKmh : 18;
      const etaMinutes =
        dist !== null
          ? Math.max(1, Math.round(dist / ((effectiveSpeedKmh * 1000) / 60)))
          : null;

      const telemetry: DriverTelemetry = {
        marker: {
          ...marker,
          distanceMeters: dist ?? marker.distanceMeters,
          etaMinutes: etaMinutes ?? marker.etaMinutes,
          headingTowardRider: trend === 'approaching' || isMoving,
        },
        distanceMeters: dist,
        etaMinutes,
        isMoving,
        trend,
        lastMovedAtMs,
        receivedAtMs: now,
      };

      setDriversById((curr) => ({
        ...curr,
        [marker.driverId]: telemetry,
      }));
      setStreamConnected(true);
    },
    [targetStop?.lat, targetStop?.lon],
  );

  // Always-on automatic live driver stream & initial fetch
  useEffect(() => {
    let active = true;
    const stopCoords =
      targetStop?.lat !== null &&
      targetStop?.lat !== undefined &&
      targetStop?.lon !== null &&
      targetStop?.lon !== undefined
        ? { lat: targetStop.lat, lon: targetStop.lon }
        : undefined;

    void fetchLiveDrivers(cityPack.city.id, stopCoords).then((initial) => {
      if (!active) return;
      initial.forEach((m) => ingestDriverMarker(m));
    });

    const unsubscribe = subscribeRiderApproachStream({
      cityId: cityPack.city.id,
      stopId: targetStop?.id,
      profile: resolveToolProfile(profiles),
      connectTimeoutMs: 6000,
      onConnected: () => {
        if (active) setStreamConnected(true);
      },
      onDriverPosition: (marker) => {
        if (!active) return;
        ingestDriverMarker(marker);
      },
      onDriverOffline: ({ driverId }) => {
        if (!active) return;
        delete prevSamplesRef.current[driverId];
        setDriversById((curr) => {
          if (!(driverId in curr)) return curr;
          const next = { ...curr };
          delete next[driverId];
          return next;
        });
      },
      onCorridorHazard: (hazard) => {
        void announceMultimodal({
          message: `Corridor hazard: ${hazard.category.replace(/_/g, ' ')} — ${hazard.description}`,
          profiles,
          language: t.ttsLocale,
          haptic: 'hazard_alert',
          priority: 'high',
        });
      },
      onDisconnectFallback: () => {
        if (!active) return;
        setStreamConnected(false);
      },
    });

    // Safety net: even if the live stream drops, the card still refreshes every few seconds.
    const poll = setInterval(() => {
      void fetchLiveDrivers(cityPack.city.id, stopCoords).then((list) => {
        if (!active) return;
        list.forEach((m) => ingestDriverMarker(m));
      });
    }, 4000);

    return () => {
      active = false;
      clearInterval(poll);
      unsubscribe();
    };
  }, [
    cityPack.city.id,
    targetStop?.id,
    targetStop?.lat,
    targetStop?.lon,
    profiles,
    t.ttsLocale,
    ingestDriverMarker,
  ]);

  // Prune stale drivers and refresh elapsed "Xs ago" display while drivers are online
  const activeDrivers = useMemo(() => {
    const list = Object.values(driversById).filter(
      (d) => nowMs - d.receivedAtMs <= DRIVER_STALE_MS,
    );
    return list.sort((a, b) => {
      if (a.distanceMeters !== null && b.distanceMeters !== null) {
        return a.distanceMeters - b.distanceMeters;
      }
      return b.receivedAtMs - a.receivedAtMs;
    });
  }, [driversById, nowMs]);

  useEffect(() => {
    const hasDrivers = Object.keys(driversById).length > 0;
    if (!hasDrivers) return;
    const timer = setInterval(() => {
      const tNow = Date.now();
      setNowMs(tNow);
      setDriversById((curr) => {
        let changed = false;
        const next: Record<string, DriverTelemetry> = {};
        for (const [id, entry] of Object.entries(curr)) {
          if (tNow - entry.receivedAtMs <= DRIVER_STALE_MS) {
            next[id] = entry;
          } else {
            changed = true;
            delete prevSamplesRef.current[id];
          }
        }
        return changed ? next : curr;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [Object.keys(driversById).length]);

  const trackedDriver = useMemo(() => {
    if (selectedDriverId) {
      const match = activeDrivers.find((d) => d.marker.driverId === selectedDriverId);
      if (match) return match;
    }
    return activeDrivers[0] ?? null;
  }, [activeDrivers, selectedDriverId]);

  // Automatic live movement detection + geofence stage progression from the tracked driver
  useEffect(() => {
    if (!targetStop || stage === 'completed') return;

    if (!trackedDriver) {
      if (!alertsArmed) {
        setStage('idle');
        setStatusText(
          'Waiting for your bus',
        );
      }
      return;
    }

    const { marker, distanceMeters, etaMinutes, isMoving, trend } = trackedDriver;
    if (distanceMeters !== null) {
      if (distanceMeters <= ALIGHT_RADIUS_METERS && !alightAlertedRef.current) {
        alightAlertedRef.current = true;
        void triggerStageAlert('alight_now', distanceMeters, marker.routeCode);
        return;
      }
      if (distanceMeters <= PREPARE_RADIUS_METERS && !prepareAlertedRef.current) {
        prepareAlertedRef.current = true;
        void triggerStageAlert('prepare', distanceMeters, marker.routeCode);
        return;
      }
      if (
        alightAlertedRef.current &&
        distanceMeters > ALIGHT_RADIUS_METERS + 120 &&
        trend === 'moving_away'
      ) {
        setStage('tracking');
        setStatusText(
          `Bus ${marker.routeCode} has passed ${targetStop.name}. Still on board? Tap "I Got Off" when you leave.`,
        );
        return;
      }
      if (!alightAlertedRef.current && !prepareAlertedRef.current) {
        setStage('tracking');
        const speedLabel = `${Math.round(marker.speedKmh)} km/h`;
        const trendLabel =
          trend === 'approaching'
            ? 'approaching your stop'
            : trend === 'moving_away'
              ? 'moving away from stop'
              : isMoving
                ? 'moving along corridor'
                : 'stopped';
        const etaPart = etaMinutes ? ` (~${etaMinutes} min)` : '';
        setStatusText(
          `Bus ${marker.routeCode} · ${speedLabel} · ${formatDistance(distanceMeters)} from ${targetStop.name}${etaPart} — ${trendLabel}`,
        );
      }
    } else {
      setStage('tracking');
      setStatusText(
        `Bus ${marker.routeCode} is live (${Math.round(marker.speedKmh)} km/h) — select a mapped stop to measure approach distance.`,
      );
    }
  }, [trackedDriver, targetStop, stage, alertsArmed, triggerStageAlert]);

  const handleConfirmAlighted = async () => {
    subscriptionRef.current?.remove();
    subscriptionRef.current = null;
    setAlertsArmed(false);
    setStage('completed');
    const updatedTotal = await recordCompletedAccessibleTrip();
    const stopLabel = targetStop?.name ?? 'destination';
    const msg = updatedTotal
      ? `Trip completed at ${stopLabel}. SDG 11 accessible trips: ${updatedTotal.toLocaleString()}.`
      : `Trip completed at ${stopLabel}.`;
    setStatusText(msg);
    await announceMultimodal({
      message: msg,
      profiles,
      language: t.ttsLocale,
      haptic: 'arrival',
    });
  };

  const toggleAlertsArmed = async () => {
    if (alertsArmed) {
      subscriptionRef.current?.remove();
      subscriptionRef.current = null;
      setAlertsArmed(false);
      if (!trackedDriver) {
        setStage('idle');
        setStatusText('Stop-arrival alerts paused. Still listening for live driver updates.');
      }
      return;
    }

    prepareAlertedRef.current = false;
    alightAlertedRef.current = false;
    setAlertsArmed(true);
    setStage('tracking');

    if (targetStop) {
      await announceMultimodal({
        message: `Watching ${targetStop.name} using live driver telemetry and GPS.`,
        profiles,
        language: t.ttsLocale,
        haptic: 'arrival',
      });
    }

    // Also attach device GPS if available (non-blocking if browser denies GPS)
    try {
      const res = await Location.requestForegroundPermissionsAsync();
      if (res.status === 'granted') {
        subscriptionRef.current = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: 5000,
            distanceInterval: 25,
          },
          (loc) => {
            if (!targetStop || targetStop.lat === null || targetStop.lon === null) return;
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
            } else if (!trackedDriver && !alightAlertedRef.current) {
              setStatusText(`Your GPS: ${formatDistance(dist)} from ${targetStop.name}`);
            }
          },
        );
      }
    } catch {
      // Live driver SSE stream continues even when device GPS is unavailable
    }
  };

  // Map stops: prefer tracked driver's route stops if mapped, otherwise targetStop + city stops
  const mapStops = useMemo<TransitStop[]>(() => {
    if (trackedDriver) {
      const route = cityPack.routes.find((r) => r.id === trackedDriver.marker.routeId);
      if (route) {
        const stopsById = new Map(cityPack.stops.map((s) => [s.id, s]));
        const routeStops = route.stopIds
          .map((id) => stopsById.get(id))
          .filter((s): s is TransitStop => Boolean(s));
        if (targetStop && !routeStops.some((s) => s.id === targetStop.id)) {
          routeStops.push(targetStop);
        }
        if (routeStops.length > 0) return routeStops;
      }
    }
    // No bus picked yet: draw a route that serves the stop so the rider sees the line.
    if (targetStop) {
      const stopsById = new Map(cityPack.stops.map((s) => [s.id, s]));
      let best: TransitStop[] = [];
      for (const r of cityPack.routes) {
        for (const pat of getRoutePatterns(r)) {
          if (!pat.stopIds.includes(targetStop.id)) continue;
          const line = pat.stopIds
            .map((id) => stopsById.get(id))
            .filter((s): s is TransitStop => Boolean(s) && s!.lat !== null && s!.lon !== null);
          if (line.length > best.length) best = line;
        }
      }
      if (best.length > 1) return best;
      return [targetStop];
    }
    return [];
  }, [trackedDriver, cityPack.routes, cityPack.stops, targetStop]);

  const liveMapBuses = useMemo(
    () => activeDrivers.map((d) => d.marker),
    [activeDrivers],
  );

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

  const secondsAgo = trackedDriver
    ? Math.max(0, Math.round((nowMs - trackedDriver.receivedAtMs) / 1000))
    : null;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View
        style={[styles.heroCard, { backgroundColor: heroColor }]}
        accessible
        accessibilityLiveRegion="assertive"
      >
        <View style={styles.heroTop}>
          <Ionicons name="navigate-circle" size={24} color={COLORS.white} />
          <Text style={styles.heroStageLabel}>
            {stage === 'idle'
              ? 'LIVE DRIVER & STOP TRACKER'
              : stage === 'tracking'
                ? trackedDriver?.isMoving
                  ? 'LIVE DRIVER MOVING'
                  : 'DRIVER CONNECTED'
                : stage === 'prepare'
                  ? `GET READY (${PREPARE_RADIUS_METERS}m AWAY)`
                  : stage === 'alight_now'
                    ? `GET OFF NOW (${ALIGHT_RADIUS_METERS}m)`
                    : 'TRIP FINISHED'}
          </Text>
          <View style={styles.streamBadge}>
            <View
              style={[
                styles.streamDot,
                { backgroundColor: streamConnected || trackedDriver ? '#34D399' : '#94A3B8' },
              ]}
            />
            <Text style={styles.streamBadgeText}>
              {trackedDriver ? 'LIVE' : streamConnected ? 'READY' : 'SYNCING'}
            </Text>
          </View>
        </View>
        <Text style={styles.heroStatus}>
          {!targetStop
            ? trackedDriver
              ? `Bus ${trackedDriver.marker.routeCode ?? ''} is live in your city. Choose your stop to get arrival alerts.`.replace('  ', ' ')
              : streamConnected
                ? 'Connected. No bus is online right now. Choose your stop and we will tell you when one appears.'
                : 'Connecting to live buses...'
            : statusText}
        </Text>
        {trackedDriver && (trackedDriver.marker.driverName || trackedDriver.marker.vehiclePlate) && (
          <Text style={styles.heroStatus}>
            Your driver: {trackedDriver.marker.driverName ?? 'on this bus'}
            {trackedDriver.marker.vehiclePlate ? ` · Bus ${trackedDriver.marker.vehiclePlate}` : ''}
          </Text>
        )}

        <View style={styles.stepperRow}>
          {['On Bus', 'Get Ready', 'Exit Now', 'Arrived'].map((label, idx) => {
            const active = stageStep >= idx;
            return (
              <React.Fragment key={label}>
                {idx > 0 && (
                  <View
                    style={[
                      styles.stepConnector,
                      stageStep >= idx && styles.stepConnectorActive,
                    ]}
                  />
                )}
                <View style={styles.stepItem}>
                  <View style={[styles.stepDot, active && styles.stepDotActive]} />
                  <Text style={styles.stepLabel} maxFontSizeMultiplier={1.15} numberOfLines={1}>{label}</Text>
                </View>
              </React.Fragment>
            );
          })}
        </View>
      </View>

      {/* Real-time Driver Telemetry Card */}
      {trackedDriver && (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.destTitleRow}>
            <Ionicons
              name="bus"
              size={16}
              color={trackedDriver?.isMoving ? '#047857' : COLORS.primary}
            />
            <Text style={styles.cardTitle}>Live Driver Telemetry</Text>
          </View>
          <View
            style={[
              styles.motionPill,
              trackedDriver
                ? trackedDriver.isMoving
                  ? styles.motionPillMoving
                  : styles.motionPillSteady
                : styles.motionPillIdle,
            ]}
          >
            <Text
              style={[
                styles.motionPillText,
                trackedDriver
                  ? trackedDriver.isMoving
                    ? styles.motionPillTextMoving
                    : styles.motionPillTextSteady
                  : styles.motionPillTextIdle,
              ]}
            >
              {trackedDriver
                ? Date.now() - Date.parse(trackedDriver.marker.updatedAtIso) > 45_000
                  ? 'SIGNAL LOST'
                  : trackedDriver.isMoving
                    ? 'MOVING LIVE'
                    : 'STATIONARY'
                : 'NO ACTIVE DRIVER'}
            </Text>
          </View>
        </View>

        {trackedDriver ? (
          <>
            <View style={styles.telemetryGrid}>
              <View style={styles.telemetryBox}>
                <Text style={styles.telemetryLabel}>Bus / Route</Text>
                <Text style={styles.telemetryValue}>
                  {trackedDriver.marker.routeCode}
                </Text>
                {trackedDriver.marker.headsign ? (
                  <Text style={styles.telemetrySub} numberOfLines={1}>
                    {trackedDriver.marker.headsign}
                  </Text>
                ) : null}
              </View>
              <View style={styles.telemetryBox}>
                <Text style={styles.telemetryLabel}>Speed</Text>
                <Text style={styles.telemetryValue}>
                  {Math.round(trackedDriver.marker.speedKmh)} km/h
                </Text>
                <Text style={styles.telemetrySub}>
                  Heading {Math.round(trackedDriver.marker.headingDeg)}°
                </Text>
              </View>
              <View style={styles.telemetryBox}>
                <Text style={styles.telemetryLabel}>To Stop</Text>
                <Text style={styles.telemetryValue}>
                  {trackedDriver.distanceMeters !== null
                    ? formatDistance(trackedDriver.distanceMeters)
                    : '—'}
                </Text>
                <Text style={styles.telemetrySub}>
                  {trackedDriver.etaMinutes !== null
                    ? `~${trackedDriver.etaMinutes} min`
                    : 'Unmapped stop'}
                </Text>
              </View>
            </View>

            <View style={styles.telemetryFooter}>
              <Text style={styles.telemetryFooterText}>
                {trackedDriver.trend === 'approaching'
                  ? 'Approaching your stop'
                  : trackedDriver.trend === 'moving_away'
                    ? 'Moving away from stop'
                    : trackedDriver.isMoving
                      ? 'Moving along route'
                      : 'Paused at stop'}
              </Text>
              <Text style={styles.telemetryFooterMeta}>
                Driver {trackedDriver.marker.driverId} · Updated {secondsAgo}s ago
              </Text>
            </View>

            {trackedDriver.marker.accessibility && (
              <View style={styles.accBadgeRow}>
                {trackedDriver.marker.accessibility.wheelchairRamp && (
                  <View style={styles.accBadge}>
                    <Ionicons name="accessibility" size={12} color="#065F46" />
                    <Text style={styles.accBadgeText}>Wheelchair Ramp</Text>
                  </View>
                )}
                {trackedDriver.marker.accessibility.lowFloor && (
                  <View style={styles.accBadge}>
                    <Text style={styles.accBadgeText}>Low-Floor</Text>
                  </View>
                )}
                {trackedDriver.marker.accessibility.audioAnnouncements && (
                  <View style={styles.accBadge}>
                    <Text style={styles.accBadgeText}>Audio Alerts</Text>
                  </View>
                )}
                {trackedDriver.marker.accessibility.visualDisplay && (
                  <View style={styles.accBadge}>
                    <Text style={styles.accBadgeText}>Visual Screen</Text>
                  </View>
                )}
                {trackedDriver.marker.accessibility.prioritySeatingAvailable && (
                  <View style={styles.accBadge}>
                    <Text style={styles.accBadgeText}>Space Open</Text>
                  </View>
                )}
              </View>
            )}

            {(profiles.includes('step_free') || trackedDriver.marker.accessibility?.wheelchairRamp) && targetStop && (
              <Pressable
                style={styles.rampRequestBtn}
                onPress={() => {
                  void sendDriverBoardingRequest({
                    cityId: cityPack.city.id,
                    driverId: trackedDriver.marker.driverId,
                    routeId: trackedDriver.marker.routeId,
                    stopId: targetStop.id,
                    stopName: targetStop.name,
                    profiles,
                    note: 'Wheelchair ramp / boarding assistance requested',
                  }).then((req) => {
                    setRampRequestStatus(
                      req
                        ? `Ramp request sent to Bus ${trackedDriver.marker.routeCode} for ${targetStop.name}. Waiting for the driver to confirm.`
                        : 'Could not reach driver — show boarding card at the door.',
                    );
                    if (!req) return;
                    // Poll until the driver acknowledges, so the rider knows they were seen.
                    let tries = 0;
                    const timer = setInterval(() => {
                      tries += 1;
                      void fetchBoardingRequestStatus(req.id).then((latest) => {
                        if (latest?.status === 'acknowledged') {
                          clearInterval(timer);
                          setRampRequestStatus(
                            `Driver of Bus ${trackedDriver.marker.routeCode} has confirmed they will stop with the ramp.`,
                          );
                        }
                      });
                      if (tries >= 45) clearInterval(timer);
                    }, 4000);
                  });
                }}
                accessibilityRole="button"
              >
                <Ionicons name="accessibility" size={16} color={COLORS.white} />
                <Text style={styles.rampRequestBtnText}>
                  Request Wheelchair Ramp at {targetStop.name}
                </Text>
              </Pressable>
            )}
            {rampRequestStatus && (
              <Text style={styles.rampStatusText}>{rampRequestStatus}</Text>
            )}

            {activeDrivers.length > 1 && (
              <View style={styles.driverSwitchRow}>
                {activeDrivers.map((d) => {
                  const selected = d.marker.driverId === trackedDriver.marker.driverId;
                  return (
                    <Pressable accessibilityRole="button"
                      key={d.marker.driverId}
                      style={[styles.driverChip, selected && styles.driverChipActive]}
                      onPress={() => setSelectedDriverId(d.marker.driverId)}
                    >
                      <Text
                        style={[
                          styles.driverChipText,
                          selected && styles.driverChipTextActive,
                        ]}
                      >
                        Bus {d.marker.routeCode}
                        {d.distanceMeters !== null ? ` · ${formatDistance(d.distanceMeters)}` : ''}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </>
        ) : null}
      </View>
      )}

      {/* Live Map showing Target Stop + Real-Time Moving Drivers */}
      <JourneyMapCard
        stops={mapStops}
        liveBuses={liveMapBuses}
        hazards={localHazards}
        activeProfiles={profiles}
        height={230}
      />

      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.destTitleRow}>
            <Ionicons name="flag" size={16} color={COLORS.primary} />
            <Text style={styles.cardTitle}>Your Stop (Where to Get Off)</Text>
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

        <Text
          style={[
            styles.stopName,
            routineConfig.modeId === 'elderly_simplified' && { fontSize: 22 },
          ]}
        >
          {targetStop?.name ?? 'No stop selected'}
        </Text>
        <Text style={styles.stopCue}>
          {targetStop?.accessibility.opdVerified && targetStop.accessibility.landmarkAudioCue
            ? `Landmark: ${targetStop.accessibility.landmarkAudioCue}`
            : targetStop
              ? 'You get an alert as the bus nears.'
              : 'Tap Change, or plan a trip first, to choose where you get off.'}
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
        style={[styles.primaryBtn, alertsArmed && styles.stopBtn]}
        onPress={() => void toggleAlertsArmed()}
        accessibilityRole="button"
        accessibilityLabel={
          alertsArmed ? 'Pause device GPS watch' : 'Enable device GPS backup watch'
        }
      >
        <Ionicons
          name={alertsArmed ? 'stop-circle-outline' : 'radio-outline'}
          size={20}
          color={COLORS.white}
        />
        <Text style={styles.primaryBtnText}>
          {alertsArmed ? 'Pause Device GPS Backup' : 'Also Watch My Device GPS'}
        </Text>
      </Pressable>

      <Pressable
        style={[
          styles.completeBtn,
          routineConfig.modeId === 'elderly_simplified' && { minHeight: 58 },
        ]}
        onPress={() => void handleConfirmAlighted()}
        accessibilityRole="button"
        accessibilityLabel="I got off, finish trip"
      >
        <Ionicons name="checkmark-done-circle-outline" size={20} color={COLORS.white} />
        <Text
          style={[
            styles.primaryBtnText,
            routineConfig.modeId === 'elderly_simplified' && { fontSize: 18 },
          ]}
        >
          I Got Off (Finish Trip)
        </Text>
      </Pressable>

      {routineConfig.modeId === 'deaf_visual_haptic' && (
        <Pressable
          style={[
            styles.completeBtn,
            { backgroundColor: '#0F172A', borderWidth: 2, borderColor: '#38BDF8' },
          ]}
          onPress={() => setDriverCardOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Show Driver Card"
        >
          <Ionicons name="card" size={20} color="#FACC15" />
          <Text style={[styles.primaryBtnText, { color: '#FACC15' }]}>
            Show Driver Card (Visual &amp; Haptic)
          </Text>
        </Pressable>
      )}

      <ShowDriverCardModal
        visible={driverCardOpen}
        onClose={() => setDriverCardOpen(false)}
        destinationName={targetStop?.name ?? 'Next Stop'}
        routeCode={trackedDriver?.marker.routeCode}
        profiles={profiles}
      />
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
  heroCard: {
    borderRadius: RADIUS.lg,
    padding: SPACE.lg,
    gap: SPACE.md,
    ...SHADOW.card,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heroStageLabel: {
    flex: 1,
    color: COLORS.white,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.7,
    fontFamily: FONT.family,
  },
  streamBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(15, 23, 42, 0.35)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  streamDot: { width: 7, height: 7, borderRadius: 999 },
  streamBadgeText: { color: COLORS.white, fontSize: 13, fontWeight: '800' },
  heroStatus: {
    color: COLORS.white,
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 22,
    fontFamily: FONT.family,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.22)',
  },
  stepItem: { alignItems: 'center', gap: 4, flexShrink: 1 },
  stepDot: {
    width: 10,
    height: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.35)',
  },
  stepDotActive: { backgroundColor: COLORS.white },
  stepConnector: {
    flex: 1,
    height: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
    marginBottom: 14,
  },
  stepConnectorActive: {
    backgroundColor: COLORS.white,
  },
  stepLabel: { color: COLORS.white, fontSize: 13, fontWeight: '600' },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    padding: 14,
    gap: 8,
    ...SHADOW.card,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  destTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardTitle: { fontSize: 13, fontWeight: '700', color: COLORS.textSecondary },
  motionPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  motionPillMoving: { backgroundColor: '#D1FAE5' },
  motionPillSteady: { backgroundColor: '#FEF3C7' },
  motionPillIdle: { backgroundColor: COLORS.surfaceMuted },
  motionPillText: { fontSize: 13, fontWeight: '800', letterSpacing: 0.4 },
  motionPillTextMoving: { color: '#065F46' },
  motionPillTextSteady: { color: '#92400E' },
  motionPillTextIdle: { color: COLORS.textMuted },
  telemetryGrid: { flexDirection: 'row', gap: 8, marginTop: 2 },
  telemetryBox: {
    flex: 1,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.sm,
    padding: 10,
    gap: 2,
  },
  telemetryLabel: { fontSize: 13, fontWeight: '600', color: COLORS.textMuted },
  telemetryValue: { fontSize: 16, fontWeight: '800', color: COLORS.text },
  telemetrySub: { fontSize: 13, color: COLORS.textSecondary },
  telemetryFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    paddingTop: 4,
  },
  telemetryFooterText: { fontSize: 13, fontWeight: '700', color: COLORS.primaryDark },
  telemetryFooterMeta: { fontSize: 13, color: COLORS.textMuted },
  driverSwitchRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  driverChip: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: COLORS.border,
    minHeight: 48, justifyContent: 'center',
  },
  driverChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  driverChipText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  driverChipTextActive: { color: COLORS.white },
  accBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  accBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  accBadgeText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#065F46',
  },
  rampRequestBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0369A1',
    borderRadius: RADIUS.sm,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 6,
  },
  rampRequestBtnText: {
    color: COLORS.white,
    fontSize: 13,
    fontWeight: '800',
  },
  rampStatusText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0369A1',
    marginTop: 4,
  },
  changeBtn: {
    backgroundColor: COLORS.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
  },
  changeBtnText: { color: COLORS.primaryDark, fontSize: 13, fontWeight: '700' },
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
});
