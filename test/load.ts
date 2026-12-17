// Loads the map + 2071 scenario from disk for headless tests and scripts.
import { readFileSync } from 'node:fs';
import { createWorld } from '../src/sim/world';
import type { CorpDef, FactionDef, MapMeta, ScenarioDef } from '../src/sim/types';

const load = <T>(p: string): T => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf-8')) as T;

export const map = load<MapMeta>('../public/map/provinces.json');
export const factions = load<FactionDef[]>('../data/factions.json');
export const corps = load<CorpDef[]>('../data/corps.json');
export const scenario = load<ScenarioDef>('../data/scenarios/2071.json');

/** A fresh world each call; the economy mutates it. */
export const newWorld = () => createWorld(structuredClone(map), factions, corps, scenario);
