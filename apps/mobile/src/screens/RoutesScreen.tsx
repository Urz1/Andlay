import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  formatDistanceForUnit,
  formatFareDisplay,
  getRoutePatterns,
  haversineMeters,
  planAccessibleTrip,
  type HazardReport,
  type JourneyPreference,
  type LiveBusMarker,
  type NearbyStopResult,
  type TransitStop,
} from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';
import { JourneyMapCard } from '../components/JourneyMapCard';
import { ShowDriverCardModal } from '../components/ShowDriverCardModal';
import { fieldTelemetry } from '../services/fieldTelemetry';
import { announceMultimodal } from '../services/SpeechService';
import {
  fetchLiveDrivers,
  findNearbyStopsOnlineFirst,
  getDeviceCoordinates,
  getLocationIssue,
  planTripOnlineFirst,
} from '../services/TransitApiClient';
import { COLORS, FONT, RADIUS, SHADOW, SPACE, WCAG_METRICS } from '../theme/tokens';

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
];

const ONE_TAP_BARRIERS: { category: HazardReport['category']; label: string }[] = [
  { category: 'broken_ramp', label: 'Broken Ramp' },
  { category: 'blocked_curb_cut', label: 'Blocked Curb Cut' },
  { category: 'flooded_stop', label: 'Flooded Stop' },
  { category: 'out_of_service_elevator', label: 'Out-of-Service Elevator' },
];

