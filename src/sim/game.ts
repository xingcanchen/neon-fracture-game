// Starting a match: economy, starting wars, frontier forts and armies.
import { BUILDING, NB } from './defs';
import { refreshStats } from './engine';
import { enemiesOf, seedArmies, setWar } from './military';
import { createGameState, slotCount, slotsUsed, type GameState } from './state';
import type { World } from './world';
import { applyCampaign, setupCampaign, type CampaignDef } from './campaign';
import { initDiplomacy } from './diplomacy';
import { initCorps } from './corps';

export function newGame(world: World, opts: { seed?: number; player?: number; campaign?: CampaignDef } = {}): GameState {
  if (opts.campaign) applyCampaign(world, opts.campaign);
  const s = createGameState(world, opts);
  for (const [a, b] of world.wars) setWar(s, a, b, true);
  initDiplomacy(s);
  if (!opts.campaign) initCorps(s);
  if (opts.campaign) {
    setupCampaign(s, opts.campaign);
    refreshStats(s);
    return s;
  }
  seedExtraBuildings(s);
  seedForts(s);
  seedArmies(s);
  refreshStats(s);
  return s;
}

/** Scenario `extraBuildings`: spread round-robin over the faction's most industrial provinces with room. */
function seedExtraBuildings(s: GameState) {
  const w = s.world;
  w.extraBuildings.forEach((extra, fi) => {
    const owned = w.map.provinces.filter((p) => w.owner[p.id] === fi).sort((a, b) => w.industry[b.id] - w.industry[a.id]);
    for (const [id, n] of Object.entries(extra)) {
      const b = BUILDING[id];
      if (!b) throw new Error(`scenario extraBuildings: unknown building ${id}`);
      let left = n;
      for (let round = 0; left > 0 && round < 10; round++) {
        for (const p of owned) {
          if (left <= 0) break;
          const i = p.id * NB + b.index;
          if ((b.max > 0 && s.buildings[i] >= b.max) || (b.slot && slotsUsed(s, p.id) >= slotCount(s, p.id))) continue;
          s.buildings[i]++;
          left--;
        }
      }
    }
  });
}

/** Scenario `borderForts`: forts already standing on the provinces that face a starting-war enemy. */
function seedForts(s: GameState) {
  const w = s.world;
  w.borderForts.forEach((level, fi) => {
    if (level <= 0) return;
    const enemies = enemiesOf(s, fi);
    for (const p of w.map.provinces) {
      if (w.owner[p.id] !== fi || !p.neighbors.some(([q]) => enemies.includes(w.owner[q]))) continue;
      const i = p.id * NB + BUILDING.fort.index;
      s.buildings[i] = Math.max(s.buildings[i], BUILDING.fort.max > 0 ? Math.min(level, BUILDING.fort.max) : level);
    }
  });
}
