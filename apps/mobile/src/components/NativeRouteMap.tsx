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

const GOOGLE_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_KEY ?? '';

/** Google Maps (with live traffic) when EXPO_PUBLIC_GOOGLE_MAPS_KEY is set, else OpenStreetMap via Leaflet. WebView on Android and iOS. */
export function NativeRouteMap({ stops, buses, height, bottomPad = 0, recenterTick = 0 }: { stops: Pt[]; buses: Bus[]; height?: number; bottomPad?: number; recenterTick?: number }) {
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
  useEffect(() => {
    if (recenterTick > 0) web.current?.injectJavaScript('window.centerMe&&window.centerMe();true;');
  }, [recenterTick]);
  // Keep the map page alive: it is rebuilt only when the route itself changes. Buses are
  // pushed into the running page whenever their positions change.
  const busPayload = JSON.stringify(buses.map((b) => [b.lat, b.lon, b.routeCode])).replace(/</g, '\\u003c');
  const busesRef = useRef(busPayload);
  busesRef.current = busPayload;
  const stopsKey = JSON.stringify(stops.map((s) => [s.lat, s.lon, s.name]));
  useEffect(() => {
    web.current?.injectJavaScript(`window.setBuses&&window.setBuses(${busPayload});true;`);
  }, [busPayload]);
  const html = useMemo(() => {
    const initialBuses = JSON.parse(busesRef.current) as Array<[number, number, string]>;
    if (GOOGLE_KEY) {
      const g = JSON.stringify({
        stops: stops.map((s) => [s.lat, s.lon, s.name]),
        buses: initialBuses,
      }).replace(/</g, '\\u003c');
      return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body,#m{margin:0;height:100%}</style></head><body><div id="m"></div>
<script>
var d=${g};
function init(){
var m=new google.maps.Map(document.getElementById('m'),{zoomControl:true,cameraControl:false,keyboardShortcuts:false,fullscreenControl:false,streetViewControl:false,mapTypeControl:false,gestureHandling:'greedy',center:{lat:0,lng:0},zoom:2});
new google.maps.TrafficLayer().setMap(m);
var pts=d.stops.map(function(s){return {lat:s[0],lng:s[1]}});
if(pts.length>1)new google.maps.Polyline({path:pts,strokeColor:'#0F766E',strokeWeight:6,map:m});
d.stops.forEach(function(s,i){var end=i===0||i===d.stops.length-1;new google.maps.Marker({position:{lat:s[0],lng:s[1]},map:m,title:s[2],icon:{path:google.maps.SymbolPath.CIRCLE,scale:end?9:5,fillColor:i===0?'#16A34A':end?'#0B1F3A':'#FFC20E',fillOpacity:1,strokeColor:'#0B1F3A',strokeWeight:2}})});
var busMarkers=[];
window.setBuses=function(list){busMarkers.forEach(function(x){x.setMap(null)});busMarkers=list.map(function(b){return new google.maps.Marker({position:{lat:b[0],lng:b[1]},map:m,zIndex:999,label:{text:b[2],color:'#fff',fontWeight:'700',fontSize:'12px'},icon:{path:google.maps.SymbolPath.CIRCLE,scale:15,fillColor:'#0B1F3A',fillOpacity:1,strokeColor:'#1FA971',strokeWeight:3}})})};
window.setBuses(d.buses);
var all=pts.concat(d.buses.map(function(b){return {lat:b[0],lng:b[1]}}));
function fit(){if(all.length){var bd=new google.maps.LatLngBounds();all.forEach(function(p){bd.extend(p)});if(window.me&&window.firstFit)bd.extend(window.me.getPosition());m.fitBounds(bd,{top:24,left:24,right:24,bottom:24+${Math.round(bottomPad)}})}}
fit();setTimeout(fit,600);
window.centerMe=function(){if(window.me){m.panTo(window.me.getPosition());m.setZoom(Math.max(m.getZoom(),16))}};
window.setMe=function(la,lo,ac){var p={lat:la,lng:lo};if(window.me){window.me.setPosition(p);window.acc.setCenter(p);window.acc.setRadius(ac||20)}else{window.acc=new google.maps.Circle({map:m,center:p,radius:ac||20,strokeColor:'#1D6FE0',strokeWeight:1,fillColor:'#1D6FE0',fillOpacity:0.15});window.me=new google.maps.Marker({position:p,map:m,title:'You are here',zIndex:1000,icon:{path:google.maps.SymbolPath.CIRCLE,scale:8,fillColor:'#1D6FE0',fillOpacity:1,strokeColor:'#fff',strokeWeight:3}});if(!all.length)m.setCenter(p),m.setZoom(15);else{window.firstFit=1;fit()}}};
}
</script>
<script async src="https://maps.googleapis.com/maps/api/js?key=${GOOGLE_KEY}&callback=init"></script>
</body></html>`;
    }
    const data = JSON.stringify({
      stops: stops.map((s) => [s.lat, s.lon, s.name]),
      buses: initialBuses,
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
var busLayer=L.layerGroup().addTo(m);
window.setBuses=function(list){busLayer.clearLayers();list.forEach(function(b){L.marker([b[0],b[1]],{icon:L.divIcon({className:'',html:'<div class="b">'+b[2]+'</div>',iconSize:[68,24],iconAnchor:[34,12]})}).addTo(busLayer)})};
window.setBuses(d.buses);
var all=pts.concat(d.buses.map(function(b){return [b[0],b[1]]}));
window.centerMe=function(){if(window.me){m.setView(window.me.getLatLng(),Math.max(m.getZoom(),16))}};
window.setMe=function(la,lo,ac){if(window.me){window.me.setLatLng([la,lo]);window.acc.setLatLng([la,lo]).setRadius(ac||20)}else{window.acc=L.circle([la,lo],{radius:ac||20,color:'#1D6FE0',weight:1,fillColor:'#1D6FE0',fillOpacity:0.15}).addTo(m);window.me=L.circleMarker([la,lo],{radius:8,color:'#fff',weight:3,fillColor:'#1D6FE0',fillOpacity:1}).bindTooltip('You are here').addTo(m)}};
function fit(){m.invalidateSize();if(all.length)m.fitBounds(all,{paddingTopLeft:[24,24],paddingBottomRight:[24,24+${Math.round(bottomPad)}],maxZoom:16});else m.setView([0,0],2)}
fit();window.addEventListener('resize',fit);setTimeout(fit,300);setTimeout(fit,1200);
</script></body></html>`;
  // Buses move every few seconds; they are pushed into the live page instead of rebuilding it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopsKey, bottomPad]);

  return (
    <View style={[styles.wrap, height === undefined ? styles.fill : { height }]}>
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
  fill: { flex: 1, borderRadius: 0 },
});
