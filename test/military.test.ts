import { describe, expect, it } from 'vitest';
import { newWorld } from './load';
import { newGame } from '../src/sim/game';
import { applyCommand, refreshStats, stepDay } from '../src/sim/engine';
import { runAI } from '../src/sim/ai';
import { UNIT } from '../src/sim/defs';
import {
  armyHealth, atWar, canEnter, declareWar, etaDays, findPath, freshUnit, makePeace, occupationDays, peaceRefusal, warScore, zocBlocked, autoDepot, depots,
} from '../src/sim/military';
import type { Army, GameState } from '../src/sim/state';

const key = (s: GameState, k: string) => s.world.provinceByKey.get(k)!.id;
const U = (id: string) => UNIT[id].index;

/** A game with no starting armies, so each test places its own. */
function bare(player = 0) {
  const s = newGame(newWorld(), { player });
  s.armies = [];
  return s;
}

function place(s: GameState, owner: number, province: number, units: string[]): Army {
  const a: Army = {
    id: s.nextArmyId++, owner, name: `测试${s.nextArmyId}`, province, units: units.map((u) => freshUnit(U(u))),
    path: [], progress: 0, retreating: false, crossedRiver: false,
  };
  s.armies.push(a);
  return a;
}

describe('starting forces', () => {
  it('starts the Directorate–Syndicate war with armies on both sides', () => {
    const s = newGame(newWorld());
    const dir = s.world.factionIndex.get('directorate')!;
    const syn = s.world.factionIndex.get('syndicate')!;
    expect(atWar(s, dir, syn)).toBe(true);
    expect(atWar(s, dir, s.world.factionIndex.get('cascadia')!)).toBe(false);
    for (const f of s.factions) expect(s.armies.some((a) => a.owner === f.index), f.id).toBe(true);
    for (const a of s.armies) expect(s.world.controller[a.province]).toBe(a.owner);
  });
});

describe('movement', () => {
  it('walks to a neighbour in about the estimated time', () => {
    const s = bare();
    const pit = key(s, 'US-PA-01');
    const a = place(s, 0, pit, ['infantry', 'infantry']);
    const to = s.world.provinceById[pit]!.neighbors.find(([q]) => s.world.controller[q] === 0)![0];
    expect(applyCommand(s, 0, { type: 'moveArmy', army: a.id, to })).toBeNull();
    const eta = etaDays(s, a);
    expect(eta).toBeGreaterThan(1);
    let days = 0;
    while (a.province !== to && days < 100) {
      stepDay(s);
      days++;
    }
    expect(a.province).toBe(to);
    expect(Math.abs(days - eta)).toBeLessThanOrEqual(1.5);
  });

  it('may not enter neutral land', () => {
    const s = bare();
    const toronto = key(s, 'CA-ON-01');
    expect(canEnter(s, 0, toronto)).toBe(false);
    const a = place(s, 0, key(s, 'US-PA-01'), ['infantry']);
    expect(findPath(s, a, toronto)).toBeNull();
    expect(applyCommand(s, 0, { type: 'moveArmy', army: a.id, to: toronto })).toMatch(/通行权/);
  });
});

describe('combat and occupation', () => {
  it('the stronger army wins, the loser retreats, and the land is occupied', () => {
    const s = bare(0);
    const syn = s.world.factionIndex.get('syndicate')!;
    const toledo = s.world.map.provinces.find((p) => p.admin1 === 'US-OH' && p.neighbors.some(([q]) => s.world.owner[q] === syn))!;
    const target = toledo.neighbors.map(([q]) => q).find((q) => s.world.owner[q] === syn)!;
    const attacker = place(s, 0, toledo.id, Array(8).fill('infantry'));
    const defender = place(s, syn, target, ['militia', 'militia']);
    expect(applyCommand(s, 0, { type: 'moveArmy', army: attacker.id, to: target })).toBeNull();
    let sawBattle = false;
    let lowest = 1;
    for (let d = 0; d < 120 && s.world.controller[target] !== 0; d++) {
      stepDay(s);
      if (s.battles.some((b) => b.province === target)) sawBattle = true;
      lowest = Math.min(lowest, armyHealth(attacker).str);
    }
    expect(sawBattle).toBe(true);
    expect(s.world.controller[target]).toBe(0);
    expect(s.world.owner[target]).toBe(syn);
    const def = s.armies.find((a) => a.id === defender.id);
    if (def) expect(def.province).not.toBe(target);
    expect(lowest).toBeLessThan(1);
    expect(warScore(s, 0, syn)).toBeGreaterThan(0);
    // occupied land produces nothing for its owner
    refreshStats(s);
    expect(s.factions[syn].stats.provinces).toBe(19);
  });

  it('occupation takes longer for forts and capitals', () => {
    const s = bare();
    const det = key(s, 'US-MI-01');
    const plain = s.world.map.provinces.find((p) => p.terrain === 'plains' && s.world.dev[p.id] < 6 && s.world.capital[s.world.owner[p.id]] !== p.id)!;
    expect(occupationDays(s, det)).toBeGreaterThan(occupationDays(s, plain.id));
  });
});

