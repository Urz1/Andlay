import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { HazardReport, JourneyLeg, TransitStop } from '@inclusive-mobility/shared';
import { COLORS, RADIUS, SHADOW } from '../theme/tokens';

interface JourneyMapCardProps {
  legs?: JourneyLeg[];
  stops: TransitStop[];
  hazards?: HazardReport[];
  edgeToEdge?: boolean;
  fullBleed?: boolean;
  height?: number;
  pinningMode?: 'origin' | 'destination' | null;
  onMapPinChange?: (coords: { lat: number; lon: number }) => void;
  onStopSelect?: (stop: TransitStop) => void;
}

const LEG_COLORS = ['#0D9488', '#0284C7', '#7C3AED'];

export function JourneyMapCard({
  legs = [],
  stops,
  hazards = [],
  edgeToEdge = false,
  fullBleed = false,
  height,
  pinningMode = null,
  onMapPinChange,
  onStopSelect,
}: JourneyMapCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [recenterTick, setRecenterTick] = useState(0);
  const [mapError, setMapError] = useState<string | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<import('leaflet').Map | null>(null);
  const pinningModeRef = useRef(pinningMode);
  const onMapPinChangeRef = useRef(onMapPinChange);
  const onStopSelectRef = useRef(onStopSelect);

  pinningModeRef.current = pinningMode;
  onMapPinChangeRef.current = onMapPinChange;
  onStopSelectRef.current = onStopSelect;

  const geoStops = useMemo(
    () =>
      stops.filter(
        (s): s is TransitStop & { lat: number; lon: number } =>
          s.lat !== null && s.lon !== null,
      ),
    [stops],
  );

  const hazardStopIds = useMemo(
    () =>
      new Set(
        hazards.filter((h) => h.status !== 'resolved' && h.stopId).map((h) => h.stopId!),
      ),
    [hazards],
  );

  const stopsKey = useMemo(
    () => geoStops.map((s) => `${s.id}:${s.lat}:${s.lon}`).join('|'),
    [geoStops],
  );
  const legsKey = useMemo(
    () =>
      legs
        .map((l) => `${l.type}:${l.fromStop.id}->${l.toStop.id}`)
        .join('|'),
    [legs],
  );
  const hazardsKey = useMemo(
    () => Array.from(hazardStopIds).sort().join('|'),
    [hazardStopIds],
  );

  const origin = geoStops[0];
  const destination = geoStops[geoStops.length - 1];
  const mapSummary = origin
    ? `Interactive OpenStreetMap route from ${origin.name} to ${destination?.name ?? origin.name}, ${geoStops.length} stops across ${Math.max(1, legs.length)} leg(s).`
    : 'Map preview unavailable (stops lack geographic coordinates).';

  useEffect(() => {
    if (Platform.OS !== 'web' || geoStops.length === 0 || !mapContainerRef.current) {
      return;
    }

    let cancelled = false;
    setMapError(null);

    try {
      // Load local bundled Leaflet CSS & library synchronously on Web
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('leaflet/dist/leaflet.css');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const leafletMod = require('leaflet') as typeof import('leaflet') & {
        default?: typeof import('leaflet');
      };
      const L = leafletMod.default ?? leafletMod;
      if (cancelled || !mapContainerRef.current) return;

      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }

      const map = L.map(mapContainerRef.current, {
        zoomControl: true,
        attributionControl: true,
      });
      leafletMapRef.current = map;

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map);

      const allBoundsPts: [number, number][] = geoStops.map((s) => [s.lat, s.lon]);

      if (legs.length > 0) {
        legs.forEach((leg, idx) => {
          if (leg.type === 'transfer_walk') {
            if (
              leg.fromStop.lat !== null &&
              leg.fromStop.lon !== null &&
              leg.toStop.lat !== null &&
              leg.toStop.lon !== null
            ) {
              const walkPts: [number, number][] = [
                [leg.fromStop.lat, leg.fromStop.lon],
                [leg.toStop.lat, leg.toStop.lon],
              ];
              L.polyline(walkPts, {
                color: '#D97706',
                weight: 4,
                dashArray: '8, 6',
                opacity: 0.95,
              })
                .bindPopup(
                  `<b>Walking Transfer</b><br/>${leg.fromStop.name} → ${leg.toStop.name}<br/>${leg.distanceMeters ?? '?'}m (~${leg.estimatedMinutes} min) · Accessibility: ${leg.accessibilityStatus}`,
                )
                .addTo(map);
              allBoundsPts.push(...walkPts);
            }
            return;
          }

          const rawPts: [number, number][] =
            leg.pattern?.polyline && leg.pattern.polyline.length >= 2
              ? leg.pattern.polyline
              : geoStops.map((s) => [s.lat, s.lon]);

          const color = LEG_COLORS[idx % LEG_COLORS.length];
          L.polyline(rawPts, {
            color,
            weight: 5,
            opacity: 0.9,
          })
            .bindPopup(
              `<b>${leg.route?.code ?? 'Route'} ${leg.route?.name ?? ''}</b><br/>${leg.fromStop.name} → ${leg.toStop.name} (~${leg.estimatedMinutes} min)`,
            )
            .addTo(map);
          allBoundsPts.push(...rawPts);
        });
      } else if (geoStops.length >= 2) {
        const pts: [number, number][] = geoStops.map((s) => [s.lat, s.lon]);
        L.polyline(pts, { color: COLORS.primary, weight: 5, opacity: 0.9 }).addTo(map);
      }

      const originId = origin?.id;
      const destId = destination?.id;

      geoStops.forEach((stop) => {
        const isOrigin = stop.id === originId;
        const isDest = stop.id === destId;
        const hasHazard = hazardStopIds.has(stop.id);
        const fill = hasHazard
          ? '#DC2626'
          : isOrigin
            ? '#16A34A'
            : isDest
              ? '#1E293B'
              : '#0F766E';

        const marker = L.circleMarker([stop.lat, stop.lon], {
          radius: isOrigin || isDest ? 8 : 5,
          color: '#FFFFFF',
          weight: 2,
          fillColor: fill,
          fillOpacity: 1,
        })
          .bindPopup(
            `<b>${stop.name}</b><br/>Role: ${
              isOrigin ? 'Origin' : isDest ? 'Destination' : 'Stop'
            }<br/>Wheelchair: ${stop.accessibility.wheelchairBoarding}${
              hasHazard ? '<br/><span style="color:#DC2626"><b>Active hazard reported</b></span>' : ''
            }`,
          )
          .addTo(map);

        marker.on('click', () => {
          onStopSelectRef.current?.(stop);
        });
      });

      map.on('moveend', () => {
        if (pinningModeRef.current) {
          const center = map.getCenter();
          onMapPinChangeRef.current?.({ lat: center.lat, lon: center.lng });
        }
      });

      if (allBoundsPts.length >= 2) {
        map.fitBounds(L.latLngBounds(allBoundsPts), { padding: [26, 26], maxZoom: 16 });
      } else if (allBoundsPts.length === 1) {
        map.setView(allBoundsPts[0], 15);
      }
      setTimeout(() => map.invalidateSize(), 100);

      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined' && mapContainerRef.current) {
        resizeObserver = new ResizeObserver(() => {
          map.invalidateSize();
        });
        resizeObserver.observe(mapContainerRef.current);
      }

      return () => {
        cancelled = true;
        resizeObserver?.disconnect();
        if (leafletMapRef.current) {
          leafletMapRef.current.remove();
          leafletMapRef.current = null;
        }
      };
    } catch (err) {
      setMapError(err instanceof Error ? err.message : 'Unable to initialize street map.');
    }

    return () => {
      cancelled = true;
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
    };
  }, [stopsKey, legsKey, hazardsKey, recenterTick]);

  useEffect(() => {
    if (Platform.OS === 'web' && leafletMapRef.current) {
      setTimeout(() => {
        leafletMapRef.current?.invalidateSize();
      }, 60);
    }
  }, [expanded]);

  if (geoStops.length === 0) {
    return (
      <View style={styles.emptyBox}>
        <Ionicons name="map-outline" size={20} color={COLORS.textMuted} />
        <Text style={styles.emptyText}>
          Street map unavailable (these stops lack geographic coordinates).
        </Text>
      </View>
    );
  }

  const openExternalMap = () => {
    if (!origin) return;
    const url = `https://www.openstreetmap.org/?mlat=${origin.lat}&mlon=${origin.lon}#map=15/${origin.lat}/${origin.lon}`;
    void Linking.openURL(url);
  };

  return (
    <View
      style={[
        styles.container,
        edgeToEdge && styles.containerEdge,
        fullBleed && styles.containerFullBleed,
      ]}
      accessible
      accessibilityLabel={mapSummary}
    >
      {!fullBleed && (
        <View style={styles.headerRow}>
          <View style={styles.titleWrap}>
            <Ionicons name="map" size={16} color={COLORS.primary} />
            <Text style={styles.title}>Live Street Map</Text>
          </View>
          <View style={styles.headerActions}>
            {Platform.OS === 'web' && (
              <>
                <Pressable
                  style={styles.iconBtn}
                  onPress={() => setRecenterTick((n) => n + 1)}
                  accessibilityRole="button"
                  accessibilityLabel="Re-center route on map"
                >
                  <Ionicons name="locate-outline" size={16} color={COLORS.primary} />
                </Pressable>
                <Pressable
                  style={styles.iconBtn}
                  onPress={() => setExpanded((e) => !e)}
                  accessibilityRole="button"
                  accessibilityLabel={expanded ? 'Collapse map' : 'Expand map'}
                >
                  <Ionicons
                    name={expanded ? 'contract-outline' : 'expand-outline'}
                    size={16}
                    color={COLORS.primary}
                  />
                </Pressable>
              </>
            )}
          </View>
        </View>
      )}

      {Platform.OS === 'web' ? (
        mapError ? (
          <View style={styles.emptyBox}>
            <Ionicons name="warning-outline" size={18} color={COLORS.warning} />
            <Text style={styles.emptyText}>Map load error: {mapError}</Text>
          </View>
        ) : (
          <View
            style={[
              styles.mapFrame,
              fullBleed
                ? styles.mapFrameFullBleed
                : { height: expanded ? 400 : (height ?? 250) },
            ]}
          >
            <div
              ref={mapContainerRef}
              style={{
                width: '100%',
                height: fullBleed ? '100%' : expanded ? 400 : (height ?? 250),
                minHeight: fullBleed ? 280 : (height ?? 250),
                borderRadius: edgeToEdge || fullBleed ? 0 : 10,
                position: 'relative',
                zIndex: 1,
                backgroundColor: '#E2E8F0',
              }}
            />
            {fullBleed && (
              <Pressable
                style={styles.floatingLocateBtn}
                onPress={() => setRecenterTick((n) => n + 1)}
                accessibilityRole="button"
                accessibilityLabel="Re-center route on map"
              >
                <Ionicons name="locate" size={18} color={COLORS.text} />
              </Pressable>
            )}
            {pinningMode && (
              <View style={styles.centerPinOverlay} pointerEvents="none">
                <View
                  style={[
                    styles.centerPinBadge,
                    {
                      backgroundColor:
                        pinningMode === 'origin' ? '#16A34A' : COLORS.text,
                    },
                  ]}
                >
                  <Ionicons name="pin" size={18} color={COLORS.white} />
                </View>
                <View style={styles.centerPinStem} />
                <View style={styles.centerPinShadow} />
              </View>
            )}
          </View>
        )
      ) : (
        <View style={styles.nativeFallback}>
          <Text style={styles.nativeCoords}>
            {origin?.name} ({origin?.lat.toFixed(4)}, {origin?.lon.toFixed(4)}) →{' '}
            {destination?.name} ({destination?.lat.toFixed(4)}, {destination?.lon.toFixed(4)})
          </Text>
          <Pressable
            style={styles.openMapsBtn}
            onPress={openExternalMap}
            accessibilityRole="button"
            accessibilityLabel="Open route in OpenStreetMap"
          >
            <Ionicons name="open-outline" size={15} color={COLORS.white} />
            <Text style={styles.openMapsText}>Open in OpenStreetMap</Text>
          </Pressable>
        </View>
      )}

      {!fullBleed && (
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: '#16A34A' }]} />
            <Text style={styles.legendText}>Start</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: '#0F766E' }]} />
            <Text style={styles.legendText}>Transit</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: '#D97706' }]} />
            <Text style={styles.legendText}>Walk Transfer</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: '#1E293B' }]} />
            <Text style={styles.legendText}>End</Text>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 10,
    gap: 8,
    ...SHADOW.card,
  },
  containerEdge: {
    borderRadius: 0,
    borderLeftWidth: 0,
    borderRightWidth: 0,
    borderTopWidth: 0,
    paddingHorizontal: 0,
    paddingTop: 0,
  },
  containerFullBleed: {
    flex: 1,
    width: '100%',
    height: '100%',
    padding: 0,
    borderWidth: 0,
    borderRadius: 0,
    gap: 0,
  },
  mapFrameFullBleed: {
    flex: 1,
    height: '100%',
    borderRadius: 0,
    borderWidth: 0,
    position: 'relative',
  },
  floatingLocateBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    zIndex: 400,
    width: 40,
    height: 40,
    borderRadius: 999,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW.card,
  },
  centerPinOverlay: {
    position: 'absolute',
    top: '36%',
    left: '50%',
    marginLeft: -18,
    marginTop: -40,
    zIndex: 450,
    alignItems: 'center',
  },
  centerPinBadge: {
    width: 36,
    height: 36,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: COLORS.white,
    ...SHADOW.card,
  },
  centerPinStem: {
    width: 3,
    height: 10,
    backgroundColor: COLORS.text,
  },
  centerPinShadow: {
    width: 10,
    height: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(15, 23, 42, 0.3)',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  titleWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  headerActions: { flexDirection: 'row', gap: 6 },
  iconBtn: {
    padding: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.primaryLight,
  },
  mapFrame: {
    width: '100%',
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  nativeFallback: {
    backgroundColor: COLORS.surfaceMuted,
    padding: 12,
    borderRadius: RADIUS.sm,
    gap: 8,
  },
  nativeCoords: { fontSize: 12, color: COLORS.textSecondary },
  openMapsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.primary,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
  },
  openMapsText: { color: COLORS.white, fontSize: 13, fontWeight: '700' },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    paddingTop: 2,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 9, height: 9, borderRadius: 999 },
  legendText: { fontSize: 11, color: COLORS.textSecondary, fontWeight: '600' },
  emptyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.sm,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  emptyText: { fontSize: 12, color: COLORS.textMuted, flex: 1 },
});
