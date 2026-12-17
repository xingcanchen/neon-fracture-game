import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createWorld, reachable, validateWorld } from '../src/sim/world';
import { lonLatToPx } from '../src/sim/geo';
import type { CorpDef, FactionDef, MapMeta, ScenarioDef } from '../src/sim/types';

const load = <T>(p: string): T => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf-8')) as T;
const map = load<MapMeta>('../public/map/provinces.json');
const factions = load<FactionDef[]>('../data/factions.json');
const corps = load<CorpDef[]>('../data/corps.json');
const scenario = load<ScenarioDef>('../data/scenarios/2071.json');

describe('map + 2071 scenario data', () => {
  const world = createWorld(map, factions, corps, scenario);

  it('projects lon/lat the same way as the map pipeline', () => {
    for (const p of map.provinces.slice(0, 40)) {
      const [x, y] = lonLatToPx(map.projection, p.seed[0], p.seed[1]);
      expect(Math.abs(x - p.seed_px[0])).toBeLessThan(5);
      expect(Math.abs(y - p.seed_px[1])).toBeLessThan(5);
    }
  });

  it('starts with a spread of development levels', () => {
    const devs = map.provinces.map((p) => world.dev[p.id]);
    expect(Math.min(...devs)).toBeLessThanOrEqual(1);
    expect(Math.max(...devs)).toBeGreaterThanOrEqual(8);
    expect(Math.max(...devs)).toBeLessThan(10); // no arcologies at the start
  });

  it('passes consistency checks', () => {
    expect(validateWorld(world, scenario)).toEqual([]);
  });

  it('has roughly 200 provinces across three countries', () => {
    expect(map.provinces.length).toBeGreaterThan(180);
    expect(map.provinces.length).toBeLessThan(260);
    expect(new Set(map.provinces.map((p) => p.country))).toEqual(new Set(['US', 'CA', 'MX']));
  });

  it('connects the mainland by land', () => {
    const pittsburgh = world.provinceByKey.get('US-PA-01')!;
    const land = reachable(world, pittsburgh.id);
    // islands (Newfoundland, PEI) are expected to be cut off until straits exist
    const cutOff = map.provinces.filter((p) => !land.has(p.id)).map((p) => p.key);
    expect(cutOff.length).toBeLessThanOrEqual(3);
  });

  it('gives every playable faction territory', () => {
    factions.forEach((f, i) => {
      const count = map.provinces.filter((p) => world.owner[p.id] === i).length;
      expect(count, f.id).toBeGreaterThan(0);
    });
  });
});
