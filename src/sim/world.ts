import type { CorpDef, FactionDef, Landmark, MapMeta, MapProvince, ScenarioDef } from './types';
import { initialDevelopment, initialIndustry } from './development';

export const NO_OWNER = -1;
export const NO_CORP = -1;

/** Faction traits that shift the starting industry / data levels. */
const INDUSTRY_BONUS: Record<string, number> = { syndicate: 2, directorate: 1, lonestar: 1, mexico: 1 };
const DATA_BONUS: Record<string, number> = { charter: 3, cascadia: 1, directorate: -1 };

export interface World {
  map: MapMeta;
  factions: FactionDef[];
  factionIndex: Map<string, number>;
  /** indexed by province id; ids 0 and 1 are water / off-map */
  provinceById: (MapProvince | undefined)[];
  provinceByKey: Map<string, MapProvince>;
  /** faction index per province id, NO_OWNER for none */
  owner: Int16Array;
  /** who holds the province militarily; differs from owner while occupied */
  controller: Int16Array;
  /** faction index -> capital province id */
  capital: Int32Array;
  corps: CorpDef[];
  corpIndex: Map<string, number>;
  /** faction index -> corp index -> starting influence */
  corpInfluence: number[][];
  /** corp index holding a charter in the province, NO_CORP for none */
  charter: Int16Array;
  /** development, industry, data levels 0–10 per province id (fractional once the economy runs) */
  dev: Float32Array;
  industry: Float32Array;
  data: Float32Array;
  grayout: Uint8Array;
  landmarks: Landmark[];
  date: string;
  /** wars running at the start, as faction index pairs */
  wars: [number, number][];
  /** defensive pacts, as lists of faction indices */
  alliances: number[][];
  /** per faction index: starting army multiplier and border fort level */
  armyScale: number[];
  borderForts: number[];
  extraBuildings: Record<string, number>[];
}

function matchesAdmin1(pattern: string, admin1: string): boolean {
  return pattern.endsWith('*') ? admin1.startsWith(pattern.slice(0, -1)) : pattern === admin1;
}