describe('peace', () => {
  it('white peace hands back occupied land, ceding keeps it', () => {
    for (const terms of ['white', 'cede'] as const) {
      const s = bare();
      const syn = s.world.factionIndex.get('syndicate')!;
      const det = key(s, 'US-MI-01');
      s.world.controller[det] = 0;
      makePeace(s, 0, syn, terms);
      expect(atWar(s, 0, syn)).toBe(false);
      expect(s.world.owner[det]).toBe(terms === 'cede' ? 0 : syn);
      expect(s.world.controller[det]).toBe(s.world.owner[det]);
    }
  });

  it('the AI refuses to give up land it has not lost', () => {
    const s = bare();
    const syn = s.world.factionIndex.get('syndicate')!;
    s.day = 200;
    expect(peaceRefusal(s, syn, 0, 'cede')).toBeNull(); // nothing changes hands: no loss
    const chi = key(s, 'US-IL-01');
    s.world.controller[chi] = 0;
    expect(peaceRefusal(s, syn, 0, 'cede')).toMatch(/割让/);
  });
});

describe('production', () => {
  it('builds, pays for and deploys units at the depot nearest the front', () => {
    const s = bare(0);
    const f = s.factions[0];
    const at = autoDepot(s, 0);
    expect(depots(s, 0)).toContain(at);
    expect(applyCommand(s, 0, { type: 'produce', unit: U('infantry'), count: 2, deploy: -1 })).toBeNull();
    expect(applyCommand(s, 0, { type: 'produce', unit: U('mech'), count: 1, deploy: -1 })).toMatch(/外骨骼机甲/);
    // the first unit is paid for on its first day of work, then fed industry
    const credits = f.credits;
    stepDay(s);
    expect(f.credits).toBeCloseTo(credits + f.stats.income - UNIT.infantry.credits, 5);
    expect(f.production[0].progress).toBeCloseTo(Math.min(UNIT.infantry.industry, f.stats.industry), 5);
    for (let d = 0; d < 200 && f.production.length; d++) stepDay(s);
    expect(f.production.length).toBe(0);
    const here = s.armies.filter((a) => a.owner === 0 && a.province === at);
    expect(here.reduce((n, a) => n + a.units.length, 0)).toBe(2);
  });

  it('an order can pick its depot; a lost depot falls back to automatic', () => {
    const s = bare(0);
    const f = s.factions[0];
    const list = depots(s, 0);
    const far = list.find((p) => p !== autoDepot(s, 0) && p !== s.world.capital[0])!;
    expect(far).toBeDefined();
    expect(applyCommand(s, 0, { type: 'produce', unit: U('infantry'), count: 1, deploy: far })).toBeNull();
    // not a depot: refused
    const plain = s.world.map.provinces.find((p) => s.world.controller[p.id] === 0 && !list.includes(p.id))!;
    expect(applyCommand(s, 0, { type: 'setDeploy', uid: f.production[0].uid, province: plain.id })).toMatch(/军工厂/);
    for (let d = 0; d < 60 && f.production.length; d++) stepDay(s);
    expect(s.armies.some((a) => a.owner === 0 && a.province === far)).toBe(true);
  });

  it('an occupied capital halves industry', () => {
    const s = bare(0);
    refreshStats(s);
    const full = s.factions[0].stats.industry;
    s.world.controller[s.world.capital[0]] = s.world.factionIndex.get('syndicate')!;
    refreshStats(s);
    // half, and the capital's own factories no longer count
    expect(s.factions[0].stats.industry).toBeLessThanOrEqual(full * 0.5);
    expect(s.factions[0].stats.industry).toBeGreaterThan(full * 0.3);
    expect(depots(s, 0)).not.toContain(s.world.capital[0]);
  });
});

