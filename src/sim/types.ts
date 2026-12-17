// Shared data types for the simulation core. No DOM, no rendering.

export type Terrain = 'plains' | 'hills' | 'mountain' | 'forest' | 'desert' | 'urban' | 'flood';
export type Country = 'US' | 'CA' | 'MX';

/** [neighbour id, shared border length in map pixels, border runs along a river] */
export type Neighbor = [number, number, boolean];

export interface MapProvince {
  id: number;
  key: string;
  admin1: string;
  country: Country;
  admin1_en: string;
  admin1_zh: string | null;
  name_en: string;
  name_zh: string | null;
  /** lon, lat of the seed city */
  seed: [number, number];
  /** seed city in map pixels */
  seed_px: [number, number];
  /** label anchor in map pixels */
  label: [number, number];
  /** radius of the largest circle that fits inside the province, map pixels */
  label_r: number;
  bbox: [number, number, number, number];
  px: number;
  area_km2: number;
  pop_places: number;
  coastal: boolean;
  ocean: boolean;
  terrain: Terrain;
  neighbors: Neighbor[];
}

export interface Projection {
  type: 'albers';
  lon0: number;
  lat0: number;
  phi1: number;
  phi2: number;
  x0: number;
  y1: number;
  scale: number;
}

export interface MapMeta {
  version: number;
  width: number;
  height: number;
  km_per_px: number;
  projection: Projection;
  ids: { water: number; offmap: number };
  provinces: MapProvince[];
}

export interface FactionDef {
  id: string;
  name: string;
  name_en: string;
  color: string;
  playable: boolean;
  /** cannot sign corporate contracts */
  corpBan?: boolean;
  desc?: string;
}

export interface ScenarioDef {
  id: string;
  name: string;
  startDate: string;
  /** wars already running at the start, [attacker, defender] */
  wars?: string[][];
  /** defensive pacts: when a member is attacked, the others join the war */
  alliances?: string[][];
  /** faction id -> multiplier on the size of its starting army */
  armyScale?: Record<string, number>;
  /** faction id -> fort level already built in its provinces facing a starting-war enemy */
  borderForts?: Record<string, number>;
  /** faction id -> building id -> extra count, placed in its most industrial provinces with free slots */
  extraBuildings?: Record<string, Record<string, number>>;
  capitals: Record<string, string>;
  /** faction id -> admin1 codes; "MX-*" matches a whole country */
  ownersByAdmin1: Record<string, string[]>;
  /** province key -> faction id, applied after ownersByAdmin1 */
  ownersByProvince: Record<string, string>;
  /** provinces still dark from the 2039 grid collapse */
  grayout: string[];
  /** faction id -> corp id -> starting influence (charter zones add their own) */
  corpInfluence?: Record<string, Record<string, number>>;
  /** province key -> corp id holding a charter there */
  charters: Record<string, string>;
  landmarks: Landmark[];
}

export interface CorpDef {
  id: string;
  name: string;
  name_en: string;
  color: string;
  industry: string;
}

export type LandmarkType = 'ghost' | 'dam' | 'drowned' | 'grayout' | 'hq';

export interface Landmark {
  id: string;
  type: LandmarkType;
  name: string;
  lon: number;
  lat: number;
  desc: string;
  corp?: string;
}