export function createWorld(map: MapMeta, factions: FactionDef[], corps: CorpDef[], scenario: ScenarioDef): World {
  const maxId = map.provinces.reduce((m, p) => Math.max(m, p.id), 1);
  const provinceById: (MapProvince | undefined)[] = new Array(maxId + 1);
  const provinceByKey = new Map<string, MapProvince>();
  for (const p of map.provinces) {
    provinceById[p.id] = p;
    provinceByKey.set(p.key, p);
  }
  const factionIndex = new Map(factions.map((f, i) => [f.id, i] as const));
  const owner = new Int16Array(maxId + 1).fill(NO_OWNER);

  for (const p of map.provinces) {
    for (const [fid, patterns] of Object.entries(scenario.ownersByAdmin1)) {
      if (patterns.some((pat) => matchesAdmin1(pat, p.admin1))) {
        owner[p.id] = factionIndex.get(fid) ?? NO_OWNER;
      }
    }
  }
  for (const [key, fid] of Object.entries(scenario.ownersByProvince)) {
    const p = provinceByKey.get(key);
    if (p) owner[p.id] = factionIndex.get(fid) ?? NO_OWNER;
  }

  const capital = new Int32Array(factions.length).fill(-1);
  for (const [fid, key] of Object.entries(scenario.capitals)) {
    const fi = factionIndex.get(fid);
    const p = provinceByKey.get(key);
    if (fi !== undefined && p) capital[fi] = p.id;
  }

  const corpIndex = new Map(corps.map((c, i) => [c.id, i] as const));
  const charter = new Int16Array(maxId + 1).fill(NO_CORP);
  for (const [key, cid] of Object.entries(scenario.charters)) {
    const p = provinceByKey.get(key);
    if (p) charter[p.id] = corpIndex.get(cid) ?? NO_CORP;
  }

  const grayout = new Uint8Array(maxId + 1);
  for (const key of scenario.grayout) {
    const p = provinceByKey.get(key);
    if (p) grayout[p.id] = 1;
  }

  const dev = new Float32Array(maxId + 1);
  const industry = new Float32Array(maxId + 1);
  const data = new Float32Array(maxId + 1);
  for (const p of map.provinces) {
    const fid = owner[p.id] >= 0 ? factions[owner[p.id]].id : '';
    dev[p.id] = initialDevelopment(p, grayout[p.id] === 1);
    industry[p.id] = initialIndustry(dev[p.id], INDUSTRY_BONUS[fid] ?? 0);
    data[p.id] = initialIndustry(dev[p.id] * 0.8, (DATA_BONUS[fid] ?? 0) + (charter[p.id] >= 0 ? 2 : 0));
  }

  return {
    map, factions, factionIndex, provinceById, provinceByKey, owner, controller: Int16Array.from(owner), capital,
    corps, corpIndex, charter, dev, industry, data, grayout,
    landmarks: scenario.landmarks, date: scenario.startDate,
    wars: (scenario.wars ?? [])
      .map(([a, b]) => [factionIndex.get(a) ?? -1, factionIndex.get(b) ?? -1] as [number, number])
      .filter(([a, b]) => a >= 0 && b >= 0),
    alliances: (scenario.alliances ?? []).map((g) => g.map((id) => factionIndex.get(id) ?? -1).filter((i) => i >= 0)),
    armyScale: factions.map((f) => scenario.armyScale?.[f.id] ?? 1),
    borderForts: factions.map((f) => scenario.borderForts?.[f.id] ?? 0),
    extraBuildings: factions.map((f) => scenario.extraBuildings?.[f.id] ?? {}),
    corpInfluence: factions.map((f) => corps.map((c) => scenario.corpInfluence?.[f.id]?.[c.id] ?? 0)),
  };
}

/** Consistency checks on map + scenario data. Returns a list of problems (empty = OK). */
export function validateWorld(w: World, scenario: ScenarioDef): string[] {
  const errors: string[] = [];
  for (const p of w.map.provinces) {
    if (w.owner[p.id] === NO_OWNER) errors.push(`province ${p.key} has no owner`);
    if (!p.name_zh) errors.push(`province ${p.key} has no Chinese name`);
    for (const [nb] of p.neighbors) {
      const q = w.provinceById[nb];
      if (!q) errors.push(`province ${p.key} has unknown neighbour ${nb}`);
      else if (!q.neighbors.some(([b]) => b === p.id)) errors.push(`adjacency ${p.key}-${q.key} is one-way`);
    }
  }
  w.factions.forEach((f, i) => {
    const cap = w.capital[i];
    if (cap < 0) errors.push(`faction ${f.id} has no capital`);
    else if (w.owner[cap] !== i) errors.push(`faction ${f.id} does not own its capital ${w.provinceById[cap]?.key}`);
  });
  for (const key of [...Object.keys(scenario.ownersByProvince), ...Object.keys(scenario.charters), ...scenario.grayout]) {
    if (!w.provinceByKey.has(key)) errors.push(`scenario refers to unknown province ${key}`);
  }
  for (const cid of Object.values(scenario.charters)) {
    if (!w.corpIndex.has(cid)) errors.push(`charter for unknown corp ${cid}`);
  }
  for (const l of scenario.landmarks) {
    if (l.corp && !w.corpIndex.has(l.corp)) errors.push(`landmark ${l.id} refers to unknown corp ${l.corp}`);
  }
  return errors;
}

/** Provinces reachable over land from `start` (used for checks and later pathfinding). */
export function reachable(w: World, start: number): Set<number> {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const id = queue.pop()!;
    for (const [nb] of w.provinceById[id]!.neighbors) {
      if (!seen.has(nb)) {
        seen.add(nb);
        queue.push(nb);
      }
    }
  }
  return seen;
}