describe('full AI war', () => {
  it('runs two years deterministically with fighting', () => {
    const run = () => {
      const s = newGame(newWorld(), { seed: 11 });
      for (let d = 0; d < 730; d++) stepDay(s, runAI);
      return s;
    };
    const a = run();
    const b = run();
    expect(Array.from(a.world.controller)).toEqual(Array.from(b.world.controller));
    expect(a.armies.map((x) => x.province)).toEqual(b.armies.map((x) => x.province));
    expect(a.events.some((e) => e.kind === 'battle')).toBe(true);
    for (const f of a.factions) {
      expect(Number.isFinite(f.credits)).toBe(true);
    }
    for (const army of a.armies) for (const u of army.units) expect(u.str).toBeGreaterThan(0);
  });
});

describe('war and peace over time', () => {
  it('peace brings a truce, and pact allies join a defensive war', () => {
    const s = bare(0);
    const syn = s.world.factionIndex.get('syndicate')!;
    makePeace(s, 0, syn, 'white');
    expect(declareWar(s, 0, syn)).toMatch(/停战协定/);
    const cas = s.world.factionIndex.get('cascadia')!;
    const cha = s.world.factionIndex.get('charter')!;
    const com = s.world.factionIndex.get('compact')!;
    expect(declareWar(s, cha, cas)).toMatch(/互助条约/);
    expect(declareWar(s, 0, cas)).toBeNull();
    expect(atWar(s, 0, cha) && atWar(s, 0, com)).toBe(true);
  });

  it('a ceded capital moves, and a faction with no land disbands', () => {
    const s = bare(0);
    const syn = s.world.factionIndex.get('syndicate')!;
    const det = key(s, 'US-MI-01');
    s.world.controller[det] = 0;
    makePeace(s, 0, syn, 'cede');
    expect(s.world.owner[det]).toBe(0);
    expect(s.world.owner[s.world.capital[syn]]).toBe(syn);

    const t = bare(0);
    const coral = t.world.factionIndex.get('coral')!;
    place(t, coral, t.world.capital[coral], ['militia']);
    declareWar(t, 0, coral);
    for (const p of t.world.map.provinces) if (t.world.owner[p.id] === coral) t.world.controller[p.id] = 0;
    stepDay(t);
    expect(t.world.map.provinces.some((p) => t.world.owner[p.id] === coral)).toBe(false);
    expect(t.armies.some((a) => a.owner === coral)).toBe(false);
    expect(t.events.some((e) => e.kind === 'defeat' && e.faction === coral)).toBe(true);
  });

  it('a capitulation reports the provinces it really lost, even when it keeps enemy land', () => {
    const s = bare(0);
    const w = s.world;
    const syn = w.factionIndex.get('syndicate')!;
    const synLand = w.map.provinces.filter((p) => w.owner[p.id] === syn).map((p) => p.id);
    // the Directorate holds the Syndicate capital and all but 4 of its provinces...
    const kept = synLand.filter((p) => p !== w.capital[syn]).slice(0, 4);
    for (const p of synLand) if (!kept.includes(p)) w.controller[p] = 0;
    // ...while the Syndicate holds 15 Directorate provinces, more than it is about to cede
    const dirLand = w.map.provinces.filter((p) => w.owner[p.id] === 0 && p.id !== w.capital[0]).slice(0, 15).map((p) => p.id);
    for (const p of dirLand) w.controller[p] = syn;
    stepDay(s, () => {});
    const ev = s.events.find((e) => e.kind === 'defeat' && e.faction === syn);
    expect(ev).toBeDefined();
    const lost = synLand.filter((p) => w.owner[p] !== syn).length;
    const gained = dirLand.filter((p) => w.owner[p] === syn).length;
    const left = w.map.provinces.filter((p) => w.owner[p.id] === syn).length;
    expect(lost).toBeGreaterThan(0);
    expect(gained).toBeGreaterThan(lost); // the old text printed own − left, a negative number here
    expect(left).toBe(synLand.length - lost + gained);
    expect(ev!.text).toBe(`五大湖工团投降：向合众国执政府割让 ${lost} 个省份，按控制线得到 ${gained} 个，现有 ${left} 个`);
    expect(ev!.text).not.toMatch(/-\d|−\d/);
  });

  it('a plain capitulation still says how many provinces are left', () => {
    const s = bare(0);
    const w = s.world;
    const syn = w.factionIndex.get('syndicate')!;
    const synLand = w.map.provinces.filter((p) => w.owner[p.id] === syn).map((p) => p.id);
    const kept = synLand.filter((p) => p !== w.capital[syn]).slice(0, 4);
    for (const p of synLand) if (!kept.includes(p)) w.controller[p] = 0;
    stepDay(s, () => {});
    const ev = s.events.find((e) => e.kind === 'defeat' && e.faction === syn);
    const lost = synLand.filter((p) => w.owner[p] !== syn).length;
    const left = synLand.length - lost;
    expect(lost).toBeGreaterThan(0);
    expect(ev?.text).toBe(`五大湖工团投降：向合众国执政府割让 ${lost} 个省份，剩下 ${left} 个`);
  });

  it('the AI keeps starting wars after the opening war ends', () => {
    const s = newGame(newWorld(), { seed: 3 });
    // the event log is capped, so collect declarations as they happen
    const seen = new Set<object>();
    for (let d = 0; d < 365 * 3; d++) {
      stepDay(s, runAI);
      for (const e of s.events) if (e.kind === 'war' && e.text.endsWith('宣战') && e.day > 0) seen.add(e);
    }
    const declared = [...seen];
    expect(declared.length).toBeGreaterThan(0);
    // the AI does not freeze afterwards: armies keep moving at some point in the next two years
    let moved = false;
    for (let d = 0; d < 730 && !moved; d++) {
      const before = new Map(s.armies.map((a) => [a.id, a.province]));
      stepDay(s, runAI);
      moved = s.armies.some((a) => before.has(a.id) && before.get(a.id) !== a.province);
    }
    expect(moved).toBe(true);
  });
});

