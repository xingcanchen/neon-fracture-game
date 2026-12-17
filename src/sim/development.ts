import type { MapProvince } from './types';

/**
 * Province development, 0–10. Drives economy later and the map's look now:
 * the higher it is, the further city lights spread, the brighter the
 * highways, and at the top the urban cores turn into arcologies.
 */
export const DEV_MAX = 10;

export interface DevTier {
  min: number;
  name: string;
  desc: string;
}

export const DEV_TIERS: DevTier[] = [
  { min: 0, name: '废土', desc: '断电的荒野，只剩零星篝火和车队灯光' },
  { min: 2, name: '聚落', desc: '暖黄色的灯火沿公路稀疏分布' },
  { min: 4, name: '工业区', desc: '公路通电，工厂烟雾和高炉的橙光' },
  { min: 6, name: '都会', desc: '霓虹扩散到郊区，公路上有数据流动' },
  { min: 8, name: '超级都会', desc: '城市连成片，全息广告把夜空染色' },
  { min: 10, name: '巨构城', desc: '城市核心被巨型建筑覆盖，蜂巢状的光网' },
];

export function devTier(dev: number): DevTier {
  let t = DEV_TIERS[0];
  for (const tier of DEV_TIERS) if (dev >= tier.min) t = tier;
  return t;
}

/** Starting development for the 2071 scenario, from city population and terrain. */
export function initialDevelopment(p: MapProvince, grayout: boolean): number {
  const pop = Math.max(p.pop_places, 1000);
  let dev = 1 + 1.9 * Math.log10(pop / 1000);
  if (p.terrain === 'flood') dev -= 1.5;
  if (p.terrain === 'desert') dev -= 0.5;
  if (grayout) dev -= 3;
  return Math.max(0, Math.min(9, Math.round(dev)));
}

/** Rough starting industry / data levels (0–10) until buildings exist. */
export function initialIndustry(dev: number, bonus: number) {
  return Math.max(0, Math.min(DEV_MAX, Math.round(dev * 0.55 + bonus)));
}
