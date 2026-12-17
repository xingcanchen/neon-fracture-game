import { describe, expect, it } from 'vitest';
import { newWorld } from './load';
import { createGameState, slotCount, slotsUsed } from '../src/sim/state';
import { applyCommand, buildBlocker, computeStats, dateString, refreshStats, stepDay, techCost } from '../src/sim/engine';
import { runAI } from '../src/sim/ai';
import { BUILDING, BUILDINGS, NB, TECH, TECHS, describeEffect } from '../src/sim/defs';
import { parseCSV } from '../src/sim/csv';

const run = (days: number, seed = 2071, player = -1) => {
  const s = createGameState(newWorld(), { seed, player });
  for (let d = 0; d < days; d++) stepDay(s, runAI);
  return s;
};

describe('data tables', () => {
  it('parses quoted CSV fields', () => {
    expect(parseCSV('a,b\n"x, y","say ""hi"""\n')).toEqual([{ a: 'x, y', b: 'say "hi"' }]);
  });

  it('has consistent buildings and techs', () => {
    expect(BUILDINGS.length).toBe(12);
    expect(TECHS.length).toBe(40);
    for (const b of BUILDINGS) {
      expect(b.cost, b.id).toBeGreaterThan(0);
      expect(b.days, b.id).toBeGreaterThan(0);
      if (b.requires_tech) expect(TECH[b.requires_tech], b.id).toBeDefined();
    }
    // every tech is reachable: resolve the tree in passes
    const done = new Set<string>();
    for (let pass = 0; pass < TECHS.length; pass++) {
      for (const t of TECHS) if (t.requires.every((r) => done.has(r))) done.add(t.id);
    }
    expect(done.size).toBe(TECHS.length);
    for (const t of TECHS) {
      for (const r of t.requires) {
        expect(TECH[r], `${t.id} requires ${r}`).toBeDefined();
        expect(TECH[r].tier, `${t.id} requires ${r}`).toBeLessThanOrEqual(t.tier);
      }
      for (const e of t.effects) {
        if (e.key === 'unlock') expect(BUILDING[e.target!], t.id).toBeDefined();
        expect(describeEffect(e)).not.toMatch(/undefined|NaN/);
      }
    }
  });
});

describe('2071 economy', () => {
  it('starts every faction with a workable economy', () => {
    const s = createGameState(newWorld());
    refreshStats(s);
    for (const f of s.factions) {
      const st = f.stats;
      expect(st.provinces, f.id).toBeGreaterThan(0);
      expect(st.powerEff, `${f.id} power`).toBeGreaterThan(0.85);
      expect(st.waterEff, `${f.id} water`).toBeGreaterThan(0.7);
      expect(st.income, `${f.id} income`).toBeGreaterThan(0);
      expect(st.civ, `${f.id} civ`).toBeGreaterThan(0);
      expect(st.slotsFree, `${f.id} free slots`).toBeGreaterThan(0);
    }
    // seeded buildings never exceed the slots
    for (const p of s.world.map.provinces) expect(slotsUsed(s, p.id)).toBeLessThanOrEqual(slotCount(s, p.id));
  });

  it('runs five years with the AI without breaking', () => {
    const s = run(365 * 5);
    expect(dateString(s.day)).toBe('2076-02-28');
    for (const f of s.factions) {
      for (const [k, v] of Object.entries(f.stats)) expect(Number.isFinite(v), `${f.id}.${k}`).toBe(true);
      expect(Number.isFinite(f.credits)).toBe(true);
      // a short dip below zero is fine, being stuck in debt is not
      expect(f.credits, f.id).toBeGreaterThan(-300);
      if (f.credits < 0) expect(f.stats.income, `${f.id} pays its debt`).toBeGreaterThan(0);
      // factions that survive the wars in decent shape keep researching
      const held = s.world.map.provinces.filter((p) => s.world.owner[p.id] === f.index).length;
      if (held >= 5) expect(f.techs.reduce((a, b) => a + b, 0), `${f.id} techs`).toBeGreaterThanOrEqual(5);
    }
    let added = 0;
    for (let i = 0; i < s.buildings.length; i++) added += s.buildings[i] - s.baseBuildings[i];
    expect(added).toBeGreaterThan(300);
    // development follows the new buildings, and can reach the arcology tier eventually
    const devs = s.world.map.provinces.map((p) => s.world.dev[p.id]);
    expect(Math.max(...devs)).toBeGreaterThan(8.5);
  });

  it('is deterministic for the same seed', () => {
    const a = run(400, 7);
    const b = run(400, 7);
    expect(Array.from(a.buildings)).toEqual(Array.from(b.buildings));
    expect(a.factions.map((f) => f.credits)).toEqual(b.factions.map((f) => f.credits));
    const c = run(400, 8);
    expect(Array.from(c.buildings)).not.toEqual(Array.from(a.buildings));
  });
});

