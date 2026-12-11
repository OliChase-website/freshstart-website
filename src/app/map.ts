// Leaflet + OpenStreetMap helpers for the customer app (divIcons only, so no image assets).
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export const FAIRVIEW: [number, number] = [14.7106, 121.0614];
export { L };

export function makeMap(el: HTMLElement, opts: L.MapOptions = {}) {
  const map = L.map(el, { zoomControl: false, attributionControl: true, ...opts }).setView(FAIRVIEW, 14);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  map.attributionControl.setPrefix(false);
  return map;
}

export const homeIcon = () => L.divIcon({
  className: 'pin-home', iconSize: [36, 46], iconAnchor: [18, 44],
  html: '<svg viewBox="0 0 36 46" width="36" height="46" aria-hidden="true"><path d="M18 45s15-15.6 15-27A15 15 0 0 0 3 18c0 11.4 15 27 15 27z" fill="#FF9A5C" stroke="#9C3F14" stroke-width="2"/><path d="M11 19.5 18 13.5l7 6M13 18.5v7h10v-7" fill="none" stroke="#16302D" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
});

export const crewIcon = (initial: string, heading?: number | null) => L.divIcon({
  className: 'pin-crew', iconSize: [52, 52], iconAnchor: [26, 26],
  html: `<span class="pc-pulse"></span>${heading != null && !Number.isNaN(heading) ? `<span class="pc-dir" style="transform:rotate(${Math.round(heading)}deg)"></span>` : ''}<span class="pc-dot">${initial.replace(/[^A-Za-z]/g, '').slice(0, 1).toUpperCase() || 'F'}</span>`,
});

// Glide a marker to a new point over `ms` (respects reduced motion).
export function glide(m: L.Marker, to: L.LatLngExpression, ms = 1000) {
  const end = L.latLng(to);
  const start = m.getLatLng();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || start.distanceTo(end) > 3000) { m.setLatLng(end); return; }
  const t0 = performance.now();
  cancelAnimationFrame((m as any)._raf);
  const step = (t: number) => {
    const k = Math.min(1, (t - t0) / ms);
    m.setLatLng([start.lat + (end.lat - start.lat) * k, start.lng + (end.lng - start.lng) * k]);
    if (k < 1) (m as any)._raf = requestAnimationFrame(step);
  };
  (m as any)._raf = requestAnimationFrame(step);
}