export function RoutesScreen({ onNavigateToOnboard }: RoutesScreenProps) {
  const {
    cityPack,
    userCoords,
    userAccuracyM,
    gpsIssue,
    profiles,
    routineConfig,
    etas,
    refreshData,
    addHazard,
    setSelectedStopId,
    reportBusBeacon,
    requestVoiceDictation,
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
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('peek');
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
  const [originQuery, setOriginQueryRaw] = useState<string>(defaultCorridor.orig);
  // While true the start follows the rider's GPS; any choice the rider makes pins it.
  const originFollowsGps = useRef(true);
  const setOriginQuery = (v: string) => {
    originFollowsGps.current = false;
    setOriginQueryRaw(v);
  };
  const [destinationQuery, setDestinationQuery] = useState<string>(defaultCorridor.dest);
  const [debouncedOrigin, setDebouncedOrigin] = useState<string>(defaultCorridor.orig);
  const [debouncedDest, setDebouncedDest] = useState<string>(defaultCorridor.dest);
  const [preference, setPreference] = useState<JourneyPreference>('balanced');
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [nearbyStops, setNearbyStops] = useState<NearbyStopResult[]>([]);
  const [selectedMapRouteId, setSelectedMapRouteId] = useState<string | null>(null);
  const [liveDrivers, setLiveDrivers] = useState<LiveBusMarker[]>([]);
  const [driverCardOpen, setDriverCardOpen] = useState(false);
  const [barrierRerouteBanner, setBarrierRerouteBanner] = useState<string | null>(null);
  const [rehearseOpen, setRehearseOpen] = useState(false);
  const [rehearseIdx, setRehearseIdx] = useState(0);

  useEffect(() => {
    originFollowsGps.current = true;
    setOriginQueryRaw(defaultCorridor.orig);
    setDestinationQuery(defaultCorridor.dest);
    setDebouncedOrigin(defaultCorridor.orig);
    setDebouncedDest(defaultCorridor.dest);
    setSelectedMapRouteId(null);
    setNearbyStops([]);
  }, [cityPack.city.id, defaultCorridor.orig, defaultCorridor.dest]);

  // The start follows the GPS (nearest stop within 3 km) until the rider chooses a start themselves.
  useEffect(() => {
    if (!userCoords || !originFollowsGps.current) return;
    let best: { name: string; d: number } | null = null;
    for (const st of cityPack.stops) {
      if (st.lat === null || st.lon === null) continue;
      const dy = (st.lat - userCoords.lat) * 111_000;
      const dx = (st.lon - userCoords.lon) * 111_000 * Math.cos((userCoords.lat * Math.PI) / 180);
      const d = Math.hypot(dx, dy);
      if (!best || d < best.d) best = { name: st.name, d };
    }
    if (best && best.d <= 3000 && best.name !== originQuery) {
      setOriginQueryRaw(best.name);
      setDebouncedOrigin(best.name);
    }
  }, [userCoords, cityPack, originQuery]);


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
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const result = planAccessibleTrip({
      pack: cityPack,
      profiles,
      originQuery: debouncedOrigin.trim() || undefined,
      destinationQuery: debouncedDest.trim() || undefined,
      preference,
    });
    const elapsedMs = Math.round(
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
    );
    fieldTelemetry.record({
      kind: 'routing_latency',
      durationMs: Math.max(0, elapsedMs),
      meta: { cityId: cityPack.city.id, kind: result.kind, preference },
    });
    return result;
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

  // Live Trip watches the stop where this trip ends.
  const plannedDestinationId = journeyPlan?.stops[journeyPlan.stops.length - 1]?.id;
  useEffect(() => {
    if (plannedDestinationId) setSelectedStopId(plannedDestinationId);
  }, [plannedDestinationId, setSelectedStopId]);

  const handleOneTapBarrierReport = (
    category: HazardReport['category'],
    label: string,
  ) => {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const targetStop = journeyPlan?.stops[0] ?? cityPack.stops[0];
    const optimisticHazard: HazardReport = {
      id: `haz-reroute-${Date.now()}`,
      cityId: cityPack.city.id,
      stopId: targetStop?.id,
      lat: targetStop?.lat ?? undefined,
      lon: targetStop?.lon ?? undefined,
      severity: 'high',
      category,
      description: `${label} reported via 1-tap barrier alert`,
      status: 'reported',
      createdAtIso: new Date().toISOString(),
    };

    const stepFreeProfiles = profiles.includes('step_free')
      ? profiles
      : [...profiles, 'step_free' as const];
    const rerouted = planAccessibleTrip({
      pack: {
        ...cityPack,
        hazards: [optimisticHazard, ...cityPack.hazards],
      },
      profiles: stepFreeProfiles,
      originQuery: debouncedOrigin.trim() || undefined,
      destinationQuery: debouncedDest.trim() || undefined,
      preference: 'accessibility',
    });
    const elapsedMs = Math.max(
      1,
      Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0),
    );
    setApiJourneyPlan({ plan: rerouted, source: 'offline_cache' });
    setBarrierRerouteBanner(
      `${label} flagged locally & queued to outbox · Barrier-free reroute (<8% grade) in ${elapsedMs}ms`,
    );

    void addHazard({
      cityId: cityPack.city.id,
      stopId: targetStop?.id,
      lat: targetStop?.lat ?? undefined,
      lon: targetStop?.lon ?? undefined,
      severity: 'high',
      category,
      description: `${label} reported via 1-tap barrier alert`,
    });

    void announceMultimodal({
      message: `${label} reported. Barrier-free route recalculated in ${elapsedMs} milliseconds.`,
      profiles,
      language: t.ttsLocale,
      haptic: 'hazard_alert',
    });
  };

  const riderReferenceCoords = useMemo(() => {
    const firstLegStop = journeyPlan?.stops.find(
      (s) => s.lat !== null && s.lon !== null,
    );
    if (firstLegStop && firstLegStop.lat !== null && firstLegStop.lon !== null) {
      return { lat: firstLegStop.lat, lon: firstLegStop.lon };
    }
    const fallback = cityPack.stops.find((s) => s.lat !== null && s.lon !== null);
    return fallback && fallback.lat !== null && fallback.lon !== null
      ? { lat: fallback.lat, lon: fallback.lon }
      : undefined;
  }, [journeyPlan, cityPack.stops]);

  // Show live GPS buses on the active path/route, or synthesize clear schedule-based
  // directional bus icons along the selected route/path before a trip starts.
  const displayedBuses = useMemo<LiveBusMarker[]>(() => {
    const activeRouteIds = new Set<string>();
    if (selectedMapRoute) {
      activeRouteIds.add(selectedMapRoute.id);
    } else if (journeyPlan) {
      for (const leg of journeyPlan.legs ?? []) {
        if (leg.route) activeRouteIds.add(leg.route.id);
      }
      if (journeyPlan.route) activeRouteIds.add(journeyPlan.route.id);
    }

    const matchingLive =
      activeRouteIds.size > 0
        ? liveDrivers.filter((d) => activeRouteIds.has(d.routeId))
        : liveDrivers;

    if (matchingLive.length > 0) {
      return matchingLive;
    }

    const targetRoutes =
      activeRouteIds.size > 0
        ? cityPack.routes.filter((r) => activeRouteIds.has(r.id))
        : cityPack.routes.slice(0, 2);

    const synthetic: LiveBusMarker[] = [];
    const nowIso = new Date().toISOString();

    for (const route of targetRoutes) {
      const stopIds = getRoutePatterns(route)[0]?.stopIds ?? route.stopIds;
      const geo = stopIds
        .map((id) => stopsById.get(id))
        .filter((s): s is TransitStop & { lat: number; lon: number } => Boolean(s && s.lat !== null && s.lon !== null));
      if (geo.length < 2) continue;

      const anchor = riderReferenceCoords ?? { lat: geo[0].lat, lon: geo[0].lon };
      const computeDeg = (lat1: number, lon1: number, lat2: number, lon2: number) => {
        const dLon = ((lon2 - lon1) * Math.PI) / 180;
        const r1 = (lat1 * Math.PI) / 180;
        const r2 = (lat2 * Math.PI) / 180;
        const y = Math.sin(dLon) * Math.cos(r2);
        const x = Math.cos(r1) * Math.sin(r2) - Math.sin(r1) * Math.cos(r2) * Math.cos(dLon);
        return (Math.round((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
      };

      const acc = {
        wheelchairRamp: Boolean(route.vehicleAccessibility.rampOrLift),
        lowFloor: route.vehicleAccessibility.floorType === 'low_floor_kneeling',
        audioAnnouncements: Boolean(route.vehicleAccessibility.audioStopAnnouncements),
        visualDisplay: Boolean(route.vehicleAccessibility.visualStopDisplays),
        prioritySeatingAvailable: true,
      };

      const b1Lat = geo[0].lat + (geo[1].lat - geo[0].lat) * 0.35;
      const b1Lon = geo[0].lon + (geo[1].lon - geo[0].lon) * 0.35;
      const b1Dist = Math.round(haversineMeters(b1Lat, b1Lon, anchor.lat, anchor.lon));
      synthetic.push({
        driverId: `sched-${route.id}-1`,
        cityId: cityPack.city.id,
        routeId: route.id,
        routeCode: route.code,
        directionId: '0',
        headsign: route.name,
        lat: b1Lat,
        lon: b1Lon,
        headingDeg: computeDeg(geo[0].lat, geo[0].lon, geo[1].lat, geo[1].lon),
        speedKmh: 24,
        distanceMeters: b1Dist,
        etaMinutes: Math.max(1, Math.round(b1Dist / 400)),
        headingTowardRider: true,
        updatedAtIso: nowIso,
        accessibility: acc,
      });

      const lastIdx = geo.length - 1;
      const prevIdx = Math.max(0, lastIdx - 1);
      const b2Lat = geo[prevIdx].lat + (geo[lastIdx].lat - geo[prevIdx].lat) * 0.65;
      const b2Lon = geo[prevIdx].lon + (geo[lastIdx].lon - geo[prevIdx].lon) * 0.65;
      const b2Dist = Math.round(haversineMeters(b2Lat, b2Lon, anchor.lat, anchor.lon));
      synthetic.push({
        driverId: `sched-${route.id}-2`,
        cityId: cityPack.city.id,
        routeId: route.id,
        routeCode: route.code,
        directionId: '1',
        headsign: route.name,
        lat: b2Lat,
        lon: b2Lon,
        headingDeg: computeDeg(geo[lastIdx].lat, geo[lastIdx].lon, geo[prevIdx].lat, geo[prevIdx].lon),
        speedKmh: 22,
        distanceMeters: b2Dist,
        etaMinutes: Math.max(2, Math.round(b2Dist / 380)),
        headingTowardRider: false,
        updatedAtIso: nowIso,
        accessibility: acc,
      });
    }

    return synthetic;
  }, [liveDrivers, selectedMapRoute, journeyPlan, cityPack, stopsById, riderReferenceCoords]);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      const drivers = await fetchLiveDrivers(cityPack.city.id, riderReferenceCoords);
      if (active) setLiveDrivers(drivers);
    };
    void poll();
    const timer = setInterval(() => {
      void poll();
    }, 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [cityPack.city.id, riderReferenceCoords?.lat, riderReferenceCoords?.lon]);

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

  const [nearbyState, setNearbyState] = useState<'idle' | 'loading' | 'done' | 'nolocation'>('idle');
  const [showAllLines, setShowAllLines] = useState(false);
  const [showBarriers, setShowBarriers] = useState(false);
  const loadNearbyStops = async () => {
    // Use where the rider actually is; fall back to the city's first stop only so the list is never empty in a demo.
    const here = userCoords ?? null;
    const anchor = here ?? cityPack.stops.find((s) => s.lat !== null && s.lon !== null && s.lat !== undefined);
    const lat = anchor ? (anchor as { lat: number | null }).lat : null;
    const lon = anchor ? ('lon' in anchor ? (anchor as { lon: number | null }).lon : null) : null;
    if (lat === null || lon === null) {
      setNearbyStops([]);
      setNearbyState('nolocation');
      return;
    }
    setNearbyState('loading');
    const res = await findNearbyStopsOnlineFirst({ pack: cityPack, lat, lon, radiusMeters: 1200 });
    setNearbyStops(res.stops.slice(0, 10));
    setNearbyState(here ? 'done' : 'nolocation');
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

  const handleUseCurrentLocation = async () => {
    setGpsStatus('Locating...');
    const here = userCoords ?? (await getDeviceCoordinates());
    if (!here) {
      const why = getLocationIssue();
      setGpsStatus(
        why.includes('permission')
          ? 'Location is off for this app. Allow it in Settings, or choose the pickup on the map.'
          : 'Could not get your location. Check that GPS is on, or choose the pickup on the map.',
      );
      return;
    }
    const { nearest, distanceMeters } = findNearestStopToCoords(here.lat, here.lon);
    if (nearest) {
      const name = nearest.name.split('(')[0].trim();
      setOriginQuery(name);
      originFollowsGps.current = true; // keep following the rider as they move
      setSelectedMapRouteId(null);
      setGpsStatus(`Starting from ${name}, ${distanceMeters ?? 0} m from you.`);
    } else {
      setGpsStatus('No bus stop near you. Move closer to a road or pick a stop yourself.');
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
    // With nothing typed, offer the stops closest to the rider first.
    if (!q && userCoords) {
      const dist = (s: { lat: number | null; lon: number | null }) =>
        s.lat === null || s.lon === null
          ? Number.MAX_VALUE
          : Math.hypot(
              (s.lat - userCoords.lat) * 111_320,
              (s.lon - userCoords.lon) * 111_320 * Math.cos((userCoords.lat * Math.PI) / 180),
            );
      list.sort((a, b) => dist(a) - dist(b));
    }
    // The same stop appears once per direction; show each name once.
    const seen = new Set<string>();
    return list
      .filter((s) => {
        const key = s.name.split('(')[0].trim().toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 6);
  }, [cityPack.stops, activeQueryText, userCoords]);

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
          liveBuses={displayedBuses}
          activeProfiles={profiles}
          edgeToEdge
          fullBleed
          bottomInset={sheetSnap === 'peek' ? 140 : 320}
          pinningMode={pinningMode}
          onLocateMe={() => void handleUseCurrentLocation()}
          onMapPinChange={({ lat, lon }) => {
            const { nearest, distanceMeters } = findNearestStopToCoords(lat, lon);
            setPinnedCandidate({
              label: nearest
                ? nearest.name.split('(')[0].trim()
                : 'Dropped pin',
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
          <Text style={styles.floatingMapPillText} maxFontSizeMultiplier={1.3}>
            {sheetSnap === 'peek'
              ? 'Show Routes'
              : sheetSnap === 'full'
                ? 'Show Map'
                : 'Full Map'}
          </Text>
        </Pressable>

        {/* Active Accessibility Profile Floating Pill (top-right) */}
        <View
          style={[
            styles.floatingProfilePill,
            {
              backgroundColor: '#0F766E',
              borderColor: '#FFFFFF',
            },
          ]}
        >
          <Ionicons
            name={
              routineConfig.modeId === 'wheelchair_barrier_free'
                ? 'accessibility'
                : routineConfig.modeId === 'deaf_visual_haptic'
                  ? 'eye'
                  : routineConfig.modeId === 'cognitive_step_by_step'
                    ? 'list'
                    : routineConfig.modeId === 'elderly_simplified'
                      ? 'sunny'
                      : 'volume-high'
            }
            size={14}
            color="#FFFFFF"
          />
          <Text style={styles.floatingProfilePillText} maxFontSizeMultiplier={1.3}>
            {routineConfig.modeId === 'wheelchair_barrier_free'
              ? 'Step-Free (Wheelchair)'
              : routineConfig.modeId === 'deaf_visual_haptic'
                ? 'Visual & Haptic'
                : routineConfig.modeId === 'cognitive_step_by_step'
                  ? 'Cognitive Mode'
                  : routineConfig.modeId === 'elderly_simplified'
                    ? 'Easy Mode'
                    : 'Voice-First'}
          </Text>
        </View>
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
              <Pressable accessibilityRole="button"
                style={styles.pinCancelBtn}
                onPress={() => {
                  setPinningMode(null);
                  setSheetSnap('half');
                }}
              >
                <Text style={styles.pinCancelText}>Cancel</Text>
              </Pressable>
            </View>
            <Pressable accessibilityRole="button" style={styles.goBtn} onPress={confirmPinnedLocation}>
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
                {originFollowsGps.current && !userCoords
                  ? 'Finding you…'
                  : originFollowsGps.current && userCoords
                  ? `My location · near ${originQuery}${userAccuracyM ? ` (±${Math.round(userAccuracyM)} m)` : ''}`
                  : originQuery || 'Current Stop / Pickup'}
              </Text>
              <Ionicons
                name={originFollowsGps.current && userCoords ? 'locate' : 'pin-outline'}
                size={16}
                color={originFollowsGps.current && userCoords ? '#1D6FE0' : COLORS.textMuted}
              />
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
              <Text
                style={[
                  styles.whereText,
                  routineConfig.modeId === 'elderly_simplified' && { fontSize: 18 },
                ]}
                numberOfLines={1}
              >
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
          <Pressable
            style={styles.swapCircle}
            onPress={() => startMapPinning('destination')}
            accessibilityRole="button"
            accessibilityLabel="Pin destination on map"
          >
            <Ionicons name="map-outline" size={18} color={COLORS.primaryDark} />
          </Pressable>
        </View>

        {sheetSnap !== 'peek' && (
          <>
            {/* Quick Mode Switcher */}
            <View style={styles.modeRow}>
          <Pressable accessibilityRole="button"
            style={[styles.modePill, sheetMode === 'plan' && styles.modePillActive]}
            onPress={() => setSheetMode('plan')}
          >
            <Text style={sheetMode === 'plan' ? styles.modeTextActive : styles.modeText}>
              Suggested
            </Text>
          </Pressable>
          <Pressable accessibilityRole="button"
            style={[styles.modePill, sheetMode === 'lines' && styles.modePillActive]}
            onPress={() => setSheetMode('lines')}
          >
            <Text style={sheetMode === 'lines' ? styles.modeTextActive : styles.modeText}>
              Lines ({visibleRoutes.length})
            </Text>
          </Pressable>
          <Pressable accessibilityRole="button"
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
            <Pressable accessibilityRole="button"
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
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.prefStrip}>
                {PREFERENCES.map((p) => {
                  const active = preference === p.key;
                  const icon = ({ balanced: 'sparkles-outline', accessibility: 'accessibility-outline', safety: 'shield-checkmark-outline', affordability: 'cash-outline' } as const)[p.key as 'balanced'];
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      key={p.key}
                      style={[styles.prefChip, active && styles.prefChipActive]}
                      onPress={() => setPreference(p.key)}
                    >
                      <Ionicons name={icon ?? 'ellipse-outline'} size={18} color={active ? '#FFFFFF' : '#0B1F3A'} />
                      <Text style={active ? styles.prefTextActive : styles.prefText}>{p.label}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {journeyPlan && (
                <View style={styles.tripCard}>
                  {(journeyPlan.legs?.filter((l) => l.route).length ?? 0) > 0 && (
                    <Text style={{ fontSize: 14, fontWeight: '800', color: COLORS.primary }}>
                      Best route for you
                    </Text>
                  )}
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
                        <Text style={styles.tripTitle}>No bus on this trip yet</Text>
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
                        : 'Fare not available'}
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
                          ? 'Step-free checked'
                          : 'Not checked yet'}
                      </Text>
                    </View>
                  </View>

                  {(journeyPlan.safetyWarnings?.length ?? 0) > 0 && (
                    <Text style={styles.warnText}>{journeyPlan.safetyWarnings![0]}</Text>
                  )}

                  <View style={{ gap: 10, marginTop: 4 }}>
                    {journeyPlan.guidanceSteps.map((step, i) => (
                      <View key={i} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
                        <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: '#FFC20E', alignItems: 'center', justifyContent: 'center' }}>
                          <Text style={{ fontSize: 14, fontWeight: '800', color: '#0B1F3A' }}>{i + 1}</Text>
                        </View>
                        <Text style={[styles.stepText, { flex: 1, fontSize: 16, lineHeight: 22, color: '#0B1F3A' }]}>{step}</Text>
                      </View>
                    ))}
                  </View>

                  {journeyPlan.stops.length > 0 && (
                    <View style={{ flexDirection: 'row', gap: SPACE.sm, flexWrap: 'wrap' }}>
                      <Pressable
                        style={[styles.goBtn, { flex: 1, minWidth: 180 }]}
                        onPress={() => {
                          const dest = journeyPlan.stops[journeyPlan.stops.length - 1];
                          if (dest) setSelectedStopId(dest.id);
                          onNavigateToOnboard();
                        }}
                        accessibilityRole="button"
                        accessibilityLabel="Start live trip"
                      >
                        <Ionicons name="navigate" size={16} color={COLORS.white} />
                        <Text style={styles.goBtnText}>Go</Text>
                      </Pressable>
                      {(routineConfig.modeId === 'deaf_visual_haptic' ||
                        routineConfig.modeId === 'wheelchair_barrier_free') && (
                        <Pressable
                          style={[
                            styles.goBtn,
                            { backgroundColor: '#0F172A', borderWidth: 1.5, borderColor: '#38BDF8' },
                          ]}
                          onPress={() => setDriverCardOpen(true)}
                          accessibilityRole="button"
                          accessibilityLabel="Show Driver Card"
                          accessibilityHint="Opens full-screen high-contrast driver communication card with brightness boost"
                        >
                          <Ionicons name="card" size={16} color="#FACC15" />
                          <Text style={[styles.goBtnText, { color: '#FACC15' }]}>Show Driver Card</Text>
                        </Pressable>
                      )}
                      {(routineConfig.modeId === 'cognitive_step_by_step' ||
                        routineConfig.modeId === 'elderly_simplified') && (
                        <Pressable
                          style={[
                            styles.goBtn,
                            { backgroundColor: '#0F766E', flex: 1, minWidth: 170 },
                          ]}
                          onPress={() => {
                            setRehearseIdx(0);
                            setRehearseOpen(true);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel="Rehearse My Trip"
                          accessibilityHint="Calm step-by-step dry-run preview before leaving home"
                        >
                          <Ionicons name="walk" size={16} color="#FFFFFF" />
                          <Text style={styles.goBtnText}>Rehearse My Trip</Text>
                        </Pressable>
                      )}
                    </View>
                  )}

                  <View style={{ marginTop: SPACE.sm, paddingTop: SPACE.sm, borderTopWidth: 1, borderTopColor: COLORS.border }}>
                    <Pressable
                      onPress={() => setShowBarriers((v) => !v)}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: showBarriers }}
                      accessibilityLabel="Blocked? Report a barrier"
                      style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 }}
                    >
                      <Ionicons name="alert-circle-outline" size={20} color="#991B1B" />
                      <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: '#991B1B' }}>Blocked? Report it</Text>
                      <Ionicons name={showBarriers ? 'chevron-up' : 'chevron-down'} size={20} color="#991B1B" />
                    </Pressable>
                    {showBarriers && (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {ONE_TAP_BARRIERS.map((b) => (
                        <Pressable
                          key={b.category}
                          onPress={() => handleOneTapBarrierReport(b.category, b.label)}
                          style={{
                            backgroundColor: '#FEF2F2',
                            borderColor: '#B91C1C',
                            borderWidth: 1.5,
                            borderRadius: 999,
                            paddingHorizontal: 12,
                            paddingVertical: 10,
                            minHeight: Math.max(WCAG_METRICS.touchTargetStandardDp, routineConfig.minTouchTargetDp),
                            justifyContent: 'center',
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Report ${b.label} and reroute step-free`}
                          accessibilityHint="Flags barrier locally, queues outbox with vector clock, and recalculates barrier-free route"
                        >
                          <Text style={{ color: '#991B1B', fontSize: 13, fontWeight: '800' }}>
                            {b.label}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    )}
                    {barrierRerouteBanner && (
                      <View
                        style={{
                          marginTop: 8,
                          backgroundColor: '#0F172A',
                          borderRadius: RADIUS.sm,
                          padding: 10,
                          borderLeftWidth: 4,
                          borderLeftColor: '#22C55E',
                        }}
                        accessibilityLiveRegion="polite"
                      >
                        <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }}>
                          {barrierRerouteBanner}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              )}

              {(journeyPlan?.alternatives?.length ?? 0) > 1 && (
                <View style={styles.altCard}>
                  <Text style={styles.altHeader}>Other ways to go</Text>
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

              {routineConfig.modeId === 'elderly_simplified' && (
                <View style={{ gap: SPACE.sm, marginBottom: SPACE.sm }}>
                  <Pressable
                    style={{
                      minHeight: 56,
                      backgroundColor: '#0F766E',
                      borderRadius: RADIUS.md,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 10,
                      paddingHorizontal: 16,
                    }}
                    onPress={requestVoiceDictation}
                    accessibilityRole="button"
                    accessibilityLabel="Tap to Speak Your Trip"
                  >
                    <Ionicons name="mic" size={22} color="#FFFFFF" />
                    <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 16 }}>
                      Tap to Speak Your Trip
                    </Text>
                  </Pressable>
                  <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
                  {[
                    { label: 'Home', icon: 'home' as const, dest: defaultCorridor.orig },
                    { label: 'Clinic', icon: 'medkit' as const, dest: defaultCorridor.dest },
                    { label: 'Market', icon: 'basket' as const, dest: cityPack.stops[2]?.name.split('(')[0].trim() || defaultCorridor.dest },
                  ].map((q) => (
                    <Pressable
                      key={q.label}
                      style={{
                        flex: 1,
                        minHeight: 58,
                        backgroundColor: '#0F172A',
                        borderRadius: RADIUS.md,
                        alignItems: 'center',
                        justifyContent: 'center',
                        paddingVertical: 10,
                        gap: 4,
                      }}
                      onPress={() => setDestinationQuery(q.dest)}
                      accessibilityRole="button"
                      accessibilityLabel={`Quick destination ${q.label}`}
                    >
                      <Ionicons name={q.icon} size={20} color="#FFFFFF" />
                      <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 13 }}>
                        {q.label}
                      </Text>
                    </Pressable>
                  ))}
                  </View>
                </View>
              )}

              {routineConfig.modeId === 'deaf_visual_haptic' && displayedBuses.length > 0 && (
                <View
                  style={{
                    backgroundColor: '#0F172A',
                    borderRadius: RADIUS.md,
                    padding: SPACE.md,
                    marginBottom: SPACE.sm,
                    borderWidth: 2,
                    borderColor: '#38BDF8',
                    gap: 10,
                  }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ color: '#38BDF8', fontSize: 13, fontWeight: '800', letterSpacing: 0.7 }}>
                      VISUAL FLEET RADAR · NON-FLASHING
                    </Text>
                    <View style={{ backgroundColor: '#22C55E', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 }}>
                      <Text style={{ color: '#000000', fontSize: 13, fontWeight: '900' }}>
                        {displayedBuses.filter((d) => d.headingTowardRider).length} APPROACHING
                      </Text>
                    </View>
                  </View>

                  {displayedBuses
                    .slice()
                    .sort((a, b) => (a.distanceMeters ?? 9999) - (b.distanceMeters ?? 9999))
                    .slice(0, 3)
                    .map((bus) => {
                      const dist = bus.distanceMeters ?? 1500;
                      const progressPct = Math.max(8, Math.min(100, Math.round((1 - Math.min(dist, 2000) / 2000) * 100)));
                      return (
                        <View key={bus.driverId} style={{ gap: 4 }}>
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                            <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800' }}>
                              Route {bus.routeCode} · {bus.headingTowardRider ? 'Approaching' : 'Nearby'}
                            </Text>
                            <Text style={{ color: '#FACC15', fontSize: 13, fontWeight: '800' }}>
                              {formatDistanceForUnit(dist, routineConfig.distanceUnit)} · {bus.etaMinutes ?? 1} min
                            </Text>
                          </View>
                          <View
                            style={{
                              height: 10,
                              backgroundColor: '#1E293B',
                              borderRadius: 999,
                              overflow: 'hidden',
                              borderWidth: 1,
                              borderColor: '#475569',
                            }}
                            accessibilityRole="progressbar"
                            accessibilityValue={{ min: 0, max: 100, now: progressPct }}
                          >
                            <View
                              style={{
                                width: `${progressPct}%`,
                                height: '100%',
                                backgroundColor: bus.headingTowardRider ? '#22C55E' : '#38BDF8',
                              }}
                            />
                          </View>
                        </View>
                      );
                    })}

                  <Pressable
                    onPress={() => setDriverCardOpen(true)}
                    style={{
                      backgroundColor: '#FACC15',
                      borderRadius: RADIUS.sm,
                      paddingVertical: 12,
                      alignItems: 'center',
                      minHeight: 48,
                      justifyContent: 'center',
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Show Driver Card"
                    accessibilityHint="Opens full-screen high-contrast driver communication card"
                  >
                    <Text style={{ color: '#000000', fontSize: 15, fontWeight: '900' }}>
                      SHOW DRIVER CARD (FULL SCREEN)
                    </Text>
                  </Pressable>
                </View>
              )}

              {displayedBuses.length > 0 && (
                <View style={styles.tripCard}>
                  <View style={styles.tripTop}>
                    <Text style={styles.altHeader}>BUSES ON SELECTED PATH ({displayedBuses.length})</Text>
                    <Pressable
                      onPress={() => {
                        const toward = displayedBuses.filter((d) => d.headingTowardRider);
                        const summary =
                          toward.length > 0
                            ? `${toward.length} bus${toward.length === 1 ? '' : 'es'} heading your way. Closest is Bus ${toward[0].routeCode}, ${Math.round(toward[0].distanceMeters ?? 0)} meters away, arriving in about ${toward[0].etaMinutes ?? 1} minutes.`
                            : `${displayedBuses.length} buses active nearby, none currently heading toward your stop.`;
                        void announceMultimodal({
                          message: summary,
                          profiles,
                          language: t.ttsLocale,
                          haptic: 'arrival',
                        });
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Speak live bus distances and direction"
                    >
                      <Text style={styles.linkText}>Speak</Text>
                    </Pressable>
                  </View>
                  {displayedBuses.map((bus) => {
                    const distText =
                      bus.distanceMeters !== undefined
                        ? `${formatDistanceForUnit(bus.distanceMeters, routineConfig.distanceUnit)} away`
                        : 'Distance unavailable';
                    return (
                      <View key={bus.driverId} style={styles.altRow}>
                        <View
                          style={[
                            styles.lineBadge,
                            {
                              backgroundColor: bus.headingTowardRider ? '#059669' : '#475569',
                            },
                          ]}
                        >
                          <Text style={styles.lineBadgeText}>{bus.routeCode}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.altText} numberOfLines={1}>
                            {bus.headingTowardRider ? 'Heading your way' : 'Heading away'}
                            {bus.headsign ? ` · ${bus.headsign}` : ''}
                          </Text>
                          <Text style={styles.lineMeta} numberOfLines={1}>
                            {distText} · {Math.round(bus.speedKmh)} km/h
                            {bus.accessibility?.wheelchairRamp ? ' · Wheelchair Ramp' : ''}
                            {bus.accessibility?.lowFloor ? ' · Low-Floor' : ''}
                            {bus.accessibility?.audioAnnouncements ? ' · Audio' : ''}
                            {bus.accessibility?.visualDisplay ? ' · Visual' : ''}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.altEta,
                            { color: bus.headingTowardRider ? '#059669' : COLORS.textMuted },
                          ]}
                        >
                          {bus.etaMinutes !== undefined ? `${bus.etaMinutes} min` : 'Live'}
                        </Text>
                      </View>
                    );
                  })}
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
                <Pressable accessibilityRole="button" style={styles.refreshBtn} onPress={() => void refreshData()}>
                  <Ionicons name="refresh" size={17} color={COLORS.primary} />
                </Pressable>
              </View>

              {beaconFeedback && (
                <Text style={styles.beaconNote}>{beaconFeedback}</Text>
              )}

              <Text style={{ fontSize: 15, color: '#31435c' }}>
                {visibleRoutes.length} lines. Tap a line to see what you can do with it.
              </Text>
              {visibleRoutes.slice(0, showAllLines ? 200 : 15).map((route) => {
                const isDemo = Boolean((cityPack.city as { demo?: boolean }).demo);
                const patterns = getRoutePatterns(route);
                const primaryStopId = patterns[0]?.stopIds[0] ?? route.stopIds[0];
                const eta =
                  etaByRouteId.get(route.id) ??
                  buildEtaEstimate({ route, stopId: primaryStopId, isDemo });
                const expanded = expandedRouteId === route.id;

                return (
                  <View key={route.id} style={styles.lineCard}>
                    <Pressable accessibilityRole="button"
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
                      <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={20} color={COLORS.textSecondary} />
                    </Pressable>

                    {expanded && (
                      <View style={styles.lineActions}>
                        <Pressable accessibilityRole="button"
                          style={styles.smallBtn}
                          onPress={() => {
                            setSelectedMapRouteId(route.id);
                            setSheetMode('plan');
                          }}
                        >
                          <Text style={styles.smallBtnText}>Show on map</Text>
                        </Pressable>
                        <Pressable accessibilityRole="button"
                          style={styles.smallBtn}
                          onPress={() => void handleReportBeacon(route.id, route.code)}
                        >
                          <Text style={styles.smallBtnText}>I'm waiting here</Text>
                        </Pressable>
                        <Pressable accessibilityRole="button"
                          style={styles.smallBtnPrimary}
                          onPress={() => {
                            const targetId =
                              patterns[0]?.stopIds[patterns[0].stopIds.length - 1] ??
                              route.stopIds[route.stopIds.length - 1];
                            if (targetId) setSelectedStopId(targetId);
                            onNavigateToOnboard();
                          }}
                        >
                          <Text style={styles.smallBtnPrimaryText}>Go</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                );
              })}
              {visibleRoutes.length > 15 && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setShowAllLines((v) => !v)}
                  style={{ minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Text style={styles.linkText}>{showAllLines ? 'Show fewer lines' : `Show all ${visibleRoutes.length} lines`}</Text>
                </Pressable>
              )}
              {visibleRoutes.length === 0 && (
                <Text style={{ fontSize: 16, color: '#31435c' }}>No lines match “{searchFilter}”. Try another name or number.</Text>
              )}
            </View>
          )}

          {sheetMode === 'nearby' && (
            <View style={{ gap: SPACE.sm }}>
              <View style={styles.tripTop}>
                <Text style={styles.altHeader}>Stops near you</Text>
                <Pressable accessibilityRole="button" onPress={() => void loadNearbyStops()} style={{ minHeight: 48, justifyContent: 'center' }}>
                  <Text style={styles.linkText}>Scan again</Text>
                </Pressable>
              </View>
              {nearbyState === 'nolocation' && (
                <Text style={{ fontSize: 15, color: '#31435c' }}>
                  Your location isn't available yet, so these stops are near the city centre. Turn on location for stops near you.
                </Text>
              )}
              {nearbyState === 'loading' && <Text style={{ fontSize: 16, color: '#31435c' }}>Looking for stops…</Text>}
              {nearbyState !== 'loading' && nearbyStops.length === 0 ? (
                <Text style={{ fontSize: 16, color: '#31435c' }}>No stops found nearby. Tap “Scan again”.</Text>
              ) : (
                nearbyStops.map((n) => (
                  <View key={n.stop.id} style={styles.lineCard}>
                    <View style={styles.lineTop}>
                      <View style={{ width: 56, height: 56, borderRadius: 16, backgroundColor: '#FFF3C4', alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={{ fontSize: 16, fontWeight: '800', color: '#0B1F3A' }}>
                          {n.distanceMeters >= 1000 ? `${(n.distanceMeters / 1000).toFixed(1)}km` : `${n.distanceMeters}m`}
                        </Text>
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.lineName} numberOfLines={2}>{n.stop.name}</Text>
                        <Text style={styles.lineMeta}>{n.servingRouteIds.length} line{n.servingRouteIds.length === 1 ? '' : 's'} stop here</Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Go to ${n.stop.name}`}
                        style={styles.smallBtnPrimary}
                        onPress={() => {
                          setSelectedStopId(n.stop.id);
                          onNavigateToOnboard();
                        }}
                      >
                        <Text style={styles.smallBtnPrimaryText}>Go</Text>
                      </Pressable>
                    </View>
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
              <Text style={styles.modalTitle}>Where to?</Text>
              <Pressable accessibilityRole="button"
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
              {originQuery.length > 0 && (
                <Pressable
                  onPress={() => setOriginQuery('')}
                  style={styles.clearInlineBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Clear pickup"
                >
                  <Ionicons name="close-circle" size={16} color={COLORS.textMuted} />
                </Pressable>
              )}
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
                autoFocus={activeSearchField === 'destination'}
              />
              {destinationQuery.length > 0 && (
                <Pressable
                  onPress={() => setDestinationQuery('')}
                  style={styles.clearInlineBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Clear destination"
                >
                  <Ionicons name="close-circle" size={16} color={COLORS.textMuted} />
                </Pressable>
              )}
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
                {activeQueryText.trim() ? 'MATCHES' : userCoords ? 'NEAR YOU' : 'STOPS'}
              </Text>
              <View style={styles.presetCol}>
                {localAutocompleteStops.map((stop) => {
                  const shortName = stop.name.split('(')[0].trim();
                  return (
                    <Pressable accessibilityRole="button"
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
                  <Pressable accessibilityRole="button"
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
            </ScrollView>

            <Pressable accessibilityRole="button"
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

      <ShowDriverCardModal
        visible={driverCardOpen}
        onClose={() => setDriverCardOpen(false)}
        destinationName={
          journeyPlan?.stops[journeyPlan.stops.length - 1]?.name ??
          destinationQuery ??
          cityPack.stops[0]?.name ??
          'Destination Stop'
        }
        routeCode={journeyPlan?.legs?.find((l) => l.route)?.route?.code}
        profiles={profiles}
      />

      <Modal visible={rehearseOpen} transparent animationType={routineConfig.reducedMotion ? 'none' : 'fade'} onRequestClose={() => setRehearseOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { gap: 14 }]}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F766E', letterSpacing: 0.6 }}>
              REHEARSE MY TRIP · AT-HOME DRY RUN
            </Text>
            {(() => {
              const steps = (journeyPlan?.guidanceSteps ?? []).slice(0, 4);
              const total = Math.max(1, steps.length);
              const text = steps[rehearseIdx] ?? 'Follow your planned accessible route.';
              return (
                <>
                  <Text style={{ fontSize: 14, fontWeight: '800', color: COLORS.textMuted }}>
                    STEP {rehearseIdx + 1} OF {total}
                  </Text>
                  <Text style={{ fontSize: 18, fontWeight: '800', color: COLORS.text, lineHeight: 26 }}>
                    {text}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Pressable
                      style={[styles.goBtn, { flex: 1, backgroundColor: '#475569' }]}
                      onPress={() => setRehearseIdx((i) => Math.max(0, i - 1))}
                      accessibilityRole="button"
                      accessibilityLabel="Previous rehearsal step"
                    >
                      <Text style={styles.goBtnText}>Previous</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.goBtn, { flex: 1 }]}
                      onPress={() => {
                        if (rehearseIdx + 1 >= total) {
                          setRehearseOpen(false);
                        } else {
                          setRehearseIdx((i) => i + 1);
                        }
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={rehearseIdx + 1 >= total ? 'Finish Rehearsal' : 'Next Step'}
                    >
                      <Text style={styles.goBtnText}>
                        {rehearseIdx + 1 >= total ? 'Finish Rehearsal' : 'Next Step'}
                      </Text>
                    </Pressable>
                  </View>
                </>
              );
            })()}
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
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.text,
    fontFamily: FONT.family,
  },
  floatingProfilePill: {
    position: 'absolute',
    top: 70,
    left: 14,
    zIndex: 400,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1.5,
    ...SHADOW.card,
  },
  floatingProfilePillText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
    fontFamily: FONT.family,
  },
  modeBanner: {
    marginHorizontal: SPACE.md,
    marginBottom: SPACE.xs,
    borderRadius: RADIUS.sm,
    borderWidth: 1.5,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  modeBannerText: {
    fontWeight: '700',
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
    fontSize: 13,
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
    width: 48,
    height: 48,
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
  prefStrip: { gap: SPACE.sm, paddingRight: SPACE.md },
  prefChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    borderRadius: RADIUS.pill,
    backgroundColor: '#EEF2F7',
    minHeight: 48,
    justifyContent: 'center',
  },
  prefChipActive: { backgroundColor: '#0B1F3A' },
  prefText: { fontSize: 15, fontWeight: '700', color: '#0B1F3A', fontFamily: FONT.family },
  prefTextActive: { fontSize: 15, fontWeight: '700', color: '#FFFFFF', fontFamily: FONT.family },
  tripCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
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
  tripEta: { fontSize: 28, fontWeight: '900', color: COLORS.text, fontFamily: FONT.family },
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
    width: 48,
    minHeight: 48,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  beaconNote: { ...FONT.caption, color: COLORS.success, fontFamily: FONT.family },
  lineCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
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
    fontSize: 13,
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
    backgroundColor: '#EEF2F7',
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderRadius: RADIUS.md,
    alignItems: 'center',
  },
  smallBtnText: { ...FONT.caption, fontWeight: '700', color: COLORS.text, fontFamily: FONT.family },
  smallBtnPrimary: {
    backgroundColor: '#0B1F3A',
    paddingHorizontal: 20,
    minHeight: 48,
    justifyContent: 'center',
    borderRadius: RADIUS.md,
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
    minWidth: WCAG_METRICS.touchTargetStandardDp,
    minHeight: WCAG_METRICS.touchTargetStandardDp,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.primaryLight,
  },
  clearInlineBtn: {
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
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
