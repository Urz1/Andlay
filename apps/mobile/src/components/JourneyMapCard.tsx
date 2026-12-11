import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type {
  AccessibilityProfile,
  HazardReport,
  JourneyLeg,
  LiveBusMarker,
  TransitStop,
} from '@inclusive-mobility/shared';
import { COLORS, RADIUS, SHADOW } from '../theme/tokens';
import { NativeRouteMap } from './NativeRouteMap';

interface JourneyMapCardProps {
  legs?: JourneyLeg[];
  stops: TransitStop[];
  hazards?: HazardReport[];
  liveBuses?: LiveBusMarker[];
  activeProfiles?: AccessibilityProfile[];
  manualPathPoints?: [number, number][];
  onMapClick?: (coords: { lat: number; lon: number }) => void;
  showTraffic?: boolean;
  edgeToEdge?: boolean;
  fullBleed?: boolean;
  height?: number;
  bottomInset?: number;
  pinningMode?: 'origin' | 'destination' | null;
  onMapPinChange?: (coords: { lat: number; lon: number }) => void;
  onStopSelect?: (stop: TransitStop) => void;
}

const LEG_COLORS = ['#0D9488', '#0284C7', '#7C3AED'];

export function JourneyMapCard({
  legs = [],
  stops,
  hazards = [],
  liveBuses = [],
  activeProfiles = [],
  manualPathPoints = [],
  onMapClick,
  showTraffic = false,
  edgeToEdge = false,
  fullBleed = false,
  height,
  bottomInset,
  pinningMode = null,
  onMapPinChange,
  onStopSelect,
}: JourneyMapCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [worldView, setWorldView] = useState(false);
  const [recenterTick, setRecenterTick] = useState(0);
  const [mapError, setMapError] = useState<string | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<import('leaflet').Map | null>(null);
  const leafletModuleRef = useRef<typeof import('leaflet') | null>(null);
  const liveBusLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const manualPathLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const pinningModeRef = useRef(pinningMode);
  const onMapPinChangeRef = useRef(onMapPinChange);
  const onStopSelectRef = useRef(onStopSelect);
  const onMapClickRef = useRef(onMapClick);

  pinningModeRef.current = pinningMode;
  onMapPinChangeRef.current = onMapPinChange;
  onStopSelectRef.current = onStopSelect;
  onMapClickRef.current = onMapClick;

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
    ? `Interactive Yandex Maps route from ${origin.name} to ${destination?.name ?? origin.name}, ${geoStops.length} stops across ${Math.max(1, legs.length)} leg(s).`
    : 'Map preview unavailable (stops lack geographic coordinates).';

  useEffect(() => {
    if (Platform.OS !== 'web' || !mapContainerRef.current) {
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
        crs: L.CRS.EPSG3395,
        zoomControl: true,
        attributionControl: true,
      });
      leafletMapRef.current = map;
      leafletModuleRef.current = L;
      liveBusLayerRef.current = L.layerGroup().addTo(map);

      L.tileLayer('https://core-renderer-tiles.maps.yandex.net/tiles?l=map&x={x}&y={y}&z={z}&scale=1&lang=en_US', {
        attribution: '&copy; Yandex Maps',
        maxZoom: 19,
      }).addTo(map);

      if (showTraffic) {
        L.tileLayer(
          'https://core-jams-rdr-cache.maps.yandex.net/1.1/tiles?l=trf&x={x}&y={y}&z={z}&scale=1',
          {
            maxZoom: 19,
            opacity: 0.85,
            attribution: 'Yandex Traffic',
          },
        ).addTo(map);
      }

      manualPathLayerRef.current = L.layerGroup().addTo(map);

      const stopBoundsPts: [number, number][] = geoStops.map((s) => [s.lat, s.lon]);
      const legFocusPts: [number, number][] = [];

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
              legFocusPts.push(...walkPts);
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
          legFocusPts.push(...rawPts);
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

      map.on('click', (e: import('leaflet').LeafletMouseEvent) => {
        onMapClickRef.current?.({ lat: e.latlng.lat, lon: e.latlng.lng });
      });

      const focusPts = legFocusPts.length >= 2 ? legFocusPts : stopBoundsPts;
      const fitToVisibleArea = () => {
        if (worldView || focusPts.length === 0) {
          map.setView([20, 0], 2);
          return;
        }
        const mapHeight = map.getSize().y || 500;
        const requestedBottom = bottomInset ?? (fullBleed ? 290 : 26);
        const padTop = fullBleed ? 56 : 26;
        const padBottom = Math.max(26, Math.min(requestedBottom, Math.round(mapHeight * 0.56)));
        if (focusPts.length >= 2) {
          map.fitBounds(L.latLngBounds(focusPts), {
            paddingTopLeft: [26, padTop],
            paddingBottomRight: [26, padBottom],
            maxZoom: 16,
          });
        } else if (focusPts.length === 1) {
          map.setView(focusPts[0], 15);
        }
      };

      setTimeout(() => {
        map.invalidateSize();
        fitToVisibleArea();
      }, 100);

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
        liveBusLayerRef.current = null;
        manualPathLayerRef.current = null;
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
      liveBusLayerRef.current = null;
      manualPathLayerRef.current = null;
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
    };
  }, [stopsKey, legsKey, hazardsKey, recenterTick, worldView, showTraffic]);

  // Update driver's manually plotted road waypoints without recreating the map.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const L = leafletModuleRef.current;
    const layer = manualPathLayerRef.current;
    if (!L || !layer) return;

    layer.clearLayers();
    if (manualPathPoints.length >= 2) {
      L.polyline(manualPathPoints, {
        color: '#4F46E5',
        weight: 5,
        dashArray: '10, 6',
        opacity: 0.95,
      }).addTo(layer);
    }
    manualPathPoints.forEach((pt, idx) => {
      const icon = L.divIcon({
        className: 'manual-waypoint-icon',
        html: `<div style="width:22px;height:22px;border-radius:11px;background:#4F46E5;color:#fff;border:2px solid #fff;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.3);transform:translate(-50%,-50%);">${idx + 1}</div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      L.marker(pt, { icon }).addTo(layer);
    });
  }, [manualPathPoints, stopsKey, recenterTick, worldView, showTraffic]);

  // Update live moving bus markers without recreating the map or resetting zoom/pan.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const L = leafletModuleRef.current;
    const layer = liveBusLayerRef.current;
    if (!L || !layer) return;

    layer.clearLayers();
    liveBuses.forEach((bus) => {
      const toward = bus.headingTowardRider;
      const bg = toward ? '#047857' : '#64748B';
      const opacity = toward ? '1' : '0.78';
      const ring = toward
        ? '0 0 0 5px rgba(4,120,87,0.28), 0 4px 10px rgba(0,0,0,0.25)'
        : '0 2px 6px rgba(15,23,42,0.25)';
      const size = toward ? 32 : 26;
      const distLabel =
        bus.distanceMeters !== undefined
          ? bus.distanceMeters >= 1000
            ? `${(bus.distanceMeters / 1000).toFixed(1)}km`
            : `${Math.round(bus.distanceMeters)}m`
          : '';
      const etaLabel = bus.etaMinutes !== undefined ? `${bus.etaMinutes}m` : '';
      const subText = toward
        ? `<div style="font-size:10px;font-weight:800;color:#064E3B;background:#D1FAE5;border:1.5px solid #047857;border-radius:8px;padding:1px 6px;margin-top:2px;white-space:nowrap;">Heading your way${distLabel ? ` · ${distLabel}` : ''}${etaLabel ? ` (${etaLabel})` : ''}</div>`
        : '';

      const hasRamp = Boolean(bus.accessibility?.wheelchairRamp);
      const hasLowFloor = Boolean(bus.accessibility?.lowFloor);
      const stepFreeActive = activeProfiles.includes('step_free');
      const noRampExplicit =
        bus.accessibility !== undefined &&
        !bus.accessibility.wheelchairRamp &&
        !bus.accessibility.lowFloor;
      const accTags: string[] = [];
      if (hasRamp) accTags.push('♿ Ramp');
      else if (hasLowFloor) accTags.push('Low-Floor');
      else if (stepFreeActive && noRampExplicit) accTags.push('No Ramp');
      else if (stepFreeActive) accTags.push('♿ Unverified');
      if (bus.accessibility?.audioAnnouncements && activeProfiles.includes('voice_first')) {
        accTags.push('🔊 Audio');
      }
      if (bus.accessibility?.visualDisplay && activeProfiles.includes('visual_haptic')) {
        accTags.push('📺 Screen');
      }

      const accFlagHtml =
        accTags.length > 0
          ? `<div style="font-size:10px;font-weight:900;color:#fff;background:${hasRamp ? '#0369A1' : noRampExplicit ? '#B45309' : '#475569'};border:1.5px solid #fff;border-radius:8px;padding:1px 6px;margin-top:2px;white-space:nowrap;">${accTags.join(' · ')}</div>`
          : '';

      const busSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="4" y="3" width="16" height="15" rx="3" stroke="#fff" stroke-width="2.2" fill="rgba(255,255,255,0.18)"/><line x1="4" y1="11" x2="20" y2="11" stroke="#fff" stroke-width="2"/><circle cx="8" cy="14.5" r="1.3" fill="#fff"/><circle cx="16" cy="14.5" r="1.3" fill="#fff"/><path d="M7 18v2M17 18v2" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>`;

      const html = `
        <div style="width:max-content;display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);opacity:${opacity};pointer-events:auto;">
          <div style="position:relative;width:${size}px;height:${size}px;border-radius:${size / 2}px;background:${bg};color:#fff;display:flex;align-items:center;justify-content:center;border:2.5px solid #fff;box-shadow:${ring};">
            ${busSvg}
            <span style="position:absolute;top:-7px;right:-6px;width:16px;height:16px;border-radius:8px;background:#0F172A;border:1.5px solid #fff;color:#FACC15;font-size:9px;display:flex;align-items:center;justify-content:center;transform:rotate(${Math.round(bus.headingDeg)}deg);line-height:1;">▲</span>
          </div>
          <div style="font-size:11px;font-weight:900;color:#fff;background:${bg};border-radius:6px;padding:1px 6px;margin-top:-3px;border:1.5px solid #fff;white-space:nowrap;">${bus.routeCode}</div>
          ${accFlagHtml}
          ${subText}
        </div>
      `;

      const icon = L.divIcon({
        className: 'live-bus-div-icon',
        html,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const accBadges: string[] = [];
      if (bus.accessibility?.wheelchairRamp) accBadges.push('Wheelchair Ramp');
      if (bus.accessibility?.lowFloor) accBadges.push('Low-Floor');
      if (bus.accessibility?.audioAnnouncements) accBadges.push('Audio');
      if (bus.accessibility?.visualDisplay) accBadges.push('Visual');

      const popupLines = [
        `<b>Bus ${bus.routeCode}</b>${bus.headsign ? ` · ${bus.headsign}` : ''}`,
        toward
          ? `<span style="color:#059669;font-weight:700;">Heading your way</span>`
          : `<span style="color:#64748B;">Heading away / cross-route</span>`,
        accBadges.length > 0
          ? `<span style="color:#0369A1;font-weight:700;">${accBadges.join(' · ')}</span>`
          : '',
        bus.distanceMeters !== undefined
          ? `Distance: <b>${Math.round(bus.distanceMeters)} m</b>${bus.etaMinutes !== undefined ? ` (~${bus.etaMinutes} min)` : ''}`
          : '',
        `Speed: ${Math.round(bus.speedKmh)} km/h · Heading: ${Math.round(bus.headingDeg)}°`,
      ]
        .filter(Boolean)
        .join('<br/>');

      L.marker([bus.lat, bus.lon], { icon, zIndexOffset: toward ? 900 : 400 })
        .bindPopup(popupLines)
        .addTo(layer);
    });
  }, [liveBuses, activeProfiles, stopsKey, legsKey, hazardsKey, recenterTick]);

  useEffect(() => {
    if (Platform.OS === 'web' && leafletMapRef.current) {
      setTimeout(() => {
        leafletMapRef.current?.invalidateSize();
      }, 60);
    }
  }, [expanded, worldView]);

  if (Platform.OS !== 'web' && geoStops.length === 0) {
    return (
      <View style={styles.emptyBox}>
        <Ionicons name="globe-outline" size={20} color={COLORS.textMuted} />
        <Text style={styles.emptyText}>
          Global Yandex map ready — detect GPS location to load nearby stops.
        </Text>
      </View>
    );
  }

  const openExternalMap = () => {
    if (!origin) return;
    const url = `https://yandex.com/maps/?pt=${origin.lon},${origin.lat}&z=15&l=map`;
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
                  onPress={() => setWorldView((w) => !w)}
                  accessibilityRole="button"
                  accessibilityLabel={worldView ? 'Zoom to local corridor' : 'Show worldwide overall map'}
                >
                  <Ionicons name="globe-outline" size={16} color={COLORS.primary} />
                </Pressable>
                <Pressable
                  style={styles.iconBtn}
                  onPress={() => {
                    setWorldView(false);
                    setRecenterTick((n) => n + 1);
                  }}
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
              <>
                <Pressable
                  style={[styles.floatingLocateBtn, { top: 60 }]}
                  onPress={() => setWorldView((w) => !w)}
                  accessibilityRole="button"
                  accessibilityLabel={worldView ? 'Zoom to local corridor' : 'Show worldwide overall map'}
                >
                  <Ionicons name="globe-outline" size={18} color={worldView ? COLORS.primary : COLORS.text} />
                </Pressable>
                <Pressable
                  style={styles.floatingLocateBtn}
                  onPress={() => {
                    setWorldView(false);
                    setRecenterTick((n) => n + 1);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Re-center route on map"
                >
                  <Ionicons name="locate" size={18} color={COLORS.text} />
                </Pressable>
              </>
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
          <NativeRouteMap
            stops={geoStops}
            buses={liveBuses.filter((b) => typeof b.lat === 'number')}
            height={height ?? 260}
          />
          <Text style={styles.nativeCoords}>
            {origin?.name} ({origin?.lat.toFixed(4)}, {origin?.lon.toFixed(4)}) →{' '}
            {destination?.name} ({destination?.lat.toFixed(4)}, {destination?.lon.toFixed(4)})
          </Text>
          <Pressable
            style={styles.openMapsBtn}
            onPress={openExternalMap}
            accessibilityRole="button"
            accessibilityLabel="Open route in Yandex Maps"
          >
            <Ionicons name="open-outline" size={15} color={COLORS.white} />
            <Text style={styles.openMapsText}>Open in Yandex Maps</Text>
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
    width: 48,
    height: 48,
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
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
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
  nativeCoords: { fontSize: 13, color: COLORS.textSecondary },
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
  legendText: { fontSize: 13, color: COLORS.textSecondary, fontWeight: '600' },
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
  emptyText: { fontSize: 13, color: COLORS.textMuted, flex: 1 },
});
