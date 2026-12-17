import type { Projection } from './types';

const R_EARTH = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** lon/lat -> map pixel, matching tools/map/build_map.py */
export function lonLatToPx(p: Projection, lon: number, lat: number): [number, number] {
  const n = (Math.sin(rad(p.phi1)) + Math.sin(rad(p.phi2))) / 2;
  const c = Math.cos(rad(p.phi1)) ** 2 + 2 * n * Math.sin(rad(p.phi1));
  const rho0 = Math.sqrt(c - 2 * n * Math.sin(rad(p.lat0))) / n;
  const rho = Math.sqrt(c - 2 * n * Math.sin(rad(lat))) / n;
  const th = n * rad(lon - p.lon0);
  const x = R_EARTH * rho * Math.sin(th);
  const y = R_EARTH * (rho0 - rho * Math.cos(th));
  return [(x - p.x0) / p.scale, (p.y1 - y) / p.scale];
}
