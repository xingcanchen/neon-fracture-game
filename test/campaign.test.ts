import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { newWorld } from './load';
import { newGame } from '../src/sim/game';
import { applyCommand, stepDay } from '../src/sim/engine';
import { runAI, runEconomyAI } from '../src/sim/ai';
import { runArmyAI, runProductionAI } from '../src/sim/aiMilitary';
import { BUILDING, UNIT } from '../src/sim/defs';
import { campaignRegion, type CampaignDef } from '../src/sim/campaign';
import { NO_OWNER } from '../src/sim/world';
import type { GameState } from '../src/sim/state';

const detroit = JSON.parse(readFileSync(new URL('../data/campaign/detroit.json', import.meta.url), 'utf-8')) as CampaignDef;
const key = (s: GameState, k: string) => s.world.provinceByKey.get(k)!.id;

function play(s: GameState, days: number, aiPlayer: boolean) {
  const c = s.campaign!;
  const pf = s.factions[c.player];
  for (let d = 0; d < days && !c.outcome; d++) {
    stepDay(s, (st) => {
      runAI(st);
      if (!aiPlayer) return;
      if ((st.day + 1) % 7 === 0) {
        runEconomyAI(st, pf);
        runProductionAI(st, pf);
      }
      if (st.day % 2 === 0) runArmyAI(st, pf);
    });
  }
}

describe('campaign level 1: 底特律防线', () => {
  it('closes the map outside the region and sets up the front', () => {
    const s = newGame(newWorld(), { seed: 1, campaign: detroit });
    const w = s.world;
    const region = campaignRegion(w, detroit);
    expect(region.size).toBeGreaterThanOrEqual(20);
    expect(region.size).toBeLessThanOrEqual(40);
    for (const p of w.map.provinces) if (!region.has(p.id)) expect(w.owner[p.id]).toBe(NO_OWNER);
    const c = s.campaign!;
    expect(s.player).toBe(c.player);
    expect(s.factions.filter((f) => f.alive).map((f) => f.id).sort()).toEqual(['directorate', 'syndicate']);
    // Toledo belongs to the Syndicate but starts occupied
    const toledo = key(s, 'US-OH-03');
    expect(w.owner[toledo]).toBe(c.player);
    expect(w.controller[toledo]).toBe(c.enemy);
    expect(s.armies.every((a) => region.has(a.province))).toBe(true);
    // the enemy cannot walk out of the region either
    const outside = key(s, 'US-NY-01');
    expect(w.controller[outside]).toBe(NO_OWNER);
  });

  it('blocks diplomacy and advances the tutorial as the player acts', () => {
    const s = newGame(newWorld(), { seed: 1, campaign: detroit });
    const c = s.campaign!;
    expect(applyCommand(s, c.player, { type: 'proposePeace', target: c.enemy, terms: 'white' })).toMatch(/战役/);
    const gr = key(s, 'US-MI-02');
    expect(applyCommand(s, c.player, { type: 'build', province: gr, building: BUILDING.mil.index })).toBeNull();
    expect(applyCommand(s, c.player, { type: 'produce', unit: UNIT.infantry.index, count: 1, deploy: -1 })).toBeNull();
    const army = s.armies.find((a) => a.owner === c.player && a.province === key(s, 'US-MI-05'))!;
    expect(applyCommand(s, c.player, { type: 'moveArmy', army: army.id, to: key(s, 'US-MI-01') })).toBeNull();
    play(s, 1, false);
    expect(detroit.tutorial[c.tutorial].goal).toBe('battle');
  });

  it('a player who does nothing loses Detroit', () => {
    const s = newGame(newWorld(), { seed: 2, campaign: detroit });
    play(s, 200, false);
    expect(s.campaign!.outcome).toBe('defeat');
    expect(s.campaign!.outcomeText).toBe('底特律失守');
  });

  it('an active player can win', () => {
    const s = newGame(newWorld(), { seed: 3, campaign: detroit });
    play(s, 200, true);
    expect(s.campaign!.outcome).toBe('victory');
    // the tutorial ran all the way through on the way
    expect(s.campaign!.tutorial).toBe(detroit.tutorial.length);
  });
});
