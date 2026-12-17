// Save games (GDD 18): the whole GameState minus the static map, plus the
// world arrays that change during a match. Everything here is structured-clone
// friendly (typed arrays, Sets, plain objects), so a save can go through
// postMessage and IndexedDB as is.
import { dateString } from './engine';
import type { Difficulty } from './difficulty';
import { createGameState, type GameState } from './state';
import type { World } from './world';

export const SAVE_VERSION = 1;

export interface SaveMeta {
  /** storage key: 'quick', 'auto-<faction>' or a random id */
  id: string;
  name: string;
  /** ms since epoch */
  savedAt: number;
  day: number;
  date: string;
  player: number;
  /** faction id of the player */
  faction: string;
  campaign?: string;
  difficulty: Difficulty;
  auto: boolean;
}

interface WorldDelta {
  owner: Int16Array;
  controller: Int16Array;
  capital: Int32Array;
  charter: Int16Array;
  dev: Float32Array;
  industry: Float32Array;
  data: Float32Array;
  grayout: Uint8Array;
  date: string;
  wars: [number, number][];
  alliances: number[][];
}

export interface SaveData {
  version: number;
  meta: SaveMeta;
  state: Omit<GameState, 'world'>;
  world: WorldDelta;
}

/**
 * Pack a running match. The result shares memory with `s`: clone it (postMessage
 * and IndexedDB do) before the simulation moves on.
 */
export function saveGame(s: GameState, meta: { id: string; name: string; auto?: boolean }): SaveData {
  const { world: w, ...state } = s;
  return {
    version: SAVE_VERSION,
    meta: {
      id: meta.id,
      name: meta.name,
      savedAt: Date.now(),
      day: s.day,
      date: dateString(s.day),
      player: s.player,
      faction: s.player >= 0 ? s.factions[s.player].id : '',
      campaign: s.campaign?.def.id,
      difficulty: s.difficulty,
      auto: !!meta.auto,
    },
    state,
    world: {
      owner: w.owner, controller: w.controller, capital: w.capital, charter: w.charter,
      dev: w.dev, industry: w.industry, data: w.data, grayout: w.grayout,
      date: w.date, wars: w.wars, alliances: w.alliances,
    },
  };
}

/** Why a save cannot be loaded, or null. */
export function saveBlocker(d: SaveData, world: World): string | null {
  if (!d || typeof d !== 'object' || !d.state || !d.world) return '存档已损坏';
  if (d.version > SAVE_VERSION) return '存档来自更新的版本';
  if (d.world.owner.length !== world.owner.length) return '存档的地图和当前版本不一致';
  if (d.state.factions.length !== world.factions.length) return '存档的势力数量和当前版本不一致';
  return null;
}

/**
 * Rebuild a match from a save on a freshly created world. Fields added to
 * GameState after the save was made fall back to a new match's defaults.
 */
export function restoreGame(d: SaveData, world: World): GameState {
  const why = saveBlocker(d, world);
  if (why) throw new Error(why);
  const wd = d.world;
  world.owner.set(wd.owner);
  world.controller.set(wd.controller);
  world.capital.set(wd.capital);
  world.charter.set(wd.charter);
  world.dev.set(wd.dev);
  world.industry.set(wd.industry);
  world.data.set(wd.data);
  world.grayout.set(wd.grayout);
  world.date = wd.date;
  world.wars = wd.wars;
  world.alliances = wd.alliances;
  const base = createGameState(world, { seed: d.state.seed, player: d.state.player });
  return {
    ...base,
    ...d.state,
    factions: d.state.factions.map((f, i) => ({ ...base.factions[i], ...f })),
    world,
  };
}
