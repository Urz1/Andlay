import React, { useEffect, useMemo, useRef } from 'react';
import { useAccessibility } from '../context/AccessibilityContext';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

interface Pt {
  name: string;
  lat: number;
  lon: number;
}
interface Bus {
  lat: number;
  lon: number;
  routeCode: string;
}

/** Real OpenStreetMap tiles via Leaflet inside a WebView. Used on Android and iOS. */
export function NativeRouteMap({ stops, buses, height }: { stops: Pt[]; buses: Bus[]; height: number }) {
  const { userCoords, userAccuracyM } = useAccessibility();
  const web = useRef<WebView>(null);
  const pushMe = () => {
    if (userCoords) {
      web.current?.injectJavaScript(
        `window.setMe&&window.setMe(${userCoords.lat},${userCoords.lon},${Math.round(userAccuracyM ?? 20)});true;`,
      );
    }
  };
  useEffect(pushMe, [userCoords, userAccuracyM]);
  const html = useMemo(() => {
    const data = JSON.stringify({
      stops: stops.map((s) => [s.lat, s.lon, s.name]),
      buses: buses.map((b) => [b.lat, b.lon, b.routeCode]),
    }).replace(/</g, '\\u003c');
    return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>html,body,#m{margin:0;height:100%}.b{background:#0B1F3A;color:#fff;border:3px solid #1FA971;border-radius:14px;font:700 12px/20px sans-serif;text-align:center;white-space:nowrap;padding:0 6px}</style>
</head><body><div id="m"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
var d=${data};var m=L.map('m',{zoomControl:false});L.control.zoom({position:'topright'}).addTo(m);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(m);
var pts=d.stops.map(function(s){return [s[0],s[1]]});
if(pts.length>1)L.polyline(pts,{color:'#0F766E',weight:5}).addTo(m);
d.stops.forEach(function(s,i){L.circleMarker([s[0],s[1]],{radius:i===0||i===d.stops.length-1?9:5,color:'#0B1F3A',weight:2,fillColor:i===0?'#16A34A':i===d.stops.length-1?'#0B1F3A':'#FFC20E',fillOpacity:1}).bindTooltip(s[2]).addTo(m)});
d.buses.forEach(function(b){L.marker([b[0],b[1]],{icon:L.divIcon({className:'',html:'<div class="b">'+b[2]+'</div>',iconSize:[68,24],iconAnchor:[34,12]})}).addTo(m)});
var all=pts.concat(d.buses.map(function(b){return [b[0],b[1]]}));
window.setMe=function(la,lo,ac){if(window.me){window.me.setLatLng([la,lo]);window.acc.setLatLng([la,lo]).setRadius(ac||20)}else{window.acc=L.circle([la,lo],{radius:ac||20,color:'#1D6FE0',weight:1,fillColor:'#1D6FE0',fillOpacity:0.15}).addTo(m);window.me=L.circleMarker([la,lo],{radius:8,color:'#fff',weight:3,fillColor:'#1D6FE0',fillOpacity:1}).bindTooltip('You are here').addTo(m)}};
function fit(){m.invalidateSize();if(all.length)m.fitBounds(all,{padding:[24,24],maxZoom:16});else m.setView([0,0],2)}
fit();window.addEventListener('resize',fit);setTimeout(fit,300);setTimeout(fit,1200);
</script></body></html>`;
  }, [stops, buses]);

  return (
    <View style={[styles.wrap, { height }]}>
      <WebView
        ref={web}
        onLoadEnd={pushMe}
        originWhitelist={['*']}
        source={{ html, baseUrl: 'https://localhost/' }}
        javaScriptEnabled
        style={styles.web}
        accessibilityLabel="Map of the route and live buses"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: 12, overflow: 'hidden', backgroundColor: '#E2E8F0' },
  web: { flex: 1 },
});
