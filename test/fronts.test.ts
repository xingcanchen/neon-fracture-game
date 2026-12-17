import { describe, expect, it } from 'vitest';
import { newWorld } from './load';
import { newGame } from '../src/sim/game';
import { applyCommand, stepDay } from '../src/sim/engine';
import { UNIT } from '../src/sim/defs';
import { atWar, declareWar, freshUnit } from '../src/sim/military';
import { frontProvinces } from '../src/sim/fronts';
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

function setup() {
  const s = newGame(newWorld(), { player: 0 });
  s.armies = [];
  const syn = s.world.factionIndex.get('syndicate')!;
  if (!atWar(s, 0, syn)) declareWar(s, 0, syn);
  return { s, syn };
}

describe('fronts', () => {
  it('spreads the front armies over the border, one per province first', () => {
    const { s, syn } = setup();
    const border = frontProvinces(s, 0, syn);
    expect(border.length).toBeGreaterThan(2);
    const n = Math.min(3, border.length);
    const cap = s.world.capital[0];
    const armies = Array.from({ length: n }, () => place(s, 0, cap, ['infantry']));
    expect(applyCommand(s, 0, { type: 'createFront', armies: armies.map((a) => a.id), enemy: syn })).toBeNull();
    for (let d = 0; d < 60; d++) stepDay(s);
    const spots = armies.map((a) => a.province);
    expect(new Set(spots).size).toBe(n);
    for (const p of spots) expect(border).toContain(p);
  });

  it('attacks along the offensive line, one province after another, then holds', () => {
    const { s, syn } = setup();
    const w = s.world;
    const from = w.map.provinces.find((p) => p.admin1 === 'US-OH' && p.neighbors.some(([q]) => w.controller[q] === syn))!;
    const t1 = from.neighbors.map(([q]) => q).find((q) => w.controller[q] === syn)!;
    const t2 = w.provinceById[t1]!.neighbors.map(([q]) => q).find((q) => w.controller[q] === syn && q !== t1)!;
    const armies = [0, 1, 2].map(() => place(s, 0, from.id, Array(8).fill('infantry')));
    expect(applyCommand(s, 0, { type: 'createFront', armies: armies.map((a) => a.id), enemy: syn })).toBeNull();
    const front = s.fronts[0];
    expect(applyCommand(s, 0, { type: 'setFrontAttack', front: front.id, on: true })).toContain('进攻线');
    // the line may start on our own side: provinces we hold are skipped
    expect(applyCommand(s, 0, { type: 'setFrontTargets', front: front.id, targets: [from.id, t1, t1, t2] })).toBeNull();
    expect(front.targets).toEqual([from.id, t1, t2]);
    expect(applyCommand(s, 0, { type: 'setFrontAttack', front: front.id, on: true })).toBeNull();
    let took1 = -1;
    for (let d = 0; d < 300 && front.attacking; d++) {
      stepDay(s);
      if (took1 < 0 && w.controller[t1] === 0) took1 = s.day;
      // t2 is never taken before t1
      if (w.controller[t2] === 0) expect(took1).toBeGreaterThanOrEqual(0);
    }
    expect(w.controller[t1]).toBe(0);
    expect(w.controller[t2]).toBe(0);
    expect(front.attacking).toBe(false);
  });

  it('a direct order takes an army off its front, and an empty front goes away', () => {
    const { s, syn } = setup();
    const cap = s.world.capital[0];
    const a = place(s, 0, cap, ['infantry']);
    expect(applyCommand(s, 0, { type: 'createFront', armies: [a.id], enemy: syn })).toBeNull();
    expect(s.fronts.length).toBe(1);
    const other = s.world.provinceById[cap]!.neighbors.map(([q]) => q).find((q) => s.world.controller[q] === 0)!;
    expect(applyCommand(s, 0, { type: 'moveArmy', army: a.id, to: other })).toBeNull();
    expect(s.fronts.length).toBe(0);
  });

  it('refuses fronts without a border and attacks without a war', () => {
    const { s, syn } = setup();
    const cap = s.world.capital[0];
    const a = place(s, 0, cap, ['infantry']);
    // a faction we share no border with
    const far = s.factions.find((f) => f.index !== 0 && f.alive && !frontProvinces(s, 0, f.index).length)!;
    expect(applyCommand(s, 0, { type: 'createFront', armies: [a.id], enemy: far.index })).toContain('接壤');
    // a neighbour we are at peace with
    const calm = s.factions.find((f) => f.index !== 0 && f.index !== syn && f.alive && frontProvinces(s, 0, f.index).length && !atWar(s, 0, f.index));
    if (calm) {
      expect(applyCommand(s, 0, { type: 'createFront', armies: [a.id], enemy: calm.index })).toBeNull();
      const f = s.fronts.find((x) => x.enemy === calm.index)!;
      const target = s.world.map.provinces.find((p) => s.world.controller[p.id] === calm.index)!.id;
      applyCommand(s, 0, { type: 'setFrontTargets', front: f.id, targets: [target] });
      expect(applyCommand(s, 0, { type: 'setFrontAttack', front: f.id, on: true })).toContain('战争');
    }
  });
});
