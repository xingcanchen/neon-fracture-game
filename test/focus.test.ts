import { describe, expect, it } from 'vitest';
import { factions, newWorld } from './load';
import { newGame } from '../src/sim/game';
import { applyCommand, stepDay } from '../src/sim/engine';
import { FOCUSES, focusBlocker, focusById } from '../src/sim/focus';
import { EVENTS, EVENT_DAYS, eventEligible, fireEvent } from '../src/sim/events';
import { applyFx, fxErrors, parseFx } from '../src/sim/effects';
import { restoreGame, saveGame } from '../src/sim/save';
import { BUILDING, NB } from '../src/sim/defs';
import { levelById } from '../src/sim/levels';
import { runAI } from '../src/sim/ai';

const ids = factions.map((f) => f.id);
const F = Object.fromEntries(ids.map((id, i) => [id, i])) as Record<string, number>;
const focus = (id: string) => focusById(id)!.index;
const event = (id: string) => EVENTS.find((e) => e.id === id)!;

describe('focus and event data', () => {
  it('every focus is well formed: 12 generic nodes, 4 per faction', () => {
    expect(FOCUSES.filter((d) => !d.faction).length).toBe(12);
    for (const id of ids) expect(FOCUSES.filter((d) => d.faction === id).length, id).toBe(4);
    expect(new Set(FOCUSES.map((d) => d.id)).size).toBe(FOCUSES.length);
    for (const d of FOCUSES) {
      expect(fxErrors(d.effects, ids), d.id).toEqual([]);
      expect(d.effects.length, d.id).toBeGreaterThan(0);
      for (const r of d.requires.flatMap((x) => x.split('|'))) expect(focusById(r)?.faction, `${d.id} needs ${r}`).toBe(d.faction);
      // exclusivity goes both ways
      for (const x of d.exclusive) expect(focusById(x)?.exclusive, `${d.id} / ${x}`).toContain(d.id);
    }
  });

  it('every event is well formed', () => {
    expect(EVENTS.length).toBeGreaterThanOrEqual(25);
    expect(new Set(EVENTS.map((e) => e.id)).size).toBe(EVENTS.length);
    for (const e of EVENTS) {
      expect(e.options.length, e.id).toBeGreaterThanOrEqual(2);
      expect(e.options.length, e.id).toBeLessThanOrEqual(3);
      expect(e.chance, e.id).toBeGreaterThan(0);
      for (const f of e.factions) expect(ids, e.id).toContain(f);
      for (const o of e.options) expect(fxErrors(o.effects, ids), `${e.id}: ${o.text}`).toEqual([]);
      if (e.when.focus) expect(focusById(e.when.focus), e.id).toBeDefined();
    }
  });

  it('parses timed, targeted and instant effects', () => {
    expect(parseFx('prod:-0.1@60;build:mil:3;money:500')).toEqual([
      { key: 'prod', value: -0.1, days: 60 },
      { key: 'build', target: 'mil', value: 3 },
      { key: 'money', value: 500 },
    ]);
    expect(fxErrors(parseFx('build:castle:1;money:5@10'), ids).length).toBe(2);
  });
});

describe('national focuses', () => {
  it('takes 35 days, applies its effects, and opens the next node', () => {
    const s = newGame(newWorld(), { player: F.syndicate });
    const f = s.factions[F.syndicate];
    expect(focusBlocker(s, f, focus('syn_militia'))).toMatch(/需要/);
    expect(focusBlocker(s, f, focus('dir_mobilize'))).toBe('不是本国国策');
    expect(applyCommand(s, F.syndicate, { type: 'startFocus', focus: focus('syn_councils') })).toBeNull();
    for (let d = 0; d < 34; d++) stepDay(s);
    expect(f.mods.prod ?? 0).toBe(0);
    stepDay(s);
    expect(f.mods.prod).toBeCloseTo(0.1);
    expect(f.focus).toBeNull();
    expect(focusBlocker(s, f, focus('syn_militia'))).toBeNull();
  });

  it('a mutually exclusive branch locks the other; the capstone takes either', () => {
    const s = newGame(newWorld(), { player: F.syndicate });
    const f = s.factions[F.syndicate];
    f.focusDone.push(focus('syn_councils'));
    const armies = s.armies.filter((a) => a.owner === F.syndicate).length;
    applyCommand(s, F.syndicate, { type: 'startFocus', focus: focus('syn_militia') });
    expect(focusBlocker(s, f, focus('syn_assembly'))).toMatch(/互斥/);
    for (let d = 0; d < 35; d++) stepDay(s);
    expect(focusBlocker(s, f, focus('syn_assembly'))).toMatch(/互斥/);
    expect(focusBlocker(s, f, focus('syn_arsenal'))).toBeNull();
    // the militia came with it
    expect(s.armies.filter((a) => a.owner === F.syndicate).length).toBe(armies + 1);
  });

  it('switching focus drops the progress', () => {
    const s = newGame(newWorld(), { player: F.cascadia });
    applyCommand(s, F.cascadia, { type: 'startFocus', focus: focus('g_budget') });
    for (let d = 0; d < 20; d++) stepDay(s);
    applyCommand(s, F.cascadia, { type: 'startFocus', focus: focus('g_mobilize') });
    expect(s.factions[F.cascadia].focus).toEqual({ focus: focus('g_mobilize'), days: 0 });
  });

  it('free buildings go into free slots, forts to the border first', () => {
    const s = newGame(newWorld(), { player: F.quebec });
    const w = s.world;
    const total = (b: string) => w.map.provinces.reduce((a, p) => a + (w.owner[p.id] === F.quebec ? s.buildings[p.id * NB + BUILDING[b].index] : 0), 0);
    const mil = total('mil'), fort = total('fort');
    applyFx(s, F.quebec, parseFx('build:mil:2;build:fort:3'));
    expect(total('mil')).toBe(mil + 2);
    expect(total('fort')).toBe(fort + 3);
  });

  it('timed modifiers run out', () => {
    const s = newGame(newWorld(), { player: F.mexico });
    const f = s.factions[F.mexico];
    applyFx(s, F.mexico, parseFx('prod:-0.1@10;credits:0.05'));
    expect(f.mods.prod).toBeCloseTo(-0.1);
    for (let d = 0; d < 10; d++) stepDay(s);
    expect(f.mods.prod).toBeCloseTo(0);
    expect(f.mods.credits).toBeCloseTo(0.05);
  });

  it('the AI works through its tree', () => {
    const s = newGame(newWorld(), { seed: 5 });
    for (let d = 0; d < 365; d++) stepDay(s, runAI);
    for (const f of s.factions) if (f.alive) expect(f.focusDone.length, f.id).toBeGreaterThanOrEqual(8);
  });

  it('campaign levels have no focuses or events', () => {
    const s = newGame(newWorld(), { campaign: levelById('detroit') });
    const f = s.factions[s.player];
    expect(focusBlocker(s, f, focus('g_budget'))).toMatch(/战役/);
    for (let d = 0; d < 70; d++) stepDay(s);
    expect(s.pendingEvents.length).toBe(0);
  });
});

