import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { DriverBoardingRequest, LiveBusMarker } from '@inclusive-mobility/shared';

interface MapStop {
  id: string;
  name: string;
  lat: number | null;
  lon: number | null;
  accessibility: { opdVerified?: boolean };
}

interface Props {
  cityName: string;
  stops: MapStop[];
  buses: LiveBusMarker[];
  requests: DriverBoardingRequest[];
}

const NAVY = '#0B1F3A';
const YELLOW = '#FFC20E';
const GREEN = '#1FA971';

function busIcon(bus: LiveBusMarker): L.DivIcon {
  const stepFree = bus.accessibility?.wheelchairRamp || bus.accessibility?.lowFloor;
  const ring = stepFree ? GREEN : NAVY;
  return L.divIcon({
    className: 'fleet-bus-icon',
    iconSize: [44, 28],
    iconAnchor: [22, 14],
    html: `<div class="fleet-bus" style="border-color:${ring}"><span>${bus.routeCode}</span></div>`,
  });
}

export function FleetMap({ cityName, stops, buses, requests }: Props) {
  const host = useRef<HTMLDivElement | null>(null);
  const map = useRef<L.Map | null>(null);
  const stopLayer = useRef<L.LayerGroup | null>(null);
  const busLayer = useRef<L.LayerGroup | null>(null);
  const fitted = useRef<string>('');

  useEffect(() => {
    if (!host.current || map.current) return;
    const m = L.map(host.current, { zoomControl: true, attributionControl: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(m);
    m.setView([0, 0], 2);
    stopLayer.current = L.layerGroup().addTo(m);
    busLayer.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => {
      m.remove();
      fitted.current = '';
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !stopLayer.current) return;
    stopLayer.current.clearLayers();
    const asking = new Set(requests.map((r) => r.stopId));
    const pts: [number, number][] = [];
    for (const s of stops) {
      if (s.lat === null || s.lon === null) continue;
      pts.push([s.lat, s.lon]);
      const waiting = asking.has(s.id);
      L.circleMarker([s.lat, s.lon], {
        radius: waiting ? 9 : 5,
        color: waiting ? '#B42318' : NAVY,
        weight: waiting ? 3 : 2,
        fillColor: s.accessibility.opdVerified ? YELLOW : '#FFFFFF',
        fillOpacity: 1,
      })
        .bindTooltip(
          `${s.name}${s.accessibility.opdVerified ? ' · OPD verified' : ''}${waiting ? ' · boarding request' : ''}`,
        )
        .addTo(stopLayer.current);
    }
    const key = `${cityName}:${pts.length}`;
    if (pts.length > 0 && fitted.current !== key) {
      fitted.current = key;
      m.invalidateSize();
      m.fitBounds(L.latLngBounds(pts), { padding: [32, 32], maxZoom: 15 });
    }
  }, [stops, requests, cityName]);

  useEffect(() => {
    if (!busLayer.current) return;
    busLayer.current.clearLayers();
    for (const b of buses) {
      L.marker([b.lat, b.lon], { icon: busIcon(b), title: `${b.routeCode} ${b.vehiclePlate ?? b.driverId}` })
        .bindTooltip(
          `${b.routeCode}${b.headsign ? ' to ' + b.headsign : ''} · ${Math.round(b.speedKmh)} km/h`,
        )
        .addTo(busLayer.current);
    }
  }, [buses]);

  return (
    <div className="fleet-map-wrap">
      <div
        ref={host}
        className="fleet-map"
        role="region"
        aria-label={`Live map of buses and stops in ${cityName}`}
      />
      <ul className="fleet-legend">
        <li><i className="lg bus-ok" />Step-free bus</li>
        <li><i className="lg bus" />Other bus</li>
        <li><i className="lg stop-v" />Verified stop</li>
        <li><i className="lg stop" />Unverified stop</li>
        <li><i className="lg req" />Boarding request</li>
      </ul>
    </div>
  );
}
