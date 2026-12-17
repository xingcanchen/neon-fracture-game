// Natural endowments of each province: population, rare-earth deposits,
// hydro power and natural water. Derived deterministically from the map.
import type { MapProvince } from './types';
import type { World } from './world';
import { lonLatToPx } from './geo';

/** rural people per km² by terrain, on top of the cities in pop_places */
const RURAL_DENSITY: Record<string, number> = {
  plains: 9, hills: 7, forest: 6, mountain: 2, desert: 1.2, urban: 45, flood: 3,
};

/** natural water per day by terrain, before the regional climate factor */
const NATURAL_WATER: Record<string, number> = {
  plains: 2.5, hills: 2.5, forest: 3.5, mountain: 2, desert: 0.2, urban: 1, flood: 1.5,
};

const HYDRO_ADMIN1 = new Set(['US-WA', 'US-OR', 'CA-BC', 'CA-QC', 'CA-MB', 'CA-NL', 'CA-ON']);
const HYDRO_PROVINCES: Record<string, number> = { 'US-TN-03': 10, 'US-TN-04': 10, 'US-NY-02': 8 };
const SHIELD_ADMIN1 = new Set(['CA-ON', 'CA-QC', 'CA-MB', 'CA-SK', 'CA-NL']);

/** FNV-1a, so the same province always gets the same deposit */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function isArid(p: MapProvince): boolean {
  const [lon, lat] = p.seed;
  if (p.country === 'MX') return lat > 21;
  return p.country === 'US' && lon < -100 && lat < 42 && !p.admin1.startsWith('US-OR');
}

/** population in thousands */
export function provincePopulation(p: MapProvince): number {
  const rural = p.area_km2 * (RURAL_DENSITY[p.terrain] ?? 4) * (p.country === 'CA' ? 0.3 : 1);
  return (p.pop_places + rural) / 1000;
}

/** rare-earth deposit level 0–3 (= how many mines the province can hold) */
export function depositLevel(p: MapProvince): number {
  const h = hash(p.key);
  const [lon, lat] = p.seed;
  let eligible = false;
  if (p.country === 'US') eligible = lon < -102 && ['mountain', 'hills', 'desert'].includes(p.terrain);
  else if (p.country === 'MX') eligible = lat > 19 && p.terrain !== 'urban';
  else eligible = SHIELD_ADMIN1.has(p.admin1) && lat > 47;
  if (!eligible || h % 10 >= 6) return 0;
  return 1 + ((h >>> 8) % 3);
}

export function hydroPower(p: MapProvince): number {
  if (HYDRO_PROVINCES[p.key]) return HYDRO_PROVINCES[p.key];
  if (HYDRO_ADMIN1.has(p.admin1) && p.terrain !== 'desert') return p.terrain === 'mountain' ? 12 : 6;
  return 0;
}

export function legacyGrid(dev: number, grayout: boolean): number {
  return grayout ? 0 : dev * 1.5;
}

export function naturalWater(p: MapProvince): number {
  let w = NATURAL_WATER[p.terrain] ?? 2;
  if (isArid(p)) w *= 0.25;
  if (p.country === 'CA') w *= 1.5;
  if (p.admin1 === 'US-WA' || p.admin1 === 'US-OR' || p.admin1 === 'CA-BC') w *= 1.4;
  return w;
}

export interface ProvinceResources {
  pop: Float32Array;
  /** power from the surviving pre-2039 grid; zero in grayout provinces */
  grid: Float32Array;
  deposit: Uint8Array;
  hydro: Float32Array;
  water: Float32Array;
}

/** Nearest province by seed point; good enough to place point landmarks. */
export function nearestProvince(w: World, lon: number, lat: number): number {
  const [x, y] = lonLatToPx(w.map.projection, lon, lat);
  let best = -1;
  let bestD = Infinity;
  for (const p of w.map.provinces) {
    const [bx0, by0, bx1, by1] = p.bbox;
    if (x < bx0 || x > bx1 || y < by0 || y > by1) continue;
    const d = (p.label[0] - x) ** 2 + (p.label[1] - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = p.id;
    }
  }
  return best;
}

export function computeResources(w: World): ProvinceResources {
  const n = w.provinceById.length;
  const r: ProvinceResources = {
    pop: new Float32Array(n),
    grid: new Float32Array(n),
    deposit: new Uint8Array(n),
    hydro: new Float32Array(n),
    water: new Float32Array(n),
  };
  for (const p of w.map.provinces) {
    r.pop[p.id] = provincePopulation(p);
    r.grid[p.id] = legacyGrid(w.dev[p.id], w.grayout[p.id] === 1);
    r.deposit[p.id] = depositLevel(p);
    r.hydro[p.id] = hydroPower(p);
    r.water[p.id] = naturalWater(p);
  }
  // the great dams of the Colorado still turn
  for (const l of w.landmarks) {
    if (l.type !== 'dam') continue;
    const id = nearestProvince(w, l.lon, l.lat);
    if (id >= 0) {
      r.hydro[id] += 15;
      r.water[id] += 2;
    }
  }
  return r;
}