describe('zone of control', () => {
  /** a Directorate province A next to two Syndicate provinces H and B that touch each other */
  function triangle(s: GameState, dir: number, syn: number) {
    const w = s.world;
    const adj = (x: number, y: number) => w.provinceById[x]!.neighbors.some(([q]) => q === y);
    for (const a of w.map.provinces) {
      if (w.controller[a.id] !== dir) continue;
      const near = a.neighbors.map(([q]) => q).filter((q) => w.controller[q] === syn);
      for (const h of near) for (const b of near) if (h !== b && adj(h, b)) return { a: a.id, h, b };
    }
    throw new Error('no triangle');
  }

  it('a defending army blocks slipping past it, but can itself be attacked', () => {
    const s = bare();
    const dir = s.world.factionIndex.get('directorate')!;
    const syn = s.world.factionIndex.get('syndicate')!;
    const { a, h, b } = triangle(s, dir, syn);
    const raider = place(s, dir, a, ['infantry']);
    expect(zocBlocked(s, dir, a, b)).toBe(false);
    place(s, syn, h, ['infantry']);
    expect(zocBlocked(s, dir, a, b)).toBe(true);
    expect(zocBlocked(s, dir, a, h)).toBe(false);
    // the order is refused or routed around; a forced walk stops at the border
    raider.path = [b];
    stepDay(s, () => {});
    expect(raider.path).toEqual([]);
    expect(raider.province).toBe(a);
  });

  it('open land falls in a few days, forts and capitals take longer', () => {
    const s = bare();
    const plain = s.world.map.provinces.find((p) => p.terrain === 'plains' && s.world.dev[p.id] < 6 && s.world.capital[s.world.owner[p.id]] !== p.id)!;
    expect(occupationDays(s, plain.id)).toBeLessThanOrEqual(6);
  });
});