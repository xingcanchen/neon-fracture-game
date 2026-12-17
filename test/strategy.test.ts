import { describe, expect, it } from 'vitest';
import { newWorld } from './load';
import { newGame } from '../src/sim/game';
import { applyCommand, stepDay } from '../src/sim/engine';
import { runAI } from '../src/sim/ai';
import { CONTRACT, CYBER_OP, UNIT } from '../src/sim/defs';
import { canEnter, declareBlocker, declareWar, freshUnit, armyHealth } from '../src/sim/military';
import { claims, evaluatePact, hasPact, relation } from '../src/sim/diplomacy';
import { influence, lobbyingCorps } from '../src/sim/corps';
import type { Army, GameState } from '../src/sim/state';

const F = { directorate: 0, syndicate: 1, cascadia: 2, charter: 3, lonestar: 4, compact: 5, mexico: 6, canada: 7, quebec: 8, plains: 9, gulf: 10, coral: 11 };
const key = (s: GameState, k: string) => s.world.provinceByKey.get(k)!.id;

function days(s: GameState, n: number) {
  for (let i = 0; i < n; i++) stepDay(s, runAI);
}

function place(s: GameState, owner: number, province: number, units: string[]): Army {
  const a: Army = {
    id: s.nextArmyId++, owner, name: 'test', province, units: units.map((u) => freshUnit(UNIT[u].index)),
    path: [], progress: 0, retreating: false, crossedRiver: false,
  };
  s.armies.push(a);
  return a;
}

describe('diplomacy', () => {
  it('starts with the scenario pact and starting-war hostility', () => {
    const s = newGame(newWorld(), { player: F.lonestar });
    expect(hasPact(s, F.cascadia, F.charter, 'alliance')).toBe(true);
    expect(hasPact(s, F.cascadia, F.charter, 'access')).toBe(true);
    expect(relation(s, F.cascadia, F.charter)).toBeGreaterThan(40);
    expect(relation(s, F.directorate, F.syndicate)).toBeLessThan(-40);
  });

  it('a non-aggression pact blocks war until it is torn up, which costs stability and relations', () => {
    const s = newGame(newWorld(), { player: F.mexico });
    // Mexico offers Lone Star a pact; force a yes by making them friends first
    s.rel[F.mexico * 12 + F.lonestar] = s.rel[F.lonestar * 12 + F.mexico] = 80;
    expect(evaluatePact(s, F.mexico, F.lonestar, 'nap').score).toBeGreaterThan(0);
    expect(applyCommand(s, F.mexico, { type: 'proposePact', target: F.lonestar, kind: 'nap' })).toBeNull();
    expect(hasPact(s, F.mexico, F.lonestar, 'nap')).toBe(true);
    expect(declareBlocker(s, F.mexico, F.lonestar)).toMatch(/互不侵犯/);
    const stab = s.factions[F.mexico].stability;
    expect(applyCommand(s, F.mexico, { type: 'cancelPact', target: F.lonestar, kind: 'nap' })).toBeNull();
    expect(s.factions[F.mexico].stability).toBe(stab - 5);
    expect(relation(s, F.mexico, F.lonestar)).toBeLessThanOrEqual(50);
    expect(declareBlocker(s, F.mexico, F.lonestar)).toBeNull();
  });

  it('a refusal names the main reason', () => {
    const s = newGame(newWorld(), { player: F.mexico });
    s.rel[F.mexico * 12 + F.lonestar] = s.rel[F.lonestar * 12 + F.mexico] = -80;
    expect(applyCommand(s, F.mexico, { type: 'proposePact', target: F.lonestar, kind: 'alliance' })).toMatch(/^对方拒绝（合计 -?\d+）：双方关系/);
  });

  it('AI offers to the player wait for an answer', () => {
    const s = newGame(newWorld(), { player: F.mexico });
    s.rel[F.lonestar * 12 + F.mexico] = s.rel[F.mexico * 12 + F.lonestar] = 50;
    applyCommand(s, F.lonestar, { type: 'proposePact', target: F.mexico, kind: 'nap' });
    expect(s.proposals).toHaveLength(1);
    expect(hasPact(s, F.lonestar, F.mexico, 'nap')).toBe(false);
    expect(applyCommand(s, F.mexico, { type: 'answerProposal', id: s.proposals[0].id, accept: true })).toBeNull();
    expect(hasPact(s, F.lonestar, F.mexico, 'nap')).toBe(true);
    expect(s.proposals).toHaveLength(0);
  });

  it('military access lets armies walk through the other side', () => {
    const s = newGame(newWorld(), { player: F.mexico });
    const tx = key(s, 'US-TX-01');
    expect(canEnter(s, F.mexico, tx)).toBe(false);
    s.rel[F.mexico * 12 + F.lonestar] = s.rel[F.lonestar * 12 + F.mexico] = 100;
    s.pact[F.mexico * 12 + F.lonestar] = s.pact[F.lonestar * 12 + F.mexico] = 1; // allies first
    expect(applyCommand(s, F.mexico, { type: 'proposePact', target: F.lonestar, kind: 'access' })).toBeNull();
    expect(canEnter(s, F.mexico, tx)).toBe(true);
  });

  it('retaking lost land is a justified war', () => {
    const s = newGame(newWorld(), { player: -1 });
    // the Syndicate lost Toledo-like land: hand one of its provinces to the Directorate
    const gr = key(s, 'US-MI-02');
    s.world.owner[gr] = s.world.controller[gr] = F.directorate;
    s.truce.fill(0);
    s.war.fill(0);
    expect(claims(s, F.syndicate, F.directorate)).toBe(1);
    const stab = s.factions[F.syndicate].stability;
    expect(declareWar(s, F.syndicate, F.directorate)).toBeNull();
    expect(s.factions[F.syndicate].stability).toBe(stab);
  });
});

