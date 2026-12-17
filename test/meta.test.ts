import { describe, expect, it } from 'vitest';
import { newWorld } from './load';
import { newGame } from '../src/sim/game';
import { applyCommand, refreshStats, stepDay } from '../src/sim/engine';
import { UNIT } from '../src/sim/defs';
import { freshUnit } from '../src/sim/military';
import {
  DOCTRINES, GENERAL, LEVEL_COST, MERIT, RECRUIT_COST, TIER_MERIT, applyLoadout, buyDoctrine, doctrineBlocker, earn, loadoutOf,
  newProfile, recruitGeneral, upgradeGeneral,
} from '../src/sim/meta';
import type { Army, GameState } from '../src/sim/state';

const U = (id: string) => UNIT[id].index;

function place(s: GameState, owner: number, province: number, units: string[]): Army {
  const a: Army = {
    id: s.nextArmyId++, owner, name: `测试${s.nextArmyId}`, province, units: units.map((u) => freshUnit(U(u))),
    path: [], progress: 0, retreating: false, crossedRiver: false,
  };
  s.armies.push(a);
  return a;
}

describe('profile', () => {
  it('starts with two level-1 generals and spends merit on upgrades, recruits and doctrines', () => {
    let p = newProfile();
    expect(Object.values(p.generals)).toEqual([1, 1]);
    expect(upgradeGeneral(p, 'west')).toBe(p); // no merit yet
    p = earn(p, 700);
    p = upgradeGeneral(p, 'west');
    expect(p.generals.west).toBe(2);
    expect(p.merit).toBe(700 - LEVEL_COST[1]);
    p = recruitGeneral(p, 'vega');
    expect(p.generals.vega).toBe(1);
    expect(p.merit).toBe(700 - LEVEL_COST[1] - RECRUIT_COST);
    // tier 2 needs the tier-1 doctrine of its branch and enough lifetime merit
    expect(doctrineBlocker(p, 'reserve_fund')).toContain('战时财政');
    p = buyDoctrine(p, 'war_budget');
    expect(doctrineBlocker(p, 'reserve_fund')).toBeNull();
    // tier 3 waits for lifetime merit
    p = buyDoctrine(p, 'reserve_fund');
    expect(p.totalMerit).toBeLessThan(TIER_MERIT[3]);
    expect(doctrineBlocker(p, 'tax_reform')).toContain('累计战功');
  });

  it('every doctrine parses to at least one effect', () => {
    for (const d of DOCTRINES) expect(d.effects.length, d.id).toBeGreaterThan(0);
  });
});

describe('loadout in a match', () => {
  it('applies doctrines to the player and brings the generals', () => {
    const base = newGame(newWorld(), { player: 0 });
    refreshStats(base);
    const s = newGame(newWorld(), { player: 0 });
    let p = earn(newProfile(), 5000);
    for (const id of ['war_budget', 'reserve_fund', 'standard_lines', 'drill']) p = buyDoctrine(p, id);
    applyLoadout(s, loadoutOf(p));
    refreshStats(s);
    expect(s.generals.length).toBe(2);
    expect(s.factions[0].credits).toBe(base.factions[0].credits + 400);
    expect(s.factions[0].mods.combat).toBeCloseTo((base.factions[0].mods.combat ?? 0) + 0.05);
    expect(s.factions[0].stats.industry).toBeGreaterThan(base.factions[0].stats.industry);
    // AI factions are untouched
    expect(s.factions[1].credits).toBe(base.factions[1].credits);
  });

  it('a general makes the same fight go better, and is wounded when the army dies', () => {
    const fight = (level: number) => {
      const s = newGame(newWorld(), { player: 0 });
      s.armies = [];
      applyLoadout(s, { generals: [{ id: 'west', level }], doctrines: [] });
      const syn = s.world.factionIndex.get('syndicate')!;
      const from = s.world.map.provinces.find((p) => p.admin1 === 'US-OH' && p.neighbors.some(([q]) => s.world.owner[q] === syn))!;
      const target = from.neighbors.map(([q]) => q).find((q) => s.world.owner[q] === syn)!;
      const att = place(s, 0, from.id, Array(5).fill('infantry'));
      const dfd = place(s, syn, target, Array(5).fill('infantry'));
      if (level > 0) expect(applyCommand(s, 0, { type: 'assignGeneral', army: att.id, general: GENERAL.west.index })).toBeNull();
      applyCommand(s, 0, { type: 'moveArmy', army: att.id, to: target });
      for (let d = 0; d < 40; d++) stepDay(s);
      const str = (a: Army) => a.units.reduce((n, u) => n + u.str, 0);
      return { s, mine: str(att), theirs: str(dfd), att };
    };
    const plain = fight(0);
    const led = fight(5);
    expect(led.mine - led.theirs).toBeGreaterThan(plain.mine - plain.theirs);
    expect(led.s.merit).toBeGreaterThanOrEqual(plain.s.merit);

    // wipe the led army out: the general is wounded and cannot be reassigned yet
    const s = led.s;
    s.armies = s.armies.filter((a) => a.id !== led.att.id);
    stepDay(s);
    const g = s.generals[0];
    expect(g.army).toBe(-1);
    expect(g.woundedUntil).toBeGreaterThan(s.day);
    const other = place(s, 0, s.world.capital[0], ['infantry']);
    expect(applyCommand(s, 0, { type: 'assignGeneral', army: other.id, general: GENERAL.west.index })).toContain('负伤');
  });

  it('only the player earns merit, and occupying land pays', () => {
    const s = newGame(newWorld(), { player: 0 });
    s.armies = [];
    const syn = s.world.factionIndex.get('syndicate')!;
    const from = s.world.map.provinces.find((p) => p.admin1 === 'US-OH' && p.neighbors.some(([q]) => s.world.owner[q] === syn))!;
    const target = from.neighbors.map(([q]) => q).find((q) => s.world.owner[q] === syn)!;
    const att = place(s, 0, from.id, Array(8).fill('infantry'));
    applyCommand(s, 0, { type: 'moveArmy', army: att.id, to: target });
    for (let d = 0; d < 120 && s.world.controller[target] !== 0; d++) stepDay(s);
    expect(s.world.controller[target]).toBe(0);
    expect(s.merit).toBeGreaterThanOrEqual(MERIT.occupy);

    const obs = newGame(newWorld(), { player: -1 });
    for (let d = 0; d < 60; d++) stepDay(obs);
    expect(obs.merit).toBe(0);
  });
});
