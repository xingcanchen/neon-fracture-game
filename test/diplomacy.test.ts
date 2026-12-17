import { describe, expect, it } from 'vitest';
import { factions, newWorld } from './load';
import { newGame } from '../src/sim/game';
import { applyCommand, refreshStats, stepDay } from '../src/sim/engine';
import { atWar, makePeace, setWar } from '../src/sim/military';
import {
  ALLY_DAYS, GIFT_RELATION, INFAMY_THREAT, allyDays, evaluatePact, factionDistance, giftCost, hasPact, relation, setPact, subsidyCost,
} from '../src/sim/diplomacy';

const F = Object.fromEntries(factions.map((f, i) => [f.id, i])) as Record<string, number>;

/** No wars, no pacts, neutral relations; the player is `player`. */
function calm(player: number) {
  const s = newGame(newWorld(), { player });
  for (const f of s.factions) for (const g of s.factions) if (f.index < g.index && atWar(s, f.index, g.index)) makePeace(s, f.index, g.index, 'white');
  s.pact.fill(0);
  s.rel.fill(0);
  s.truce.fill(0);
  refreshStats(s);
  return s;
}

describe('alliance terms (GDD 12.2)', () => {
  it('the opening alliances run three years; new ones five', () => {
    const s = newGame(newWorld(), { player: F.mexico });
    expect(allyDays(s, F.cascadia, F.charter)).toBe(1095);
    const t = calm(F.mexico);
    setPact(t, F.canada, F.quebec, 'alliance', true);
    expect(allyDays(t, F.canada, F.quebec)).toBe(ALLY_DAYS);
  });

  it('at the end of the term two AIs renew only if both still want it', () => {
    for (const rel of [-40, 90]) {
      const s = calm(F.mexico);
      const n = s.factions.length;
      setPact(s, F.canada, F.quebec, 'alliance', true, 20);
      setPact(s, F.canada, F.quebec, 'access', true);
      s.rel[F.canada * n + F.quebec] = s.rel[F.quebec * n + F.canada] = rel;
      for (let d = 0; d < 40; d++) stepDay(s);
      expect(hasPact(s, F.canada, F.quebec, 'alliance'), `relation ${rel}`).toBe(rel > 0);
      expect(hasPact(s, F.canada, F.quebec, 'access')).toBe(rel > 0);
      if (rel > 0) expect(allyDays(s, F.canada, F.quebec)).toBeGreaterThan(ALLY_DAYS - 40);
    }
  });

  it('the player is told when an alliance runs out', () => {
    const s = calm(F.mexico);
    setPact(s, F.mexico, F.gulf, 'alliance', true, 20);
    for (let d = 0; d < 40; d++) stepDay(s);
    expect(hasPact(s, F.mexico, F.gulf, 'alliance')).toBe(false);
    expect(s.events.some((e) => e.faction === F.mexico && e.alert && /到期/.test(e.text))).toBe(true);
  });

  it('an AI with two allies takes no third', () => {
    const s = calm(F.mexico);
    setPact(s, F.gulf, F.coral, 'alliance', true);
    setPact(s, F.gulf, F.lonestar, 'alliance', true);
    expect(evaluatePact(s, F.plains, F.gulf, 'alliance').reasons.some((r) => r.text === '盟约已满')).toBe(true);
  });
});

describe('money diplomacy', () => {
  it('a gift buys relations, once every 60 days', () => {
    const s = calm(F.mexico);
    const me = s.factions[F.mexico];
    me.credits = 5000;
    const cost = giftCost(s, F.canada);
    expect(cost).toBeGreaterThanOrEqual(100);
    expect(applyCommand(s, F.mexico, { type: 'gift', target: F.canada })).toBeNull();
    expect(relation(s, F.mexico, F.canada)).toBe(GIFT_RELATION);
    expect(me.credits).toBe(5000 - cost);
    expect(applyCommand(s, F.mexico, { type: 'gift', target: F.canada })).toMatch(/天后/);
    setWar(s, F.mexico, F.gulf, true);
    expect(applyCommand(s, F.mexico, { type: 'gift', target: F.gulf })).toMatch(/交战/);
  });

  it('a subsidised one-year alliance wins over a distant court that would turn down a full one', () => {
    const s = calm(F.mexico);
    const me = s.factions[F.mexico];
    me.credits = 5000;
    me.infamy = 20;
    expect(factionDistance(s, F.mexico, F.quebec)).toBe(3);
    const full = evaluatePact(s, F.mexico, F.quebec, 'alliance');
    const temp = evaluatePact(s, F.mexico, F.quebec, 'alliance', true);
    expect(temp.score).toBeGreaterThan(full.score);
    expect(temp.score).toBeGreaterThan(0);
    const pay = subsidyCost(s, F.quebec);
    const theirs = s.factions[F.quebec].credits;
    expect(applyCommand(s, F.mexico, { type: 'proposePact', target: F.quebec, kind: 'alliance', temp: true })).toBeNull();
    expect(allyDays(s, F.mexico, F.quebec)).toBe(365);
    expect(me.credits).toBe(5000 - pay);
    expect(s.factions[F.quebec].credits).toBe(theirs + pay);
  });

  it('the promise of spoils: a common enemy on their border', () => {
    const s = calm(F.mexico);
    s.factions[F.mexico].credits = 5000;
    setWar(s, F.mexico, F.lonestar, true);
    s.rel[F.gulf * s.factions.length + F.lonestar] = s.rel[F.lonestar * s.factions.length + F.gulf] = -20;
    const v = evaluatePact(s, F.mexico, F.gulf, 'alliance', true);
    expect(v.reasons.some((r) => r.text.startsWith('一起瓜分'))).toBe(true);
  });

  it('public relations trade money for infamy', () => {
    const s = calm(F.mexico);
    const me = s.factions[F.mexico];
    me.credits = 1000;
    expect(applyCommand(s, F.mexico, { type: 'publicRelations' })).toMatch(/侵略度/);
    me.infamy = 12;
    expect(applyCommand(s, F.mexico, { type: 'publicRelations' })).toBeNull();
    expect(me.infamy).toBe(7);
    expect(me.credits).toBe(700);
    expect(applyCommand(s, F.mexico, { type: 'publicRelations' })).toMatch(/天后/);
  });
});

describe('conquest and distance', () => {
  it('infamy weighs on neighbours fully and on far-off factions much less', () => {
    const s = calm(F.mexico);
    s.factions[F.mexico].infamy = INFAMY_THREAT * 2;
    const hit = (to: number) => evaluatePact(s, F.mexico, to, 'nap').reasons.find((r) => r.text.startsWith('你的侵略扩张'))!.value;
    expect(factionDistance(s, F.mexico, F.lonestar)).toBe(1);
    expect(factionDistance(s, F.mexico, F.quebec)).toBe(3);
    expect(hit(F.quebec)).toBeGreaterThan(hit(F.lonestar) * 0.5);
    expect(hit(F.lonestar)).toBe(-30);
  });

  it('an unprovoked war mostly upsets the victim’s neighbours', () => {
    const s = calm(F.mexico);
    applyCommand(s, F.mexico, { type: 'declareWar', target: F.lonestar });
    // Lone Star borders the Gulf, not Quebec
    expect(relation(s, F.mexico, F.gulf)).toBe(-10);
    expect(relation(s, F.mexico, F.quebec)).toBe(-3);
  });
});
