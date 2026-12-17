// Strategic AI v1 (monthly / weekly): pacts with neighbours, corporate
// contracts when short of something, and cyber operations in wartime.
import { CONTRACT, CYBER_OPS, BUILDING, NB } from './defs';
import { INFAMY_THREAT, MAX_ALLIES, allyCount, cancelPact, hasPact, militaryPower, neighbours, proposePact, relation } from './diplomacy';
import { contractBlocker, influence, signContract } from './corps';
import { cyberBlocker, cyberChance, runCyberOp } from './cyber';
import { armyPower, enemiesOf, inBattle, warScore } from './military';
import { rand } from './rng';
import type { FactionState, GameState } from './state';

/** how willing each AI is to deal with the corps (0 = never) */
const CORP_ATTITUDE: Record<string, number> = {
  directorate: 1, charter: 1.4, lonestar: 1, coral: 1.2, gulf: 1.2, cascadia: 0.5, compact: 0.7, canada: 0.4, quebec: 0.4, mexico: 0.8, plains: 0.8,
};

/** Monthly: offer non-aggression to strong neighbours, alliances to friends facing the same threat, access to allies. */
export function runDiplomacyAI(s: GameState) {
  const power = militaryPower(s);
  for (const f of s.factions) {
    const fi = f.index;
    if (!f.alive || fi === s.player) continue;
    const nbs = neighbours(s, fi);
    // drop allies we have fallen out with
    for (const g of s.factions) {
      if (hasPact(s, fi, g.index, 'alliance') && relation(s, fi, g.index) < -20 && rand(s) < 0.3) cancelPact(s, fi, g.index, 'alliance');
    }
    for (const t of nbs) {
      if (enemiesOf(s, fi).includes(t)) continue;
      if (!hasPact(s, fi, t, 'nap') && power[t] > power[fi] * 1.3 && relation(s, fi, t) > -30 && rand(s) < 0.15) proposePact(s, fi, t, 'nap');
    }
    // a conqueror on the border: look for partners among its other neighbours
    const conqueror = [...nbs].find((t) => s.factions[t].infamy >= INFAMY_THREAT && power[t] > power[fi]);
    if (conqueror !== undefined && allyCount(s, fi) < MAX_ALLIES) {
      for (const g of neighbours(s, conqueror)) {
        if (g === fi || hasPact(s, fi, g, 'alliance') || relation(s, fi, g) < -10 || enemiesOf(s, fi).includes(g)) continue;
        if (rand(s) < 0.15 && allyCount(s, fi) < MAX_ALLIES) proposePact(s, fi, g, 'alliance');
      }
    }
    if (allyCount(s, fi) < MAX_ALLIES) {
      for (const g of s.factions) {
        const gi = g.index;
        if (gi === fi || !g.alive || hasPact(s, fi, gi, 'alliance') || relation(s, fi, gi) < 20) continue;
        if (rand(s) < 0.05 && allyCount(s, fi) < MAX_ALLIES) proposePact(s, fi, gi, 'alliance');
      }
    }
    for (const g of s.factions) {
      if (hasPact(s, fi, g.index, 'alliance') && !hasPact(s, fi, g.index, 'access') && rand(s) < 0.5) proposePact(s, fi, g.index, 'access');
    }
  }
}

/** Monthly: sign a contract when it covers a real need and the corp is not already too strong. */
export function runContractAI(s: GameState, f: FactionState) {
  const att = CORP_ATTITUDE[f.id] ?? 0;
  if (att <= 0 || s.world.factions[f.index].corpBan) return;
  const st = f.stats;
  const enemies = enemiesOf(s, f.index);
  const losing = enemies.some((e) => warScore(s, f.index, e) < -10);
  const want: string[] = [];
  // only borrow what 18 months of income can pay back
  if (enemies.length && f.credits < 200 && st.income * 30 * 18 > 2800) want.push('war_loan');
  if (losing && st.income > 3) want.push('arms_lease');
  if (enemies.length && f.credits > 500 && st.income > 5) want.push('mercenaries');
  if (st.powerEff < 0.95) want.push('energy_charter');
  if (st.waterEff < 0.95 && st.income > 2) want.push('water_trust');
  if (!enemies.length && rand(s) < 0.05) want.push('grid_hosting');
  for (const id of want) {
    const c = CONTRACT[id];
    if (!c) continue;
    const ci = s.world.corpIndex.get(c.corp) ?? -1;
    // keep the corp below the power-grab line
    if (ci < 0 || influence(s, f.index, ci) + c.influence > 75) continue;
    if (contractBlocker(s, f, c) || rand(s) > 0.25 * att) continue;
    signContract(s, f.index, c.index);
    return;
  }
}

/** Weekly in wartime: spend cyber points on the op that hurts the enemy most right now. */
export function runCyberAI(s: GameState, f: FactionState) {
  const fi = f.index;
  const enemies = enemiesOf(s, fi);
  if (!enemies.length || rand(s) > 0.5) return;
  const w = s.world;
  const op = (id: string) => CYBER_OPS.findIndex((o) => o.id === id);
  const tryOp = (id: string, target: number) => {
    const o = op(id);
    if (o < 0 || target < 0 || cyberBlocker(s, fi, o, target)) return false;
    const victim = id === 'propaganda' ? target : id === 'intrusion' ? s.armies.find((a) => a.id === target)!.owner : w.controller[target];
    if (cyberChance(s, fi, victim) < 0.35) return false;
    runCyberOp(s, fi, o, target);
    return true;
  };
  // strongest enemy army fighting ours
  const fighting = s.armies.filter((a) => enemies.includes(a.owner) && inBattle(s, a)).sort((a, b) => armyPower(b) - armyPower(a))[0];
  if (fighting && tryOp('intrusion', fighting.id)) return;
  if (fighting && tryOp('jam', fighting.province)) return;
  // their most productive military province
  let best = -1, bestMil = 0;
  for (const p of w.map.provinces) {
    if (!enemies.includes(w.controller[p.id]) || w.owner[p.id] === fi) continue;
    const mil = s.buildings[p.id * NB + BUILDING.mil.index];
    if (mil > bestMil) (bestMil = mil), (best = p.id);
  }
  if (tryOp('sabotage', best)) return;
  const shaky = enemies.find((e) => s.factions[e].stability > 30);
  if (shaky !== undefined) tryOp('propaganda', shaky);
}
