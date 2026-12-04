import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  buildApproachingBusSummary,
  buildEtaEstimate,
  filterRoutesForProfiles,
  findApproachingBusesForStop,
  formatFareDisplay,
  getRoutePatterns,
  haversineMeters,
  planAccessibleTrip,
  type JourneyPreference,
  type NearbyStopResult,
  type TransitStop,
} from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';
import { JourneyMapCard } from '../components/JourneyMapCard';
import { announceMultimodal } from '../services/SpeechService';
import {
  findNearbyStopsOnlineFirst,
  planTripOnlineFirst,
} from '../services/TransitApiClient';
import { COLORS, FONT, RADIUS, SHADOW, SPACE } from '../theme/tokens';

interface RoutesScreenProps {
  onNavigateToOnboard: () => void;
}

type SheetMode = 'plan' | 'lines' | 'nearby';
type SheetSnap = 'peek' | 'half' | 'full';

const PREFERENCES: { key: JourneyPreference; label: string }[] = [
  { key: 'balanced', label: 'Best' },
  { key: 'accessibility', label: 'Step-Free' },
  { key: 'safety', label: 'Safest' },
  { key: 'affordability', label: 'Cheapest' },
  { key: 'min_walking', label: 'Less Walk' },
  { key: 'fastest', label: 'Fastest' },
];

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

  const defaultCorridor = useMemo(() => {
    const presets = cityPack.city.demoRoutePresets;
    if (presets && presets.length > 0) {
      const [orig, dest] = presets[0];
      return { orig, dest };
    }
    const firstRoute = cityPack.routes[0];
    const firstStops = firstRoute
      ? (getRoutePatterns(firstRoute)[0]?.stopIds ?? firstRoute.stopIds)
      : [];
    const origStop =
      (firstStops[0] ? cityPack.stops.find((s) => s.id === firstStops[0]) : undefined) ??
      cityPack.stops[0];
    const lastStopId = firstStops[firstStops.length - 1];
    const destStop =
      (lastStopId ? cityPack.stops.find((s) => s.id === lastStopId) : undefined) ??
      cityPack.stops[1] ??
      cityPack.stops[0];
    const orig = origStop?.name.split('(')[0].trim() || 'Origin';
    const dest = destStop?.name.split('(')[0].trim() || 'Destination';
    return { orig, dest };
  }, [cityPack]);

  const [sheetMode, setSheetMode] = useState<SheetMode>('plan');
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('half');
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [activeSearchField, setActiveSearchField] = useState<'origin' | 'destination'>('destination');
  const [pinningMode, setPinningMode] = useState<'origin' | 'destination' | null>(null);
  const [pinnedCandidate, setPinnedCandidate] = useState<{
    label: string;
    distanceMeters?: number;
    stop?: TransitStop;
    lat: number;
    lon: number;
  } | null>(null);
  const [remoteSuggestions, setRemoteSuggestions] = useState<
    Array<{ id: string; label: string; sub: string; stopName: string }>
  >([]);
  const [expandedRouteId, setExpandedRouteId] = useState<string | null>(null);
  const [beaconFeedback, setBeaconFeedback] = useState<string | null>(null);
  const [originQuery, setOriginQuery] = useState<string>(defaultCorridor.orig);
  const [destinationQuery, setDestinationQuery] = useState<string>(defaultCorridor.dest);
  const [debouncedOrigin, setDebouncedOrigin] = useState<string>(defaultCorridor.orig);
  const [debouncedDest, setDebouncedDest] = useState<string>(defaultCorridor.dest);
  const [preference, setPreference] = useState<JourneyPreference>('balanced');
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [nearbyStops, setNearbyStops] = useState<NearbyStopResult[]>([]);
  const [selectedMapRouteId, setSelectedMapRouteId] = useState<string | null>(null);

  useEffect(() => {
    setOriginQuery(defaultCorridor.orig);
    setDestinationQuery(defaultCorridor.dest);
    setDebouncedOrigin(defaultCorridor.orig);
    setDebouncedDest(defaultCorridor.dest);
    setSelectedMapRouteId(null);
    setNearbyStops([]);
  }, [cityPack.city.id, defaultCorridor.orig, defaultCorridor.dest]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedOrigin(originQuery);
      setDebouncedDest(destinationQuery);
    }, 180);
    return () => clearTimeout(timer);
  }, [originQuery, destinationQuery]);

  const stopsById = useMemo(
    () => new Map(cityPack.stops.map((s) => [s.id, s])),
    [cityPack.stops],
  );
  const etaByRouteId = useMemo(
    () => new Map(etas.map((e) => [e.routeId, e])),
    [etas],
  );

  const selectedMapRoute = useMemo(
    () => (selectedMapRouteId ? cityPack.routes.find((r) => r.id === selectedMapRouteId) : undefined),
    [selectedMapRouteId, cityPack.routes],
  );

  const selectedRouteMapStops = useMemo(() => {
    if (!selectedMapRoute) return [];
    const sids = getRoutePatterns(selectedMapRoute)[0]?.stopIds ?? selectedMapRoute.stopIds;
    return sids
      .map((id) => stopsById.get(id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
  }, [selectedMapRoute, stopsById]);

  const localJourneyPlan = useMemo(() => {
    if (!debouncedOrigin.trim() && !debouncedDest.trim()) return null;
    return planAccessibleTrip({
      pack: cityPack,
      profiles,
      originQuery: debouncedOrigin.trim() || undefined,
      destinationQuery: debouncedDest.trim() || undefined,
      preference,
    });
  }, [cityPack, profiles, debouncedOrigin, debouncedDest, preference]);

  const [apiJourneyPlan, setApiJourneyPlan] = useState<{
    plan: ReturnType<typeof planAccessibleTrip>;
    source: 'live' | 'offline_cache';
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!debouncedOrigin.trim() && !debouncedDest.trim()) {
      setApiJourneyPlan(null);
      return;
    }
    void planTripOnlineFirst({
      pack: cityPack,
      profiles,
      originQuery: debouncedOrigin.trim() || undefined,
      destinationQuery: debouncedDest.trim() || undefined,
      preference,
    }).then((res) => {
      if (!cancelled) setApiJourneyPlan(res);
    });
    return () => {
      cancelled = true;
    };
  }, [cityPack, profiles, debouncedOrigin, debouncedDest, preference]);

  const journeyPlan = apiJourneyPlan ? apiJourneyPlan.plan : localJourneyPlan;

  const approachingBuses = useMemo(
    () =>
      findApproachingBusesForStop({
        pack: cityPack,
        originStopId: journeyPlan?.stops[0]?.id,
        originQuery: debouncedOrigin,
        destinationQuery: debouncedDest,
        etas,
        profiles,
        limit: 4,
      }),
    [cityPack, journeyPlan, debouncedOrigin, debouncedDest, etas, profiles],
  );

  const loadNearbyStops = async () => {
    const anchor = cityPack.stops.find((s) => s.lat !== null && s.lon !== null);
    if (!anchor || anchor.lat === null || anchor.lon === null) {
      setNearbyStops([]);
      return;
    }
    const res = await findNearbyStopsOnlineFirst({
      pack: cityPack,
      lat: anchor.lat,
      lon: anchor.lon,
      radiusMeters: 800,
    });
    setNearbyStops(res.stops.slice(0, 8));
  };

  const visibleRoutes = useMemo(() => {
    const filtered = filterRoutesForProfiles(cityPack.routes, stopsById, profiles);
    const q = searchFilter.trim().toLowerCase();
    if (!q) return filtered;
    return filtered.filter(
      (r) =>
        r.code.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.operator.toLowerCase().includes(q),
    );
  }, [cityPack.routes, stopsById, profiles, searchFilter]);

  const handleReportBeacon = async (routeId: string, code: string) => {
    const ok = await reportBusBeacon(routeId, 2);
    const msg = ok ? `Beacon sent for ${code} (2 min).` : `API offline for ${code}.`;
    setBeaconFeedback(msg);
    await announceMultimodal({
      message: msg,
      profiles,
      language: t.ttsLocale,
      haptic: ok ? 'arrival' : 'error',
    });
  };

  const presets =
    cityPack.city.demoRoutePresets && cityPack.city.demoRoutePresets.length > 0
      ? cityPack.city.demoRoutePresets
      : [[defaultCorridor.orig, defaultCorridor.dest]];

  const mapStops = useMemo(
    () =>
      selectedRouteMapStops.length > 0
        ? selectedRouteMapStops
        : journeyPlan?.stops.length
          ? journeyPlan.stops
          : cityPack.stops.slice(0, 12),
    [selectedRouteMapStops, journeyPlan?.stops, cityPack.stops],
  );

  const [gpsStatus, setGpsStatus] = useState<string | null>(null);

  const handleUseCurrentLocation = () => {
    setGpsStatus('Locating...');
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { nearest, distanceMeters } = findNearestStopToCoords(
            pos.coords.latitude,
            pos.coords.longitude,
          );
          if (nearest) {
            const name = nearest.name.split('(')[0].trim();
            setOriginQuery(name);
            setSelectedMapRouteId(null);
            setGpsStatus(`Snapped to ${name} (${distanceMeters ?? 0}m away)`);
          } else {
            setGpsStatus('No transit stop found near your GPS coordinates.');
          }
        },
        () => {
          setGpsStatus('Location permission denied. Tap "Choose pickup on map" instead.');
        },
        { enableHighAccuracy: true, timeout: 6000 },
      );
    } else {
      setGpsStatus('GPS unavailable here. Use "Choose pickup on map".');
    }
  };

  const findNearestStopToCoords = (lat: number, lon: number) => {
    let nearest: TransitStop | undefined;
    let minMeters = Infinity;
    for (const s of cityPack.stops) {
      if (s.lat === null || s.lon === null) continue;
      const d = haversineMeters(lat, lon, s.lat, s.lon);
      if (d < minMeters) {
        minMeters = d;
        nearest = s;
      }
    }
    return { nearest, distanceMeters: Number.isFinite(minMeters) ? Math.round(minMeters) : undefined };
  };

  const activeQueryText =
    activeSearchField === 'origin' ? originQuery : destinationQuery;

  const localAutocompleteStops = useMemo(() => {
    const q = activeQueryText.trim().toLowerCase();
    const list = cityPack.stops.filter((s) => {
      if (!q) return true;
      return s.name.toLowerCase().includes(q);
    });
    return list.slice(0, 5);
  }, [cityPack.stops, activeQueryText]);

  useEffect(() => {
    if (!searchModalOpen) return;
    const q = activeQueryText.trim();
    if (q.length < 2) {
      setRemoteSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const cityHint = cityPack.city.name.split('(')[0].trim();
        const url = `https://nominatim.openstreetmap.org/search?format=json&limit=4&q=${encodeURIComponent(
          `${q}, ${cityHint}`,
        )}`;
        const res = await fetch(url);
        if (!res.ok || cancelled) return;
        const rows = (await res.json()) as Array<{
          place_id: number;
          display_name: string;
          lat: string;
          lon: string;
        }>;
        if (cancelled) return;
        setRemoteSuggestions(
          rows.map((r) => {
            const parts = r.display_name.split(',');
            const shortName = parts[0]?.trim() || r.display_name;
            const lat = Number.parseFloat(r.lat);
            const lon = Number.parseFloat(r.lon);
            const { nearest } =
              Number.isFinite(lat) && Number.isFinite(lon)
                ? findNearestStopToCoords(lat, lon)
                : { nearest: undefined };
            return {
              id: `nom-${r.place_id}`,
              label: shortName,
              sub: parts.slice(1, 3).join(',').trim() || cityHint,
              stopName: nearest ? nearest.name.split('(')[0].trim() : shortName,
            };
          }),
        );
      } catch {
        if (!cancelled) setRemoteSuggestions([]);
      }
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchModalOpen, activeQueryText, cityPack.city.name]);

  const startMapPinning = (field: 'origin' | 'destination') => {
    setSearchModalOpen(false);
    setPinningMode(field);
    setSheetSnap('peek');
    const seedStop = mapStops[0] ?? cityPack.stops[0];
    if (seedStop && seedStop.lat !== null && seedStop.lon !== null) {
      setPinnedCandidate({
        label: seedStop.name.split('(')[0].trim(),
        stop: seedStop,
        lat: seedStop.lat,
        lon: seedStop.lon,
      });
    }
  };

  const confirmPinnedLocation = () => {
    if (!pinningMode || !pinnedCandidate) {
      setPinningMode(null);
      return;
    }
    const chosen = pinnedCandidate.stop
      ? pinnedCandidate.stop.name.split('(')[0].trim()
      : pinnedCandidate.label;
    if (pinningMode === 'origin') {
      setOriginQuery(chosen);
    } else {
      setDestinationQuery(chosen);
    }
    setSelectedMapRouteId(null);
    setPinningMode(null);
    setSheetSnap('half');
  };

  const cycleSheetSnap = () => {
    setSheetSnap((prev) =>
      prev === 'half' ? 'full' : prev === 'full' ? 'peek' : 'half',
    );
  };

  const sheetHeightPercent =
    sheetSnap === 'peek' ? '23%' : sheetSnap === 'full' ? '84%' : '54%';

  return (
    <View style={styles.root}>
      {/* Full-Bleed Interactive Map Canvas — Yango / Ride / Feres / Uber style */}
      <View style={styles.mapContainer}>
        <JourneyMapCard
          legs={selectedMapRoute ? undefined : journeyPlan?.legs}
          stops={mapStops}
          hazards={cityPack.hazards}
          edgeToEdge
          fullBleed
          pinningMode={pinningMode}
          onMapPinChange={({ lat, lon }) => {
            const { nearest, distanceMeters } = findNearestStopToCoords(lat, lon);
            setPinnedCandidate({
              label: nearest
                ? nearest.name.split('(')[0].trim()
                : `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
              distanceMeters,
              stop: nearest,
              lat,
              lon,
            });
          }}
          onStopSelect={(stop) => {
            const stopName = stop.name.split('(')[0].trim();
            if (pinningMode) {
              setPinnedCandidate({
                label: stopName,
                distanceMeters: 0,
                stop,
                lat: stop.lat ?? 0,
                lon: stop.lon ?? 0,
              });
            } else {
              setDestinationQuery(stopName);
              setSelectedMapRouteId(null);
            }
          }}
        />

        {/* Floating Map-Size Pill (top-left) */}
        <Pressable
          style={styles.floatingMapPill}
          onPress={cycleSheetSnap}
          accessibilityRole="button"
          accessibilityLabel="Toggle map and sheet height"
        >
          <Ionicons
            name={sheetSnap === 'peek' ? 'chevron-up' : 'map-outline'}
            size={15}
            color={COLORS.text}
          />
          <Text style={styles.floatingMapPillText}>
            {sheetSnap === 'peek'
              ? 'Show Routes'
              : sheetSnap === 'full'
                ? 'Show Map'
                : 'Full Map'}
          </Text>
        </Pressable>
      </View>

      {/* Floating Draggable-Style Bottom Sheet */}
      <View style={[styles.sheet, { height: pinningMode ? '28%' : sheetHeightPercent }]}>
        <Pressable
          style={styles.grabHandleHit}
          onPress={cycleSheetSnap}
          accessibilityRole="button"
          accessibilityLabel="Resize route sheet"
        >
          <View style={styles.grabHandle} />
        </Pressable>

        {pinningMode ? (
          <View style={styles.pinConfirmBox}>
            <View style={styles.pinConfirmHeader}>
              <View style={styles.pinConfirmTextWrap}>
                <Text style={styles.pinConfirmEyebrow}>
                  {pinningMode === 'origin'
                    ? 'PAN MAP OR TAP STOP FOR PICKUP'
                    : 'PAN MAP OR TAP STOP FOR DESTINATION'}
                </Text>
                <Text style={styles.pinConfirmTitle} numberOfLines={1}>
                  {pinnedCandidate?.label ?? 'Move map to select point'}
                </Text>
                {typeof pinnedCandidate?.distanceMeters === 'number' && (
                  <Text style={styles.pinConfirmSub}>
                    {pinnedCandidate.distanceMeters === 0
                      ? 'Selected transit stop'
                      : `Nearest transit stop · ${pinnedCandidate.distanceMeters}m from pin`}
                  </Text>
                )}
              </View>
              <Pressable
                style={styles.pinCancelBtn}
                onPress={() => {
                  setPinningMode(null);
                  setSheetSnap('half');
                }}
              >
                <Text style={styles.pinCancelText}>Cancel</Text>
              </Pressable>
            </View>
            <Pressable style={styles.goBtn} onPress={confirmPinnedLocation}>
              <Ionicons name="checkmark-circle" size={18} color={COLORS.white} />
              <Text style={styles.goBtnText}>
                {pinningMode === 'origin' ? 'Confirm Pickup' : 'Confirm Destination'}
              </Text>
            </Pressable>
          </View>
        ) : (
          <>
        {/* Yango / Ride / Uber Pickup & "Where to?" Route Card */}
        <View style={styles.whereRow}>
          <View style={styles.routeBox}>
            <Pressable
              style={styles.routePinRow}
              onPress={() => {
                setActiveSearchField('origin');
                setSearchModalOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Search or pin pickup stop"
            >
              <View style={styles.pickupDot} />
              <Text style={styles.pickupText} numberOfLines={1}>
                {originQuery || 'Current Stop / Pickup'}
              </Text>
              <Ionicons name="pin-outline" size={14} color={COLORS.textMuted} />
            </Pressable>
            <View style={styles.routeBoxDivider} />
            <Pressable
              style={styles.routePinRow}
              onPress={() => {
                setActiveSearchField('destination');
                setSearchModalOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Search or pin destination"
            >
              <View style={styles.destSquare} />
              <Text style={styles.whereText} numberOfLines={1}>
                {destinationQuery || 'Where to?'}
              </Text>
              <Ionicons name="search" size={14} color={COLORS.primary} />
            </Pressable>
          </View>
          <Pressable
            style={styles.swapCircle}
            onPress={() => {
              setOriginQuery(destinationQuery);
              setDestinationQuery(originQuery);
            }}
            accessibilityRole="button"
            accessibilityLabel="Swap origin and destination"
          >
            <Ionicons name="swap-vertical" size={18} color={COLORS.text} />
          </Pressable>
        </View>

        {sheetSnap !== 'peek' && (
          <>
            {/* Quick Mode Switcher */}
            <View style={styles.modeRow}>
          <Pressable
            style={[styles.modePill, sheetMode === 'plan' && styles.modePillActive]}
            onPress={() => setSheetMode('plan')}
          >
            <Text style={sheetMode === 'plan' ? styles.modeTextActive : styles.modeText}>
              Suggested
            </Text>
          </Pressable>
          <Pressable
            style={[styles.modePill, sheetMode === 'lines' && styles.modePillActive]}
            onPress={() => setSheetMode('lines')}
          >
            <Text style={sheetMode === 'lines' ? styles.modeTextActive : styles.modeText}>
              Lines ({visibleRoutes.length})
            </Text>
          </Pressable>
          <Pressable
            style={[styles.modePill, sheetMode === 'nearby' && styles.modePillActive]}
            onPress={() => {
              setSheetMode('nearby');
              void loadNearbyStops();
            }}
          >
            <Text style={sheetMode === 'nearby' ? styles.modeTextActive : styles.modeText}>
              Nearby
            </Text>
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={styles.sheetBody}
          showsVerticalScrollIndicator={false}
        >
          {selectedMapRoute && (
            <Pressable
              style={styles.previewBanner}
              onPress={() => setSelectedMapRouteId(null)}
            >
              <Text style={styles.previewBannerText}>
                Showing {selectedMapRoute.code} on map · Tap to reset
              </Text>
            </Pressable>
          )}

          {sheetMode === 'plan' && (
            <>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.prefStrip}
              >
                {PREFERENCES.map((p) => {
                  const active = preference === p.key;
                  return (
                    <Pressable
                      key={p.key}
                      style={[styles.prefChip, active && styles.prefChipActive]}
                      onPress={() => setPreference(p.key)}
                    >
                      <Text style={active ? styles.prefTextActive : styles.prefText}>
                        {p.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {journeyPlan && (
                <View style={styles.tripCard}>
                  <View style={styles.tripTop}>
                    <View style={styles.tripBadges}>
                      {journeyPlan.legs
                        ?.filter((l) => l.route)
                        .map((l, idx) => (
                          <View
                            key={`${l.route!.id}-${idx}`}
                            style={[
                              styles.lineBadge,
                              { backgroundColor: l.route!.colorHex || COLORS.primary },
                            ]}
                          >
                            <Text style={styles.lineBadgeText}>{l.route!.code}</Text>
                          </View>
                        ))}
                      {(!journeyPlan.legs ||
                        journeyPlan.legs.filter((l) => l.route).length === 0) && (
                        <Text style={styles.tripTitle}>Coverage Notice</Text>
                      )}
                    </View>
                    <Text style={styles.tripEta}>
                      {journeyPlan.legs?.length
                        ? `~${journeyPlan.legs.reduce((sum, l) => sum + l.estimatedMinutes, 0)} min`
                        : ''}
                    </Text>
                  </View>

                  <View style={styles.tripMetaRow}>
                    <Text style={styles.fareText}>
                      {typeof journeyPlan.totalFare === 'number'
                        ? formatFareDisplay(
                            journeyPlan.totalFare,
                            journeyPlan.currency ?? cityPack.city.currency,
                            journeyPlan.fareSource,
                          )
                        : 'Fallback dispatch'}
                    </Text>
                    <View
                      style={[
                        styles.accTag,
                        journeyPlan.accessibilityStatus === 'verified'
                          ? styles.accVerified
                          : styles.accUnaudited,
                      ]}
                    >
                      <Text style={styles.accTagText}>
                        {journeyPlan.accessibilityStatus === 'verified'
                          ? 'Step-Free'
                          : 'Unaudited'}
                      </Text>
                    </View>
                  </View>

                  {(journeyPlan.safetyWarnings?.length ?? 0) > 0 && (
                    <Text style={styles.warnText}>{journeyPlan.safetyWarnings![0]}</Text>
                  )}

                  {journeyPlan.guidanceSteps.map((step, i) => (
                    <Text key={i} style={styles.stepText}>
                      {i + 1}. {step}
                    </Text>
                  ))}

                  {journeyPlan.stops.length > 0 && (
                    <Pressable
                      style={styles.goBtn}
                      onPress={() => {
                        const dest = journeyPlan.stops[journeyPlan.stops.length - 1];
                        if (dest) setSelectedStopId(dest.id);
                        onNavigateToOnboard();
                      }}
                      accessibilityRole="button"
                    >
                      <Ionicons name="navigate" size={16} color={COLORS.white} />
                      <Text style={styles.goBtnText}>GO · Start Live Trip</Text>
                    </Pressable>
                  )}
                </View>
              )}

              {(journeyPlan?.alternatives?.length ?? 0) > 1 && (
                <View style={styles.altCard}>
                  <Text style={styles.altHeader}>Other Options</Text>
                  {journeyPlan!.alternatives!.slice(1).map((alt, idx) => (
                    <View key={idx} style={styles.altRow}>
                      <Text style={styles.altText} numberOfLines={1}>
                        {alt.legs
                          .filter((l) => l.route)
                          .map((l) => l.route!.code)
                          .join(' → ')}{' '}
                        · {formatFareDisplay(alt.totalFare, alt.currency, alt.fareSource)}
                      </Text>
                      <Text style={styles.altEta}>~{alt.totalMinutes} min</Text>
                    </View>
                  ))}
                </View>
              )}

              {approachingBuses.length > 0 && (
                <View style={styles.tripCard}>
                  <View style={styles.tripTop}>
                    <Text style={styles.altHeader}>APPROACHING BUSES &amp; CORRIDORS</Text>
                    <Pressable
                      onPress={() =>
                        void announceMultimodal({
                          message: buildApproachingBusSummary(approachingBuses),
                          profiles,
                          language: t.ttsLocale,
                          haptic: 'arrival',
                        })
                      }
                      accessibilityRole="button"
                      accessibilityLabel="Speak approaching buses and departure guidance"
                    >
                      <Text style={styles.linkText}>Speak</Text>
                    </Pressable>
                  </View>
                  {approachingBuses.map((bus) => (
                    <View key={`${bus.route.id}-${bus.patternId}`} style={styles.altRow}>
                      <View
                        style={[
                          styles.lineBadge,
                          { backgroundColor: bus.route.colorHex || COLORS.primary },
                        ]}
                      >
                        <Text style={styles.lineBadgeText}>{bus.route.code}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.altText} numberOfLines={1}>
                          {bus.passesThroughDestination ? 'To destination · ' : 'Passing by · '}
                          {bus.onwardStopNames.slice(0, 3).join(' → ')}
                        </Text>
                        <Text style={styles.lineMeta} numberOfLines={1}>
                          {bus.departureGuidance}
                        </Text>
                      </View>
                      <Text style={styles.altEta}>{bus.etaMinutes} min</Text>
                    </View>
                  ))}
                </View>
              )}
            </>
          )}

          {sheetMode === 'lines' && (
            <View style={{ gap: SPACE.sm }}>
              <View style={styles.filterRow}>
                <View style={styles.filterInputWrap}>
                  <Ionicons name="search" size={15} color={COLORS.textMuted} />
                  <TextInput
                    style={styles.filterInput}
                    value={searchFilter}
                    onChangeText={setSearchFilter}
                    placeholder={`Search ${cityPack.routes.length} lines...`}
                    placeholderTextColor={COLORS.textMuted}
                  />
                </View>
                <Pressable style={styles.refreshBtn} onPress={() => void refreshData()}>
                  <Ionicons name="refresh" size={17} color={COLORS.primary} />
                </Pressable>
              </View>

              {beaconFeedback && (
                <Text style={styles.beaconNote}>{beaconFeedback}</Text>
              )}

              {visibleRoutes.slice(0, 15).map((route) => {
                const isDemo = Boolean((cityPack.city as { demo?: boolean }).demo);
                const patterns = getRoutePatterns(route);
                const primaryStopId = patterns[0]?.stopIds[0] ?? route.stopIds[0];
                const eta =
                  etaByRouteId.get(route.id) ??
                  buildEtaEstimate({ route, stopId: primaryStopId, isDemo });
                const expanded = expandedRouteId === route.id;

                return (
                  <View key={route.id} style={styles.lineCard}>
                    <Pressable
                      onPress={() => setExpandedRouteId(expanded ? null : route.id)}
                      style={styles.lineTop}
                    >
                      <View
                        style={[
                          styles.lineBadge,
                          { backgroundColor: route.colorHex || COLORS.primary },
                        ]}
                      >
                        <Text style={styles.lineBadgeText}>{route.code}</Text>
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.lineName} numberOfLines={1}>
                          {route.name}
                        </Text>
                        <Text style={styles.lineMeta} numberOfLines={1}>
                          {route.operator} ·{' '}
                          {formatFareDisplay(
                            route.fareEstimateLocal,
                            route.currency,
                            route.fareSource,
                          )}
                        </Text>
                      </View>
                      <View style={styles.etaBox}>
                        <Text style={styles.etaNum}>{eta.minutesAway}</Text>
                        <Text style={styles.etaUnit}>min</Text>
                      </View>
                    </Pressable>

                    {expanded && (
                      <View style={styles.lineActions}>
                        <Pressable
                          style={styles.smallBtn}
                          onPress={() => {
                            setSelectedMapRouteId(route.id);
                            setSheetMode('plan');
                          }}
                        >
                          <Text style={styles.smallBtnText}>Show on Map</Text>
                        </Pressable>
                        <Pressable
                          style={styles.smallBtn}
                          onPress={() => void handleReportBeacon(route.id, route.code)}
                        >
                          <Text style={styles.smallBtnText}>Beacon (2m)</Text>
                        </Pressable>
                        <Pressable
                          style={styles.smallBtnPrimary}
                          onPress={() => {
                            const targetId =
                              patterns[0]?.stopIds[patterns[0].stopIds.length - 1] ??
                              route.stopIds[route.stopIds.length - 1];
                            if (targetId) setSelectedStopId(targetId);
                            onNavigateToOnboard();
                          }}
                        >
                          <Text style={styles.smallBtnPrimaryText}>GO</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          )}

          {sheetMode === 'nearby' && (
            <View style={styles.altCard}>
              <View style={styles.tripTop}>
                <Text style={styles.altHeader}>Stops within 800m</Text>
                <Pressable onPress={() => void loadNearbyStops()}>
                  <Text style={styles.linkText}>Scan</Text>
                </Pressable>
              </View>
              {nearbyStops.length === 0 ? (
                <Text style={styles.altText}>No geo-located stops nearby.</Text>
              ) : (
                nearbyStops.map((n) => (
                  <View key={n.stop.id} style={styles.altRow}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.lineName} numberOfLines={1}>
                        {n.stop.name}
                      </Text>
                      <Text style={styles.lineMeta}>
                        {n.distanceMeters}m · {n.servingRouteIds.length} line(s)
                      </Text>
                    </View>
                    <Pressable
                      style={styles.smallBtnPrimary}
                      onPress={() => {
                        setSelectedStopId(n.stop.id);
                        onNavigateToOnboard();
                      }}
                    >
                      <Text style={styles.smallBtnPrimaryText}>GO</Text>
                    </Pressable>
                  </View>
                ))
              )}
            </View>
          )}
        </ScrollView>
          </>
        )}
          </>
        )}
      </View>

      {/* Yango/Uber-style Destination & Origin Search Modal */}
      <Modal
        visible={searchModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setSearchModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Set Route</Text>
              <Pressable
                onPress={() => setSearchModalOpen(false)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={20} color={COLORS.textSecondary} />
              </Pressable>
            </View>

            <View style={styles.modalInputWrap}>
              <Ionicons name="radio-button-on" size={14} color={COLORS.success} />
              <TextInput
                style={styles.modalInput}
                value={originQuery}
                onFocus={() => setActiveSearchField('origin')}
                onChangeText={(txt) => {
                  setActiveSearchField('origin');
                  setOriginQuery(txt);
                }}
                placeholder="From (stop or area)..."
                placeholderTextColor={COLORS.textMuted}
              />
              <Pressable
                onPress={handleUseCurrentLocation}
                style={styles.gpsInlineBtn}
                accessibilityRole="button"
                accessibilityLabel="Use current GPS location as pickup"
              >
                <Ionicons name="locate" size={15} color={COLORS.primary} />
              </Pressable>
            </View>
            {gpsStatus && <Text style={styles.gpsStatusText}>{gpsStatus}</Text>}

            <View style={styles.modalInputWrap}>
              <Ionicons name="location" size={14} color={COLORS.danger} />
              <TextInput
                style={styles.modalInput}
                value={destinationQuery}
                onFocus={() => setActiveSearchField('destination')}
                onChangeText={(txt) => {
                  setActiveSearchField('destination');
                  setDestinationQuery(txt);
                }}
                placeholder="Where to?"
                placeholderTextColor={COLORS.textMuted}
              />
            </View>

            <Pressable
              style={styles.chooseMapBtn}
              onPress={() => startMapPinning(activeSearchField)}
              accessibilityRole="button"
            >
              <Ionicons name="map-outline" size={16} color={COLORS.primary} />
              <Text style={styles.chooseMapBtnText}>
                Choose {activeSearchField === 'origin' ? 'pickup' : 'destination'} on map
              </Text>
            </Pressable>

            <ScrollView style={styles.autocompleteScroll} showsVerticalScrollIndicator={false}>
              <Text style={styles.groupLabel}>
                LIVE {activeSearchField === 'origin' ? 'PICKUP' : 'DESTINATION'} MATCHES
              </Text>
              <View style={styles.presetCol}>
                {localAutocompleteStops.map((stop) => {
                  const shortName = stop.name.split('(')[0].trim();
                  return (
                    <Pressable
                      key={stop.id}
                      style={styles.presetItem}
                      onPress={() => {
                        if (activeSearchField === 'origin') {
                          setOriginQuery(shortName);
                        } else {
                          setDestinationQuery(shortName);
                        }
                        setSelectedMapRouteId(null);
                        setSearchModalOpen(false);
                      }}
                    >
                      <Ionicons name="bus-outline" size={16} color={COLORS.primary} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.presetItemText}>{stop.name}</Text>
                        <Text style={styles.suggestionSub}>
                          Wheelchair: {stop.accessibility.wheelchairBoarding}
                          {stop.accessibility.tactilePavingStatus === 'intact'
                            ? ' · Tactile paving'
                            : ''}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}

                {remoteSuggestions.map((item) => (
                  <Pressable
                    key={item.id}
                    style={styles.presetItem}
                    onPress={() => {
                      if (activeSearchField === 'origin') {
                        setOriginQuery(item.stopName);
                      } else {
                        setDestinationQuery(item.stopName);
                      }
                      setSelectedMapRouteId(null);
                      setSearchModalOpen(false);
                    }}
                  >
                    <Ionicons name="location-outline" size={16} color={COLORS.textSecondary} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.presetItemText}>{item.label}</Text>
                      <Text style={styles.suggestionSub}>
                        {item.sub} · Nearest stop: {item.stopName}
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </View>

              <Text style={[styles.groupLabel, { marginTop: 10 }]}>QUICK CORRIDORS</Text>
              <View style={styles.presetCol}>
                {presets.map(([orig, dest]) => (
                  <Pressable
                    key={`${orig}-${dest}`}
                    style={styles.presetItem}
                    onPress={() => {
                      setOriginQuery(orig);
                      setDestinationQuery(dest);
                      setSelectedMapRouteId(null);
                      setSearchModalOpen(false);
                    }}
                  >
                    <Ionicons name="time-outline" size={16} color={COLORS.textMuted} />
                    <Text style={styles.presetItemText}>
                      {orig} → {dest}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>

            <Pressable
              style={styles.goBtn}
              onPress={() => {
                setSelectedMapRouteId(null);
                setSearchModalOpen(false);
              }}
            >
              <Text style={styles.goBtnText}>Find Routes</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#E2E8F0',
  },
  mapContainer: {
    ...StyleSheet.absoluteFillObject,
  },
  floatingMapPill: {
    position: 'absolute',
    top: 14,
    left: 14,
    zIndex: 400,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW.card,
  },
  floatingMapPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
    fontFamily: FONT.family,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 500,
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 6,
    paddingHorizontal: SPACE.lg,
    gap: SPACE.md,
    ...SHADOW.card,
  },
  grabHandleHit: {
    paddingVertical: 6,
    alignItems: 'center',
  },
  grabHandle: {
    width: 40,
    height: 4,
    borderRadius: 999,
    backgroundColor: COLORS.borderStrong,
  },
  whereRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  routeBox: {
    flex: 1,
    minWidth: 0,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
  },
  routePinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  pickupDot: {
    width: 9,
    height: 9,
    borderRadius: 999,
    backgroundColor: '#16A34A',
  },
  destSquare: {
    width: 9,
    height: 9,
    borderRadius: 2,
    backgroundColor: COLORS.text,
  },
  pickupText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textSecondary,
    fontFamily: FONT.family,
  },
  routeBoxDivider: {
    height: 1,
    backgroundColor: COLORS.border,
    marginLeft: 19,
  },
  whereText: {
    flex: 1,
    ...FONT.body,
    fontWeight: '700',
    color: COLORS.text,
    fontFamily: FONT.family,
  },
  swapCircle: {
    width: 40,
    height: 40,
    borderRadius: 999,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeRow: { flexDirection: 'row', gap: SPACE.sm },
  modePill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
  },
  modePillActive: { backgroundColor: COLORS.text },
  modeText: {
    ...FONT.caption,
    fontWeight: '700',
    color: COLORS.textSecondary,
    fontFamily: FONT.family,
  },
  modeTextActive: {
    ...FONT.caption,
    fontWeight: '700',
    color: COLORS.white,
    fontFamily: FONT.family,
  },
  sheetBody: { gap: SPACE.md, paddingBottom: SPACE.xl },
  previewBanner: {
    backgroundColor: COLORS.accentLight,
    padding: SPACE.sm,
    borderRadius: RADIUS.sm,
  },
  previewBannerText: {
    ...FONT.caption,
    color: COLORS.accent,
    fontWeight: '700',
    fontFamily: FONT.family,
  },
  prefStrip: { gap: SPACE.sm },
  prefChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  prefChipActive: { backgroundColor: COLORS.primaryLight, borderColor: COLORS.primary },
  prefText: { ...FONT.caption, color: COLORS.textSecondary, fontFamily: FONT.family },
  prefTextActive: {
    ...FONT.caption,
    fontWeight: '700',
    color: COLORS.primaryDark,
    fontFamily: FONT.family,
  },
  tripCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACE.lg,
    gap: SPACE.sm,
    ...SHADOW.card,
  },
  tripTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tripBadges: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  tripTitle: { ...FONT.h2, color: COLORS.text, fontFamily: FONT.family },
  tripEta: { ...FONT.h2, color: COLORS.text, fontFamily: FONT.family },
  tripMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  fareText: {
    ...FONT.body,
    fontWeight: '700',
    color: COLORS.primaryDark,
    fontFamily: FONT.family,
  },
  accTag: { borderRadius: RADIUS.pill, paddingHorizontal: 9, paddingVertical: 3 },
  accVerified: { backgroundColor: COLORS.successLight },
  accUnaudited: { backgroundColor: COLORS.warningLight },
  accTagText: { ...FONT.micro, color: COLORS.text, fontFamily: FONT.family },
  warnText: { ...FONT.caption, color: COLORS.danger, fontFamily: FONT.family },
  stepText: { ...FONT.caption, color: COLORS.textSecondary, fontFamily: FONT.family },
  goBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.primary,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    marginTop: SPACE.xs,
  },
  goBtnText: {
    color: COLORS.white,
    fontSize: 15,
    fontWeight: '700',
    fontFamily: FONT.family,
  },
  altCard: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    padding: SPACE.md,
    gap: SPACE.sm,
  },
  altHeader: { ...FONT.h2, color: COLORS.text, fontFamily: FONT.family },
  altRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: SPACE.sm,
    paddingVertical: 4,
  },
  altText: { flex: 1, ...FONT.caption, color: COLORS.textSecondary, fontFamily: FONT.family },
  altEta: { ...FONT.caption, fontWeight: '700', color: COLORS.text, fontFamily: FONT.family },
  filterRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  filterInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACE.md,
    paddingVertical: 8,
  },
  filterInput: { flex: 1, fontSize: 14, color: COLORS.text, fontFamily: FONT.family },
  refreshBtn: {
    width: 38,
    height: 38,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  beaconNote: { ...FONT.caption, color: COLORS.success, fontFamily: FONT.family },
  lineCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACE.md,
    gap: SPACE.sm,
  },
  lineTop: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  lineBadge: {
    minWidth: 42,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  lineBadgeText: {
    color: COLORS.white,
    fontSize: 12,
    fontWeight: '800',
    fontFamily: FONT.family,
  },
  lineName: { ...FONT.body, fontWeight: '700', color: COLORS.text, fontFamily: FONT.family },
  lineMeta: { ...FONT.caption, color: COLORS.textMuted, fontFamily: FONT.family },
  etaBox: { alignItems: 'flex-end', minWidth: 34 },
  etaNum: { ...FONT.eta, color: COLORS.text, fontFamily: FONT.family },
  etaUnit: { ...FONT.micro, color: COLORS.textMuted, fontFamily: FONT.family },
  lineActions: {
    flexDirection: 'row',
    gap: SPACE.sm,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: SPACE.sm,
  },
  smallBtn: {
    flex: 1,
    backgroundColor: COLORS.surfaceMuted,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  smallBtnText: { ...FONT.caption, fontWeight: '700', color: COLORS.text, fontFamily: FONT.family },
  smallBtnPrimary: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  smallBtnPrimaryText: {
    ...FONT.caption,
    fontWeight: '800',
    color: COLORS.white,
    fontFamily: FONT.family,
  },
  linkText: { ...FONT.caption, fontWeight: '700', color: COLORS.primary, fontFamily: FONT.family },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.45)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  modalSheet: {
    width: '100%',
    maxWidth: 480,
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: SPACE.lg,
    gap: SPACE.md,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalTitle: { ...FONT.h1, color: COLORS.text, fontFamily: FONT.family },
  closeBtn: {
    padding: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceMuted,
  },
  modalInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACE.md,
    paddingVertical: 10,
  },
  modalInput: { flex: 1, fontSize: 14, color: COLORS.text, fontFamily: FONT.family },
  groupLabel: { ...FONT.micro, color: COLORS.textMuted, fontFamily: FONT.family },
  presetCol: { gap: SPACE.sm },
  presetItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  presetItemText: { ...FONT.body, color: COLORS.text, fontFamily: FONT.family },
  suggestionSub: { ...FONT.micro, color: COLORS.textMuted, fontFamily: FONT.family },
  autocompleteScroll: { maxHeight: 250 },
  chooseMapBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.primaryLight,
    borderRadius: RADIUS.sm,
    paddingVertical: 10,
  },
  chooseMapBtnText: {
    ...FONT.caption,
    fontWeight: '700',
    color: COLORS.primaryDark,
    fontFamily: FONT.family,
  },
  gpsInlineBtn: {
    padding: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.primaryLight,
  },
  gpsStatusText: {
    ...FONT.micro,
    color: COLORS.primaryDark,
    fontFamily: FONT.family,
  },
  pinConfirmBox: { gap: SPACE.md },
  pinConfirmHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACE.sm,
  },
  pinConfirmTextWrap: { flex: 1, minWidth: 0, gap: 2 },
  pinConfirmEyebrow: {
    ...FONT.micro,
    color: COLORS.primary,
    fontWeight: '800',
    fontFamily: FONT.family,
  },
  pinConfirmTitle: {
    ...FONT.h1,
    color: COLORS.text,
    fontFamily: FONT.family,
  },
  pinConfirmSub: {
    ...FONT.caption,
    color: COLORS.textSecondary,
    fontFamily: FONT.family,
  },
  pinCancelBtn: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  pinCancelText: {
    ...FONT.caption,
    fontWeight: '700',
    color: COLORS.textSecondary,
    fontFamily: FONT.family,
  },
});