describe('corporate contracts', () => {
  it('the Syndicate may not sign anything', () => {
    const s = newGame(newWorld(), { player: F.syndicate });
    expect(applyCommand(s, F.syndicate, { type: 'signContract', contract: CONTRACT.war_loan.index })).toMatch(/工团/);
  });

  it('a war loan pays now and is repaid with interest', () => {
    const s = newGame(newWorld(), { player: F.mexico });
    const f = s.factions[F.mexico];
    const pac = s.world.corpIndex.get('pacifica')!;
    const inf = influence(s, F.mexico, pac);
    const before = f.credits;
    expect(applyCommand(s, F.mexico, { type: 'signContract', contract: CONTRACT.war_loan.index })).toBeNull();
    expect(f.credits).toBe(before + 1000);
    expect(influence(s, F.mexico, pac)).toBe(inf + 10);
    expect(applyCommand(s, F.mexico, { type: 'signContract', contract: CONTRACT.war_loan.index })).toMatch(/还在执行/);
    // run to the month the loan ends and check the repayment shows up as an event
    days(s, 18 * 31);
    expect(f.contracts.some((c) => c.contract === CONTRACT.war_loan.index)).toBe(false);
    expect(s.events.some((e) => e.faction === F.mexico && e.text.includes('偿还 1400'))).toBe(true);
  });

  it('a charter contract hands over a province; mercenaries leave when it ends', () => {
    const s = newGame(newWorld(), { player: F.mexico });
    const f = s.factions[F.mexico];
    const charters = () => s.world.map.provinces.filter((p) => s.world.owner[p.id] === F.mexico && s.world.charter[p.id] >= 0).length;
    const n = charters();
    expect(applyCommand(s, F.mexico, { type: 'signContract', contract: CONTRACT.energy_charter.index })).toBeNull();
    expect(charters()).toBe(n + 1);
    expect(f.mods.flat_power).toBe(20);
    const armies = s.armies.filter((a) => a.owner === F.mexico).length;
    expect(applyCommand(s, F.mexico, { type: 'signContract', contract: CONTRACT.mercenaries.index })).toBeNull();
    const merc = f.contracts.find((c) => c.contract === CONTRACT.mercenaries.index)!.army;
    expect(s.armies.filter((a) => a.owner === F.mexico)).toHaveLength(armies + 1);
    days(s, 7 * 31);
    expect(s.armies.some((a) => a.id === merc)).toBe(false);
  });

  it('a corp above 50 influence lobbies for tax cuts', () => {
    const s = newGame(newWorld(), { player: F.charter });
    expect(lobbyingCorps(s, F.charter).length).toBeGreaterThanOrEqual(3);
  });
});

describe('cyber operations', () => {
  it('needs a war, credits, and then cools down', () => {
    const s = newGame(newWorld(), { player: F.syndicate, seed: 5 });
    const f = s.factions[F.syndicate];
    const op = CYBER_OP.intrusion.index;
    const enemy = s.armies.find((a) => a.owner === F.directorate)!;
    f.credits = 10;
    expect(applyCommand(s, F.syndicate, { type: 'cyberOp', op, target: enemy.id })).toMatch(/信用点/);
    f.credits = 500;
    f.mods.cyber_attack = 5;
    const str = armyHealth(enemy).str;
    expect(applyCommand(s, F.syndicate, { type: 'cyberOp', op, target: enemy.id })).toBeNull();
    expect(f.credits).toBe(500 - CYBER_OP.intrusion.cost);
    expect(armyHealth(enemy).str).toBeCloseTo(str * 0.9, 5);
    expect(applyCommand(s, F.syndicate, { type: 'cyberOp', op, target: enemy.id })).toMatch(/冷却/);
    // no war, no intrusion; propaganda works on anyone
    const other = place(s, F.mexico, key(s, 'MX-SON-01'), ['infantry']);
    expect(applyCommand(s, F.syndicate, { type: 'cyberOp', op, target: other.id })).toMatch(/交战国/);
  });

  it('traffic jamming slows the defender in that province', async () => {
    const s = newGame(newWorld(), { player: F.syndicate, seed: 5 });
    const { stepDays } = await import('../src/sim/military');
    const toledo = key(s, 'US-OH-03');
    const army = place(s, F.directorate, toledo, ['infantry']);
    const next = s.world.provinceById[toledo]!.neighbors.map(([q]) => q).find((q) => s.world.controller[q] === F.directorate)!;
    const before = stepDays(s, army, toledo, next);
    s.factions[F.syndicate].credits = 500;
    s.factions[F.syndicate].mods.cyber_attack = 5;
    expect(applyCommand(s, F.syndicate, { type: 'cyberOp', op: CYBER_OP.jam.index, target: toledo })).toBeNull();
    expect(stepDays(s, army, toledo, next)).toBeCloseTo(before * 2, 5);
  });
});

describe('strategic AI', () => {
  it('signs pacts and contracts and runs cyber ops over three years', () => {
    const s = newGame(newWorld(), { player: -1, seed: 7 });
    days(s, 3 * 365);
    const kinds = new Set(s.events.map((e) => e.kind));
    // events are trimmed, so check the state as well
    const pacts = s.pact.some((p, i) => p !== 0 && Math.floor(i / 12) !== i % 12 && !(Math.floor(i / 12) === F.cascadia && i % 12 === F.charter));
    expect(pacts).toBe(true);
    expect(s.factions.some((f) => f.contracts.length > 0) || kinds.has('corp')).toBe(true);
    expect(kinds.has('cyber')).toBe(true);
  }, 120_000);
});
