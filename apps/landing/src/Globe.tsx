import { useEffect, useRef } from 'react';
import { geoCentroid, geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import type { FeatureCollection, Geometry } from 'geojson';
import topology from 'world-atlas/countries-110m.json';

type Props = {
  /** ISO 3166-1 numeric code of the selected country, e.g. "231". */
  focus: string;
  /** Codes of every country with sample data. */
  marked: string[];
  label: string;
  paused: boolean;
  size?: number;
};

const world = feature(topology as never, (topology as never as { objects: { countries: never } }).objects.countries) as unknown as FeatureCollection<Geometry>;
const byId = new Map(world.features.map((f) => [Number(f.id), f]));
const graticule = geoGraticule10();

export function Globe({ focus, marked, label, paused, size = 440 }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const state = useRef({ lon: 0, lat: 20 });
  const live = useRef({ focus, marked, paused });
  live.current = { focus, marked, paused };

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const projection = geoOrthographic().scale(size / 2 - 6).translate([size / 2, size / 2]).clipAngle(90);
    const path = geoPath(projection, ctx);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0;
    let visible = true;

    const draw = (time: number) => {
      const { focus: fid, marked: ids, paused: isPaused } = live.current;
      const target = byId.get(Number(fid));
      const [tLon, tLat] = target ? geoCentroid(target) : [0, 20];
      const sway = reduce.matches || isPaused ? 0 : Math.sin(time / 2600) * 22;
      let goalLon = tLon + sway;
      let dLon = ((goalLon - state.current.lon + 540) % 360) - 180;
      const dLat = tLat - state.current.lat;
      const k = reduce.matches ? 1 : 0.06;
      state.current.lon += dLon * k;
      state.current.lat += dLat * k;
      projection.rotate([-state.current.lon, -state.current.lat]);

      ctx.clearRect(0, 0, size, size);
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.fillStyle = '#12335E'; ctx.fill();
      ctx.beginPath(); path(graticule); ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1; ctx.stroke();
      for (const f of world.features) {
        const id = Number(f.id);
        const isFocus = id === Number(fid);
        ctx.beginPath(); path(f);
        ctx.fillStyle = isFocus ? '#FFC20E' : ids.includes(String(id)) ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.22)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(11,31,58,0.7)'; ctx.lineWidth = 0.6; ctx.stroke();
      }
      if (target) {
        const p = projection(geoCentroid(target));
        if (p) {
          const pulse = reduce.matches ? 0 : (time % 1800) / 1800;
          ctx.beginPath(); ctx.arc(p[0], p[1], 6, 0, Math.PI * 2); ctx.fillStyle = '#0B1F3A'; ctx.fill();
          ctx.beginPath(); ctx.arc(p[0], p[1], 6 + pulse * 22, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(11,31,58,${1 - pulse})`; ctx.lineWidth = 3; ctx.stroke();
        }
      }
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2; ctx.stroke();
    };

    const tick = (t: number) => {
      if (visible) draw(t);
      raf = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    io.observe(canvas);
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); io.disconnect(); };
  }, [size]);

  return <canvas ref={ref} className="globe-canvas" style={{ width: size, height: size }} role="img" aria-label={label} />;
}