describe('events', () => {
  it('the player chooses; an unanswered event takes the first option', () => {
    const s = newGame(newWorld(), { player: F.gulf });
    const f = s.factions[F.gulf];
    const before = f.credits;
    fireEvent(s, f, event('war_bonds'));
    expect(s.pendingEvents.length).toBe(1);
    const p = s.pendingEvents[0];
    expect(applyCommand(s, F.gulf, { type: 'chooseEvent', id: p.id, option: 5 })).toMatch(/选项/);
    expect(applyCommand(s, F.gulf, { type: 'chooseEvent', id: p.id, option: 1 })).toBeNull();
    expect(s.pendingEvents.length).toBe(0);
    // 'do not borrow' leaves the treasury alone apart from a day's income
    expect(Math.abs(f.credits - before)).toBeLessThan(50);

    fireEvent(s, f, event('war_bonds'));
    const c0 = f.credits;
    for (let d = 0; d < EVENT_DAYS; d++) stepDay(s);
    expect(s.pendingEvents.length).toBe(0);
    expect(f.credits - c0).toBeGreaterThan(700);
  });

  it('conditions, once-only events and cooldowns', () => {
    const s = newGame(newWorld(), { player: F.directorate });
    const dir = s.factions[F.directorate];
    const syn = s.factions[F.syndicate];
    // the opening war is on
    expect(eventEligible(s, dir, event('war_bonds'))).toBe(true);
    expect(eventEligible(s, dir, event('boom'))).toBe(false);
    expect(eventEligible(s, syn, event('reforging'))).toBe(false);
    expect(eventEligible(s, dir, event('reforging'))).toBe(true);
    fireEvent(s, dir, event('reforging'));
    expect(eventEligible(s, dir, event('reforging'))).toBe(false);
    fireEvent(s, syn, event('war_bonds'));
    expect(eventEligible(s, syn, event('war_bonds'))).toBe(false);
    s.day += 366;
    expect(eventEligible(s, syn, event('war_bonds'))).toBe(true);
  });

  it('the opening events fire in the first month', () => {
    const s = newGame(newWorld(), { player: F.directorate });
    for (let d = 0; d < 32; d++) stepDay(s);
    expect(s.pendingEvents.map((p) => EVENTS[p.event].id)).toContain('reforging');
    expect(s.factions[F.cascadia].eventSeen.free_accord).toBeDefined();
  });

  it('focus, timed modifiers and pending events survive a save', () => {
    const s = newGame(newWorld(), { player: F.charter });
    const f = s.factions[F.charter];
    applyCommand(s, F.charter, { type: 'startFocus', focus: focus('cha_rationing') });
    applyFx(s, F.charter, parseFx('prod:-0.1@50'));
    fireEvent(s, f, event('ransomware'));
    for (let d = 0; d < 10; d++) stepDay(s);
    const t = restoreGame(structuredClone(saveGame(s, { id: 't', name: 't' })), newWorld());
    const g = t.factions[F.charter];
    expect(g.focus).toEqual(f.focus);
    expect(g.timed).toEqual(f.timed);
    expect(t.pendingEvents).toEqual(s.pendingEvents);
    expect(t.flavor).toEqual(s.flavor);
  });
});
