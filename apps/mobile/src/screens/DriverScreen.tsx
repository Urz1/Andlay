import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { Ionicons } from '@expo/vector-icons';
import {
  computeBearingDeg,
  getRoutePatterns,
  type DriverBoardingRequest,
  type LiveBusMarker,
  type RegisteredDriver,
  type TransitStop,
  type VehicleAccessibilityCapabilities,
} from '@inclusive-mobility/shared';
import { JourneyMapCard } from '../components/JourneyMapCard';
import { useAccessibility } from '../context/AccessibilityContext';
import {
  fetchDriverBoardingRequests,
  type DriverVehicleInfo,
  acknowledgeBoardingRequest,
  loginBusDriver,
  postDriverPosition,
} from '../services/TransitApiClient';
import { COLORS, FONT, RADIUS, SHADOW, SPACE } from '../theme/tokens';

interface DriverScreenProps {
  initialDriverId?: string;
}

export function DriverScreen({ initialDriverId = '' }: DriverScreenProps) {
  const { cityPack, setCityId } = useAccessibility();
  const [driverIdInput, setDriverIdInput] = useState(initialDriverId);
  const [pinInput, setPinInput] = useState('');
  const [showPin, setShowPin] = useState(false);
  const pendingSeen = useRef(0);
  useEffect(() => {
    if (initialDriverId) return;
    AsyncStorage.getItem('@im_last_driver_id_v1')
      .then((v) => v && setDriverIdInput((cur) => cur || v))
      .catch(() => undefined);
  }, [initialDriverId]);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [signedDriver, setSignedDriver] = useState<RegisteredDriver | null>(null);
  const [signedVehicle, setSignedVehicle] = useState<DriverVehicleInfo | null>(null);

  const [selectedRouteId, setSelectedRouteId] = useState<string>(
    cityPack.routes[0]?.id ?? '',
  );
  const [directionId, setDirectionId] = useState<'0' | '1'>('0');
  const [pathMode, setPathMode] = useState<'preset' | 'od' | 'manual'>('preset');
  const [originStopId, setOriginStopId] = useState<string>(cityPack.stops[0]?.id ?? '');
  const [destStopId, setDestStopId] = useState<string>(
    cityPack.stops[Math.min(3, Math.max(0, cityPack.stops.length - 1))]?.id ?? '',
  );
  const [manualPoints, setManualPoints] = useState<[number, number][]>([]);
  const [showTraffic, setShowTraffic] = useState<boolean>(true);
  const [voiceActive, setVoiceActive] = useState<boolean>(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [broadcastMode, setBroadcastMode] = useState<'offline' | 'gps' | 'sim'>('offline');
  const [lastMarker, setLastMarker] = useState<LiveBusMarker | null>(null);
  const [vehicleFeatures, setVehicleFeatures] = useState<VehicleAccessibilityCapabilities>({
    wheelchairRamp: true,
    lowFloor: true,
    audioAnnouncements: true,
    visualDisplay: true,
    prioritySeatingAvailable: true,
  });
  const [boardingRequests, setBoardingRequests] = useState<DriverBoardingRequest[]>([]);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Offline — select your route and go online to broadcast live bus location.',
  );

  const watchIdRef = useRef<number | null>(null);
  const simTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const prevCoordRef = useRef<{ lat: number; lon: number } | null>(null);
  const vehicleFeaturesRef = useRef(vehicleFeatures);
  vehicleFeaturesRef.current = vehicleFeatures;

  const stopsById = useMemo(
    () => new Map(cityPack.stops.map((s) => [s.id, s])),
    [cityPack.stops],
  );

  const driverId = signedDriver?.driverId ?? '';

  useEffect(() => {
    if (signedDriver?.assignedRouteId) {
      const exists = cityPack.routes.some((r) => r.id === signedDriver.assignedRouteId);
      if (exists) {
        setSelectedRouteId(signedDriver.assignedRouteId);
        return;
      }
    }
    setSelectedRouteId(cityPack.routes[0]?.id ?? '');
    setBroadcastMode('offline');
    setLastMarker(null);
  }, [cityPack.city.id, cityPack.routes, signedDriver?.assignedRouteId]);

  const handleSignIn = async () => {
    if (!driverIdInput.trim() || !pinInput.trim()) {
      setLoginError('Enter both your Driver ID and PIN.');
      return;
    }
    setSigningIn(true);
    setLoginError(null);
    const result = await loginBusDriver(driverIdInput, pinInput);
    setSigningIn(false);
    if (!result.driver) {
      setLoginError(`${result.error ?? 'Sign-in failed'}. Check your Driver ID and 4-digit PIN, or ask your transit administrator to reissue them.`);
      return;
    }
    setSignedDriver(result.driver);
    setSignedVehicle(result.vehicle ?? null);
    if (result.driver.cityId !== cityPack.city.id) {
      setCityId(result.driver.cityId);
    }
    if (result.driver.assignedRouteId) {
      setSelectedRouteId(result.driver.assignedRouteId);
    }
  };

  const selectedRoute = useMemo(
    () =>
      cityPack.routes.find((r) => r.id === selectedRouteId) ?? cityPack.routes[0],
    [cityPack.routes, selectedRouteId],
  );

  const patterns = useMemo(
    () => (selectedRoute ? getRoutePatterns(selectedRoute) : []),
    [selectedRoute],
  );

  const activePattern = useMemo(
    () =>
      patterns.find((p) => p.directionId === directionId) ?? patterns[0],
    [patterns, directionId],
  );

  const routeStops = useMemo(() => {
    if (!activePattern) return [];
    return activePattern.stopIds
      .map((id) => stopsById.get(id))
      .filter((s): s is TransitStop => Boolean(s && s.lat !== null && s.lon !== null));
  }, [activePattern, stopsById]);

  const routePathPoints = useMemo<[number, number][]>(() => {
    if (pathMode === 'manual' && manualPoints.length >= 2) {
      return manualPoints;
    }
    if (pathMode === 'od') {
      const oStop = stopsById.get(originStopId);
      const dStop = stopsById.get(destStopId);
      if (oStop && dStop && oStop.lat !== null && oStop.lon !== null && dStop.lat !== null && dStop.lon !== null) {
        const oIdx = routeStops.findIndex((s) => s.id === oStop.id);
        const dIdx = routeStops.findIndex((s) => s.id === dStop.id);
        if (oIdx !== -1 && dIdx !== -1 && oIdx !== dIdx) {
          const slice = oIdx < dIdx ? routeStops.slice(oIdx, dIdx + 1) : routeStops.slice(dIdx, oIdx + 1).reverse();
          return slice
            .filter((s): s is TransitStop & { lat: number; lon: number } => s.lat !== null && s.lon !== null)
            .map((s) => [s.lat, s.lon]);
        }
        return [
          [oStop.lat, oStop.lon],
          [dStop.lat, dStop.lon],
        ];
      }
    }
    if (activePattern?.polyline && activePattern.polyline.length >= 2) {
      return activePattern.polyline;
    }
    return routeStops
      .filter((s): s is TransitStop & { lat: number; lon: number } => s.lat !== null && s.lon !== null)
      .map((s) => [s.lat, s.lon]);
  }, [pathMode, manualPoints, originStopId, destStopId, stopsById, activePattern, routeStops]);

  const applyHandsFreeRouteSelection = (spokenText: string) => {
    const q = spokenText.trim().toLowerCase();
    if (!q) return;
    if (q.includes('manual')) {
      setPathMode('manual');
      setVoiceNote('Hands-free: switched to Manual Map Path.');
      return;
    }
    if (q.includes('inbound')) setDirectionId('1');
    else if (q.includes('outbound')) setDirectionId('0');

    const matchedRoute = cityPack.routes.find(
      (r) =>
        q.includes(r.code.toLowerCase()) ||
        r.name.toLowerCase().split(/\s+/).some((w) => w.length > 3 && q.includes(w)),
    );
    if (matchedRoute) {
      if (broadcastMode !== 'offline') void stopAllBroadcasts(true);
      setSelectedRouteId(matchedRoute.id);
      setPathMode('preset');
      setVoiceNote(`Hands-free: selected Bus ${matchedRoute.code} (${matchedRoute.name}).`);
      return;
    }
    setVoiceNote(`Heard "${spokenText}" — no matching route code found.`);
  };

  const startHandsFreeVoiceSelect = () => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') {
      setVoiceNote('Use route chips below (microphone unavailable here).');
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
    };
    const SR = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!SR) {
      setVoiceNote('Browser voice recognition unavailable — tap a bus or Manual Path below.');
      return;
    }
    try {
      const rec = new SR();
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      setVoiceActive(true);
      setVoiceNote('Listening... say a bus number (e.g. "Route 1") or "Manual".');
      rec.onresult = (e) => {
        const transcript = e.results?.[0]?.[0]?.transcript ?? '';
        applyHandsFreeRouteSelection(transcript);
      };
      rec.onerror = () => {
        setVoiceActive(false);
        setVoiceNote('Voice capture cancelled — select route manually.');
      };
      rec.onend = () => setVoiceActive(false);
      rec.start();
    } catch {
      setVoiceActive(false);
      setVoiceNote('Voice capture unavailable.');
    }
  };

  const stopAllBroadcasts = async (sendOffline = true) => {
    if (
      watchIdRef.current !== null &&
      typeof navigator !== 'undefined' &&
      navigator.geolocation
    ) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (simTimerRef.current !== null) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    setBroadcastMode('offline');
    if (sendOffline && selectedRoute && lastMarker) {
      await postDriverPosition({
        driverId,
        cityId: cityPack.city.id,
        routeId: selectedRoute.id,
        routeCode: selectedRoute.code,
        directionId: activePattern?.directionId ?? directionId,
        headsign: activePattern?.headsign,
        lat: lastMarker.lat,
        lon: lastMarker.lon,
        headingDeg: lastMarker.headingDeg,
        speedKmh: 0,
        isOnline: false,
      });
    }
    setStatusMessage('Offline — stopped broadcasting live bus location.');
  };

  useEffect(() => {
    if (!signedDriver) {
      setBoardingRequests([]);
      return;
    }
    let active = true;
    const poll = async () => {
      const items = await fetchDriverBoardingRequests(
        cityPack.city.id,
        signedDriver.driverId,
      );
      if (active) setBoardingRequests(items);
    };
    void poll();
    const timer = setInterval(() => void poll(), 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [signedDriver, cityPack.city.id]);

  const toggleVehicleFeature = (key: keyof VehicleAccessibilityCapabilities) => {
    setVehicleFeatures((curr) => {
      const updated = { ...curr, [key]: !curr[key] };
      vehicleFeaturesRef.current = updated;
      if (broadcastMode !== 'offline' && selectedRoute && lastMarker) {
        void postDriverPosition({
          driverId,
          cityId: cityPack.city.id,
          routeId: selectedRoute.id,
          routeCode: selectedRoute.code,
          directionId: activePattern?.directionId ?? directionId,
          headsign: activePattern?.headsign,
          lat: lastMarker.lat,
          lon: lastMarker.lon,
          headingDeg: lastMarker.headingDeg,
          speedKmh: lastMarker.speedKmh,
          isOnline: true,
          accessibility: updated,
        }).then((m) => {
          if (m) setLastMarker(m);
        });
      }
      return updated;
    });
  };

  useEffect(() => {
    return () => {
      if (
        watchIdRef.current !== null &&
        typeof navigator !== 'undefined' &&
        navigator.geolocation
      ) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (simTimerRef.current !== null) {
        clearInterval(simTimerRef.current);
      }
    };
  }, []);

  const startGpsBroadcast = async () => {
    if (!selectedRoute) return;
    await stopAllBroadcasts(false);

    if (
      Platform.OS !== 'web' ||
      typeof navigator === 'undefined' ||
      !navigator.geolocation
    ) {
      setStatusMessage(
        'Device GPS geolocation is unavailable in this environment. Use "Simulate Drive" to broadcast along the route.',
      );
      return;
    }

    setBroadcastMode('gps');
    setStatusMessage('Requesting live GPS fix from driver phone...');

    watchIdRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const { latitude, longitude, heading, speed } = pos.coords;
        let headingDeg =
          heading !== null && Number.isFinite(heading) ? heading : 0;
        if (
          (heading === null || !Number.isFinite(heading)) &&
          prevCoordRef.current
        ) {
          headingDeg = computeBearingDeg(
            prevCoordRef.current.lat,
            prevCoordRef.current.lon,
            latitude,
            longitude,
          );
        }
        prevCoordRef.current = { lat: latitude, lon: longitude };
        const speedKmh =
          speed !== null && Number.isFinite(speed) ? Math.max(0, speed * 3.6) : 22;

        const marker = await postDriverPosition({
          driverId,
          cityId: cityPack.city.id,
          routeId: selectedRoute.id,
          routeCode: selectedRoute.code,
          directionId: activePattern?.directionId ?? directionId,
          headsign: activePattern?.headsign,
          lat: latitude,
          lon: longitude,
          headingDeg,
          speedKmh,
          isOnline: true,
          accessibility: vehicleFeaturesRef.current,
        });
        if (marker) {
          setLastMarker(marker);
          setStatusMessage(
            `Live GPS active · ${Math.round(speedKmh)} km/h · Heading ${Math.round(headingDeg)}°`,
          );
        }
      },
      (err) => {
        setBroadcastMode('offline');
        setStatusMessage(`GPS error: ${err.message}. Try "Simulate Drive" instead.`);
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 },
    );
  };

  const startSimulatedDrive = async () => {
    if (!selectedRoute || routePathPoints.length < 2) {
      setStatusMessage('Selected route needs at least 2 mapped coordinates to simulate.');
      return;
    }
    await stopAllBroadcasts(false);
    setBroadcastMode('sim');
    setStatusMessage(`Simulating live drive on Route ${selectedRoute.code}...`);

    // Build interpolated waypoints for smooth Yango-style movement along the corridor
    const waypoints: [number, number][] = [];
    const stepsPerSegment = 6;
    for (let i = 0; i < routePathPoints.length - 1; i++) {
      const [lat1, lon1] = routePathPoints[i];
      const [lat2, lon2] = routePathPoints[i + 1];
      for (let s = 0; s < stepsPerSegment; s++) {
        const frac = s / stepsPerSegment;
        waypoints.push([lat1 + (lat2 - lat1) * frac, lon1 + (lon2 - lon1) * frac]);
      }
    }
    waypoints.push(routePathPoints[routePathPoints.length - 1]);

    let idx = 0;
    const emitStep = async () => {
      const curr = waypoints[idx];
      const next = waypoints[(idx + 1) % waypoints.length];
      const headingDeg = computeBearingDeg(curr[0], curr[1], next[0], next[1]);
      idx = (idx + 1) % waypoints.length;

      const marker = await postDriverPosition({
        driverId,
        cityId: cityPack.city.id,
        routeId: selectedRoute.id,
        routeCode: selectedRoute.code,
        directionId: activePattern?.directionId ?? directionId,
        headsign: activePattern?.headsign,
        lat: curr[0],
        lon: curr[1],
        headingDeg,
        speedKmh: 28,
        isOnline: true,
        accessibility: vehicleFeaturesRef.current,
      });
      if (marker) {
        setLastMarker(marker);
        setStatusMessage(
          `Broadcasting live · Bus ${selectedRoute.code} (${activePattern?.headsign ?? directionId}) · 28 km/h`,
        );
      }
    };

    void emitStep();
    simTimerRef.current = setInterval(() => {
      void emitStep();
    }, 1800);
  };

  const pendingCount = boardingRequests.filter((r) => r.status !== 'acknowledged').length;
  useEffect(() => {
    if (pendingCount > pendingSeen.current) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
      const next = boardingRequests.find((r) => r.status !== 'acknowledged');
      Speech.speak(`Rider needs a ramp${next ? ` at ${next.stopName}` : ''}.`, { rate: 0.95 });
    }
    pendingSeen.current = pendingCount;
  }, [pendingCount]);

  if (!signedDriver) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <View style={styles.heroCard}>
          <View style={styles.heroTop}>
            <View style={styles.driverAvatar}>
              <Ionicons name="bus" size={20} color={COLORS.white} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.heroTitle}>Bus Driver Sign-In</Text>
              <Text style={styles.heroSub}>
                Registered drivers only · Provisioned via Admin
              </Text>
            </View>
          </View>
          <Text style={styles.statusMessage}>
            Sign in with the Driver ID and PIN issued by your transit administrator to configure your route and broadcast live bus GPS.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>DRIVER CREDENTIALS</Text>
          <View style={{ gap: SPACE.sm }}>
            <TextInput
              style={[styles.input, { minHeight: 64, fontSize: 20 }]}
              value={driverIdInput}
              onChangeText={setDriverIdInput}
              onBlur={() => {
                if (driverIdInput.trim())
                  AsyncStorage.setItem('@im_last_driver_id_v1', driverIdInput.trim()).catch(() => undefined);
              }}
              placeholder="Driver ID (e.g. DRV-101)"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="characters"
              autoCorrect={false}
              accessibilityLabel="Driver ID"
            />
            <View style={{ flexDirection: 'row', gap: SPACE.sm, alignItems: 'center' }}>
              <TextInput
                style={[styles.input, { flex: 1, minHeight: 64, fontSize: 20 }]}
                value={pinInput}
                onChangeText={setPinInput}
                placeholder="4-digit PIN"
                placeholderTextColor={COLORS.textMuted}
                secureTextEntry={!showPin}
                keyboardType="number-pad"
                accessibilityLabel="Driver PIN"
              />
              <Pressable
                onPress={() => setShowPin((v) => !v)}
                style={{ width: 64, height: 64, alignItems: 'center', justifyContent: 'center' }}
                accessibilityRole="button"
                accessibilityLabel={showPin ? 'Hide PIN' : 'Show PIN'}
              >
                <Ionicons name={showPin ? 'eye-off-outline' : 'eye-outline'} size={26} color={COLORS.primaryDark} />
              </Pressable>
            </View>
            {loginError && (
              <Text style={styles.errorText}>{loginError}</Text>
            )}
            <Pressable
              style={[styles.primaryBtn, { minHeight: 64 }]}
              onPress={() => void handleSignIn()}
              disabled={signingIn}
              accessibilityRole="button"
            >
              <Ionicons name="log-in-outline" size={18} color={COLORS.white} />
              <Text style={styles.primaryBtnText}>
                {signingIn ? 'Signing in...' : 'Sign In as Bus Driver'}
              </Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.heroCard}>
        <View style={styles.heroTop}>
          <View style={styles.driverAvatar}>
            <Ionicons name="bus" size={20} color={COLORS.white} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroTitle}>{signedDriver.name}</Text>
            <Text style={styles.heroSub}>
              {signedDriver.driverId}
              {signedDriver.vehiclePlate ? ` · ${signedDriver.vehiclePlate}` : ''} ·{' '}
              {cityPack.city.name.split('(')[0].trim()}
            </Text>
          </View>
          <Pressable
            style={styles.signOutBtn}
            onPress={() => {
              void stopAllBroadcasts(true);
              setSignedDriver(null);
            }}
            accessibilityRole="button"
          >
            <Text style={styles.signOutText}>Sign Out</Text>
          </Pressable>
          <View
            style={[
              styles.statusPill,
              broadcastMode !== 'offline' ? styles.statusPillOnline : styles.statusPillOffline,
            ]}
          >
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor:
                    broadcastMode !== 'offline' ? '#059669' : COLORS.textMuted,
                },
              ]}
            />
            <Text
              style={[
                styles.statusPillText,
                {
                  color: broadcastMode !== 'offline' ? '#065F46' : COLORS.textSecondary,
                },
              ]}
            >
              {broadcastMode === 'gps'
                ? 'GPS Live'
                : broadcastMode === 'sim'
                  ? 'Sim Live'
                  : 'Offline'}
            </Text>
          </View>
        </View>

        <Text style={styles.statusMessage}>{statusMessage}</Text>
      </View>

      {boardingRequests.length > 0 && (
        <View style={[styles.card, styles.requestCard]}>
          <Text style={[styles.sectionLabel, { color: '#9A3412' }]}>
            RIDER NEEDS A RAMP ({boardingRequests.length})
          </Text>
          {boardingRequests.slice(0, 3).map((req) => (
            <View key={req.id} style={styles.requestRow}>
              <Ionicons name="accessibility" size={18} color="#C2410C" />
              <View style={{ flex: 1 }}>
                <Text style={styles.requestStop}>
                  Ramp / Boarding Help at {req.stopName}
                </Text>
                <Text style={styles.requestMeta}>
                  {req.profiles.join(', ')}
                  {req.note ? ` · ${req.note}` : ''}
                </Text>
              </View>
              {req.status === 'acknowledged' ? (
                <Text style={styles.requestMeta}>Acknowledged</Text>
              ) : (
                <Pressable
                  style={{ minHeight: 64, minWidth: 120, backgroundColor: '#166534', borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 }}
                  accessibilityRole="button"
                  accessibilityLabel={`Acknowledge boarding request at ${req.stopName}`}
                  onPress={() => {
                    void acknowledgeBoardingRequest(req.id, signedDriver!.driverId, pinInput.trim()).then(
                      (updated) => {
                        if (updated) {
                          setBoardingRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
                        }
                      },
                    );
                  }}
                >
                  <Text style={[styles.requestStop, { color: '#FFFFFF', fontSize: 18 }]}>I see you</Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}

      <View
        accessible
        accessibilityLiveRegion="polite"
        style={{ minHeight: 72, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: broadcastMode !== 'offline' ? '#065F46' : '#334155' }}
      >
        <Text style={{ color: '#FFFFFF', fontSize: 26, fontWeight: '900' }}>
          {broadcastMode !== 'offline' ? 'ON AIR · riders can see your bus' : 'OFF AIR · riders cannot see you'}
        </Text>
      </View>

      <View style={styles.card}>
        <View style={styles.pathHeaderRow}>
          <Text style={styles.sectionLabel}>1. SELECT YOUR BUS &amp; PATH MODE</Text>
          <Pressable
            style={[styles.voiceSelectBtn, voiceActive && { backgroundColor: '#DC2626' }]}
            onPress={startHandsFreeVoiceSelect}
            accessibilityRole="button"
          >
            <Ionicons name={voiceActive ? 'mic' : 'mic-outline'} size={14} color={COLORS.white} />
            <Text style={styles.voiceSelectText}>
              {voiceActive ? 'Listening...' : 'Hands-Free Bus Select'}
            </Text>
          </Pressable>
        </View>
        {voiceNote && <Text style={styles.voiceNoteText}>{voiceNote}</Text>}

        <View style={styles.pathModeRow}>
          {(
            [
              { key: 'preset', label: 'Route Preset' },
              { key: 'od', label: 'Origin → Dest' },
              { key: 'manual', label: 'Manual Map Path' },
            ] as const
          ).map((m) => {
            const active = pathMode === m.key;
            return (
              <Pressable
                key={m.key}
                style={[styles.pathModeChip, active && styles.pathModeChipActive]}
                onPress={() => setPathMode(m.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.pathModeText, active && styles.pathModeTextActive]}>
                  {m.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.routeChips}
        >
          {cityPack.routes.map((route) => {
            const active = route.id === selectedRoute?.id;
            return (
              <Pressable
                key={route.id}
                style={[styles.routeChip, active && styles.routeChipActive]}
                onPress={() => {
                  if (broadcastMode !== 'offline') void stopAllBroadcasts(true);
                  setSelectedRouteId(route.id);
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.routeChipCode, active && styles.routeChipTextActive]}>
                  {route.code}
                </Text>
                <Text
                  style={[styles.routeChipName, active && styles.routeChipTextActive]}
                  numberOfLines={1}
                >
                  {route.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {pathMode === 'od' && (
          <View style={styles.odBox}>
            <Text style={[styles.sectionLabel, { marginTop: SPACE.md }]}>
              2. ORIGIN → DESTINATION CORRIDOR
            </Text>
            <Text style={styles.dirSub}>Start Stop:</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.routeChips}>
              {cityPack.stops.slice(0, 10).map((s) => {
                const active = s.id === originStopId;
                return (
                  <Pressable accessibilityRole="button"
                    key={`o-${s.id}`}
                    style={[styles.stopPickChip, active && styles.stopPickChipActive]}
                    onPress={() => setOriginStopId(s.id)}
                  >
                    <Text style={[styles.stopPickText, active && styles.stopPickTextActive]} numberOfLines={1}>
                      {s.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Text style={styles.dirSub}>Destination Stop:</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.routeChips}>
              {cityPack.stops.slice(0, 10).map((s) => {
                const active = s.id === destStopId;
                return (
                  <Pressable accessibilityRole="button"
                    key={`d-${s.id}`}
                    style={[styles.stopPickChip, active && styles.stopPickChipActive]}
                    onPress={() => setDestStopId(s.id)}
                  >
                    <Text style={[styles.stopPickText, active && styles.stopPickTextActive]} numberOfLines={1}>
                      {s.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        )}

        {pathMode === 'manual' && (
          <View style={styles.manualBox}>
            <Text style={[styles.sectionLabel, { marginTop: SPACE.md }]}>
              2. MANUAL ROAD PATH ({manualPoints.length}{' '}
              {manualPoints.length === 1 ? 'WAYPOINT' : 'WAYPOINTS'})
            </Text>
            <Text style={styles.dirSub}>
              Tap directly on the map below to plot your real-time route around traffic or detours.
            </Text>
            <View style={styles.manualBtnRow}>
              <Pressable accessibilityRole="button"
                style={styles.manualSmallBtn}
                onPress={() => setManualPoints((curr) => curr.slice(0, -1))}
              >
                <Text style={styles.manualSmallBtnText}>Undo Point</Text>
              </Pressable>
              <Pressable accessibilityRole="button"
                style={styles.manualSmallBtn}
                onPress={() => setManualPoints([])}
              >
                <Text style={styles.manualSmallBtnText}>Clear Path</Text>
              </Pressable>
            </View>
          </View>
        )}

        <Text style={[styles.sectionLabel, { marginTop: SPACE.md }]}>2. DIRECTION</Text>
        <View style={styles.dirRow}>
          {(['0', '1'] as const).map((dir) => {
            const pat = patterns.find((p) => p.directionId === dir);
            const active = (activePattern?.directionId ?? directionId) === dir;
            return (
              <Pressable
                key={dir}
                style={[styles.dirBtn, active && styles.dirBtnActive]}
                onPress={() => {
                  if (broadcastMode !== 'offline') void stopAllBroadcasts(true);
                  setDirectionId(dir);
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.dirTitle, active && styles.dirTitleActive]}>
                  {dir === '0' ? 'Outbound' : 'Inbound'}
                </Text>
                <Text style={styles.dirSub} numberOfLines={1}>
                  {pat?.headsign ?? 'Route direction'}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionLabel}>3. VEHICLE ACCESSIBILITY FEATURES (DRIVER-REPORTED)</Text>
        <Text style={styles.dirSub}>
          Select the accessibility equipment active on this bus right now. Riders see these live.
        </Text>
        <Text style={styles.requestMeta}>
          {signedVehicle
            ? `Vehicle ${signedVehicle.plate} · accessibility ${
                signedVehicle.accessibilitySource === 'verified'
                  ? 'verified by an auditor'
                  : 'declared by your operator'
              }. Riders see the registered details.`
            : 'No vehicle is assigned to you yet. Ask your operator, or riders will only see what you declare here.'}
        </Text>
        <View style={styles.featureWrap}>
          {(
            [
              { key: 'wheelchairRamp', label: 'Wheelchair Ramp', icon: 'accessibility' },
              { key: 'lowFloor', label: 'Low-Floor Bus', icon: 'swap-vertical' },
              { key: 'audioAnnouncements', label: 'Audio Stop Alerts', icon: 'volume-high' },
              { key: 'visualDisplay', label: 'Visual Next-Stop', icon: 'tv-outline' },
              { key: 'prioritySeatingAvailable', label: 'Wheelchair Space Open', icon: 'checkmark-circle' },
            ] as const
          ).map((item) => {
            const active = vehicleFeatures[item.key];
            return (
              <Pressable
                key={item.key}
                style={[styles.featureChip, active && styles.featureChipActive]}
                onPress={() => toggleVehicleFeature(item.key)}
                accessibilityRole="switch"
                accessibilityState={{ checked: active }}
              >
                <Ionicons
                  name={item.icon}
                  size={15}
                  color={active ? COLORS.white : COLORS.textSecondary}
                />
                <Text style={[styles.featureChipText, active && styles.featureChipTextActive]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionLabel}>4. BROADCAST TO RIDERS</Text>
        <View style={styles.actionStack}>
          <Pressable
            style={[
              styles.primaryBtn,
              broadcastMode === 'gps' && styles.activeBroadcastBtn,
            ]}
            onPress={() => void startGpsBroadcast()}
            accessibilityRole="button"
          >
            <Ionicons name="navigate" size={18} color={COLORS.white} />
            <Text style={styles.primaryBtnText}>
              {broadcastMode === 'gps'
                ? 'Broadcasting Phone GPS...'
                : 'Go Online · Broadcast Live GPS'}
            </Text>
          </Pressable>

          <Pressable
            style={[
              styles.secondaryBtn,
              broadcastMode === 'sim' && styles.secondaryBtnActive,
            ]}
            onPress={() => void startSimulatedDrive()}
            accessibilityRole="button"
          >
            <Ionicons
              name="speedometer-outline"
              size={18}
              color={broadcastMode === 'sim' ? COLORS.white : COLORS.primary}
            />
            <Text
              style={[
                styles.secondaryBtnText,
                broadcastMode === 'sim' && { color: COLORS.white },
              ]}
            >
              {broadcastMode === 'sim'
                ? 'Simulating Live Route Drive...'
                : 'Simulate Drive Along Route (Demo)'}
            </Text>
          </Pressable>

          {broadcastMode !== 'offline' && (
            <Pressable
              style={styles.offlineBtn}
              onPress={() => void stopAllBroadcasts(true)}
              accessibilityRole="button"
            >
              <Ionicons name="stop-circle-outline" size={18} color="#DC2626" />
              <Text style={styles.offlineBtnText}>Go Offline</Text>
            </Pressable>
          )}
        </View>
      </View>

      {routeStops.length > 0 && (
        <View style={styles.card}>
          <View style={styles.pathHeaderRow}>
            <Text style={styles.sectionLabel}>
              {pathMode === 'manual'
                ? 'TAP MAP TO DRAW REAL-TIME PATH & VIEW TRAFFIC'
                : 'DRIVER LIVE MAP & TRAFFIC OVERLAY'}
            </Text>
            <Pressable
              style={[styles.trafficToggle, showTraffic && styles.trafficToggleActive]}
              onPress={() => setShowTraffic((v) => !v)}
              accessibilityRole="switch"
              accessibilityState={{ checked: showTraffic }}
            >
              <Text style={[styles.trafficToggleText, showTraffic && { color: COLORS.white }]}>
                {showTraffic ? 'Traffic ON' : 'Traffic OFF'}
              </Text>
            </Pressable>
          </View>
          {showTraffic && (
            <View style={styles.trafficLegendRow}>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: '#16A34A' }]} />
                <Text style={styles.legendText}>Clear</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: '#F59E0B' }]} />
                <Text style={styles.legendText}>Moderate</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: '#DC2626' }]} />
                <Text style={styles.legendText}>Busy / Heavy</Text>
              </View>
            </View>
          )}
          <JourneyMapCard
            stops={
              pathMode === 'od'
                ? ([stopsById.get(originStopId), stopsById.get(destStopId)].filter(
                    (s): s is TransitStop =>
                      Boolean(s && s.lat !== null && s.lon !== null),
                  ))
                : routeStops
            }
            liveBuses={lastMarker ? [lastMarker] : []}
            manualPathPoints={pathMode === 'manual' ? manualPoints : []}
            onMapClick={
              pathMode === 'manual'
                ? ({ lat, lon }) => setManualPoints((curr) => [...curr, [lat, lon]])
                : undefined
            }
            showTraffic={showTraffic}
            height={260}
          />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  content: {
    padding: SPACE.md,
    gap: SPACE.md,
    paddingBottom: SPACE.xl,
  },
  heroCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACE.md,
    gap: SPACE.sm,
    ...SHADOW.card,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
  },
  driverAvatar: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    fontSize: FONT.h2.fontSize,
    fontWeight: '800',
    color: COLORS.text,
  },
  heroSub: {
    fontSize: FONT.caption.fontSize,
    color: COLORS.textSecondary,
    fontWeight: '600',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  statusPillOnline: {
    backgroundColor: '#ECFDF5',
  },
  statusPillOffline: {
    backgroundColor: COLORS.surfaceMuted,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusPillText: {
    fontSize: 13,
    fontWeight: '700',
  },
  statusMessage: {
    fontSize: FONT.caption.fontSize,
    color: COLORS.textSecondary,
    lineHeight: 18,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACE.md,
    ...SHADOW.card,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.7,
    color: COLORS.textMuted,
    marginBottom: SPACE.sm,
  },
  routeChips: {
    gap: SPACE.xs,
  },
  routeChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceMuted,
    maxWidth: 170,
    minHeight: 48, justifyContent: 'center',
  },
  routeChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  routeChipCode: {
    fontSize: 13,
    fontWeight: '800',
    color: COLORS.text,
  },
  routeChipName: {
    fontSize: 13,
    color: COLORS.textSecondary,
    fontWeight: '600',
  },
  routeChipTextActive: {
    color: COLORS.white,
  },
  dirRow: {
    flexDirection: 'row',
    gap: SPACE.sm,
  },
  dirBtn: {
    flex: 1,
    padding: SPACE.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceMuted,
  },
  dirBtnActive: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primaryLight,
  },
  dirTitle: {
    fontSize: FONT.caption.fontSize,
    fontWeight: '800',
    color: COLORS.text,
  },
  dirTitleActive: {
    color: COLORS.primaryDark,
  },
  dirSub: {
    fontSize: 13,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  actionStack: {
    gap: SPACE.sm,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE.xs,
    backgroundColor: COLORS.primary,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    minHeight: 64,
  },
  activeBroadcastBtn: {
    backgroundColor: '#059669',
  },
  primaryBtnText: {
    color: COLORS.white,
    fontWeight: '800',
    fontSize: FONT.body.fontSize,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE.xs,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primaryLight,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
  },
  secondaryBtnActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  secondaryBtnText: {
    color: COLORS.primaryDark,
    fontWeight: '800',
    fontSize: FONT.caption.fontSize,
  },
  offlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE.xs,
    borderWidth: 1,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    paddingVertical: 11,
    borderRadius: RADIUS.md,
  },
  offlineBtnText: {
    color: '#DC2626',
    fontWeight: '800',
    fontSize: FONT.caption.fontSize,
  },
  input: {
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: FONT.body.fontSize,
    color: COLORS.text,
    backgroundColor: COLORS.surfaceMuted,
  },
  errorText: {
    color: '#DC2626',
    fontSize: FONT.caption.fontSize,
    fontWeight: '700',
  },
  signOutBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surfaceMuted,
    minHeight: 48, justifyContent: 'center',
  },
  signOutText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  featureWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  featureChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surfaceMuted,
  },
  featureChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  featureChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.text,
  },
  featureChipTextActive: {
    color: COLORS.white,
  },
  requestCard: {
    backgroundColor: '#FFF7ED',
    borderColor: '#FB923C',
  },
  requestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: '#FED7AA',
  },
  requestStop: {
    fontSize: 14,
    fontWeight: '800',
    color: '#7C2D12',
  },
  requestMeta: {
    fontSize: 13,
    color: '#9A3412',
  },
  pathHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  voiceSelectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#0F766E',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    minHeight: 48,
  },
  voiceSelectText: {
    color: COLORS.white,
    fontSize: 13,
    fontWeight: '800',
  },
  voiceNoteText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.primaryDark,
  },
  pathModeRow: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'wrap',
    marginBottom: 4,
  },
  pathModeChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    minHeight: 48, justifyContent: 'center',
  },
  pathModeChipActive: {
    backgroundColor: '#4F46E5',
    borderColor: '#4F46E5',
  },
  pathModeText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.text,
  },
  pathModeTextActive: {
    color: COLORS.white,
  },
  odBox: { gap: 6 },
  stopPickChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    maxWidth: 160,
  },
  stopPickChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  stopPickText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.text,
  },
  stopPickTextActive: {
    color: COLORS.white,
  },
  manualBox: { gap: 6 },
  manualBtnRow: { flexDirection: 'row', gap: 8 },
  manualSmallBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#818CF8',
  },
  manualSmallBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#3730A3',
  },
  trafficToggle: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surfaceMuted,
  },
  trafficToggleActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  trafficToggleText: {
    fontSize: 13,
    fontWeight: '800',
    color: COLORS.text,
  },
  trafficLegendRow: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 13, fontWeight: '600', color: COLORS.textSecondary },
});