describe('commands', () => {
  it('builds what the player queues and charges for it', () => {
    const s = createGameState(newWorld(), { player: 0 });
    refreshStats(s);
    const f = s.factions[0];
    const pid = s.world.capital[0];
    const solar = BUILDING.solar.index;
    expect(buildBlocker(s, f, pid, solar)).toBeNull();
    const before = s.buildings[pid * NB + solar];
    const credits = f.credits;
    expect(applyCommand(s, 0, { type: 'build', province: pid, building: solar })).toBeNull();
    for (let d = 0; d < BUILDING.solar.days + 2; d++) stepDay(s, runAI);
    expect(s.buildings[pid * NB + solar]).toBe(before + 1);
    expect(f.credits).toBeLessThan(credits + f.stats.income * (BUILDING.solar.days + 2));
  });

  it('rejects buildings that break the rules', () => {
    const s = createGameState(newWorld(), { player: 0 });
    const f = s.factions[0];
    const pittsburgh = s.world.provinceByKey.get('US-PA-01')!.id;
    const detroit = s.world.provinceByKey.get('US-MI-01')!.id;
    expect(buildBlocker(s, f, detroit, BUILDING.civ.index)).toBe('不是本国省份');
    expect(buildBlocker(s, f, pittsburgh, BUILDING.fusion.index)).toMatch(/聚变点火/);
    // fill a province's slots, then the next one is refused
    for (let i = 0; i < 20; i++) applyCommand(s, 0, { type: 'build', province: pittsburgh, building: BUILDING.civ.index });
    expect(buildBlocker(s, f, pittsburgh, BUILDING.civ.index)).toBe('建筑槽已满');
  });

  it('researches techs and applies their effects', () => {
    const s = createGameState(newWorld(), { player: 1 });
    const f = s.factions[1];
    const t = TECH.automation_1.index;
    expect(applyCommand(s, 1, { type: 'research', tech: TECH.automation_2.index })).toMatch(/需要/);
    expect(applyCommand(s, 1, { type: 'research', tech: t })).toBeNull();
    let days = 0;
    while (!f.techs[t] && days < 2000) {
      stepDay(s);
      days++;
    }
    expect(f.techs[t]).toBe(1);
    expect(days).toBeGreaterThan(20);
    expect(f.mods.build_speed).toBeCloseTo(0.1);
    expect(computeStats(s, f).buildPoints).toBeGreaterThan(0);
    expect(techCost(s, TECH.nanofab.index)).toBeGreaterThan(techCost(s, t));
  });

  it('repairs grayout provinces with grid hardening', () => {
    const s = createGameState(newWorld(), { player: 0 });
    const f = s.factions[0];
    const wv = s.world.provinceByKey.get('US-WV-01')!.id;
    expect(s.world.grayout[wv]).toBe(1);
    const dev = s.world.dev[wv];
    f.techs[TECH.efficient_pv.index] = 1;
    f.techProgress[TECH.grid_hardening.index] = 1e9;
    applyCommand(s, 0, { type: 'research', tech: TECH.grid_hardening.index });
    stepDay(s);
    expect(s.world.grayout[wv]).toBe(0);
    expect(s.world.dev[wv]).toBeCloseTo(dev + 3);
    expect(s.res.grid[wv]).toBeGreaterThan(0);
  });
});
