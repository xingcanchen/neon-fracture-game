// Military AI: keeps the production queue fed, holds the front, attacks where
// it is clearly stronger, pulls out of battles it is losing, keeps worn-down
// armies back and makes peace when a war has stalled or is clearly decided.
import { BUILDING, NB, UNITS } from './defs';
import {
  ARMY_WIDTH, alliesOf, armyHealth, armyPower, armyWidth, atWar, declareBlocker, declareWar, TRUCE_DAYS, enemiesOf, findPath, inBattle, makePeace, mergeArmies,
  orderMove, queueProduction, hostileArmyProvinces, zocBlocked, unitPower, unitUnlocked, warDays, warScore,
} from './military';
import { rand } from './rng';
import { debtDue } from './corps';
import { INFAMY_WAR_BLOCK, claims, neighbours, offerPeace, relation } from './diplomacy';
import type { Army, FactionState, GameState } from './state';
import { difficultyOf } from './difficulty';
import type { Terrain } from './types';

/** pull out of a battle when our power there falls below this share of the enemy's */
const WITHDRAW_RATIO = 0.4;
const AGGRESSION: Record<string, number> = { directorate: 1.1, syndicate: 1.5, lonestar: 1.25, compact: 1.3, gulf: 1.6, coral: 1.7 };
const TERRAIN_DEF: Record<Terrain, number> = { plains: 1, desert: 1, hills: 1.18, forest: 1.18, urban: 1.25, mountain: 1.43, flood: 1.33 };

const UNIT_WEIGHT: Record<string, number> = {
  infantry: 4, militia: 1.5, artillery: 1.5, armor: 1.2, commando: 1.4, drones: 1.2, gunship: 0.8, mech: 1, cyber: 0.3,
};

function pickUnit(s: GameState, f: FactionState): number {
  const opts = UNITS.filter((u) => unitUnlocked(f, u) && f.credits >= u.credits * 1.5);
  if (!opts.length) return UNITS.findIndex((u) => u.id === 'militia');
  let total = 0;
  const w = opts.map((u) => {
    let x = UNIT_WEIGHT[u.id] ?? 1;
    if (u.id === 'militia' && f.credits < 300) x *= 3;
    total += x;
    return x;
  });
  let r = rand(s) * total;
  for (let i = 0; i < opts.length; i++) if ((r -= w[i]) <= 0) return opts[i].index;
  return opts[opts.length - 1].index;
}

/** Weekly: production queue. */
export function runProductionAI(s: GameState, f: FactionState) {
  const enemies = enemiesOf(s, f.index);
  const war = enemies.length > 0;
  // a short queue is enough: industry fills one order at a time
  const slots = war ? 3 : 2;
  const queued = f.production.reduce((n, p) => n + p.count, 0);
  // without a manpower pool, the budget and this target keep the army in proportion
  const target = Math.round(f.stats.provinces * (war ? 1.2 : 0.7) + (war ? 8 : 4));
  // the army must not outgrow the budget: stop ordering when upkeep eats the income,
  // and in debt drop unpaid orders and disband the weakest idle unit
  if (f.credits < 0 && f.stats.income * 120 < -f.credits) {
    f.production = f.production.filter((p) => p.paid);
    disbandWeakest(s, f);
    return;
  }
  // worn-down units never heal, so count what is left of them
  let effective = 0;
  for (const a of s.armies) if (a.owner === f.index) for (const u of a.units) effective += u.str / UNITS[u.type].strength;
  for (let guard = 0; guard < 3 && f.production.length < slots && effective + queued < target; guard++) {
    if (f.credits < 80 + debtDue(f) || f.stats.income <= 0) break;
    queueProduction(s, f.index, pickUnit(s, f), war ? 4 : 2, -1);
  }
}

function disbandWeakest(s: GameState, f: FactionState) {
  let best: Army | null = null, bestUnit = -1, bestValue = Infinity;
  for (const a of s.armies) {
    if (a.owner !== f.index || inBattle(s, a) || a.retreating) continue;
    a.units.forEach((u, i) => {
      const value = unitPower(u) / UNITS[u.type].credits;
      if (value < bestValue) (bestValue = value), (best = a), (bestUnit = i);
    });
  }
  if (!best) return;
  const army: Army = best;
  army.units.splice(bestUnit, 1);
  if (!army.units.length) s.armies = s.armies.filter((a) => a !== army);
}

function enemyPowerAt(s: GameState, fi: number, pid: number): number {
  let p = 0;
  for (const a of s.armies) if (a.province === pid && !a.retreating && atWar(s, fi, a.owner)) p += armyPower(a);
  return p;
}

function idle(s: GameState, a: Army) {
  return !a.path.length && !a.retreating && !inBattle(s, a);
}

/** Every other day: move armies. */
export function runArmyAI(s: GameState, f: FactionState) {
  const fi = f.index;
  const w = s.world;
  const mine = s.armies.filter((a) => a.owner === fi);
  if (!mine.length) return;

  // merge idle armies sharing a province while they fit
  const byProv = new Map<number, Army[]>();
  for (const a of mine) if (idle(s, a)) byProv.set(a.province, [...(byProv.get(a.province) ?? []), a]);
  for (const list of byProv.values()) {
    list.sort((a, b) => armyWidth(a) - armyWidth(b));
    while (list.length >= 2 && armyWidth(list[0]) + armyWidth(list[1]) <= ARMY_WIDTH) {
      mergeArmies(s, fi, [list[1].id, list[0].id]);
      list.splice(0, 1);
    }
  }

  const enemies = enemiesOf(s, fi);
  if (!enemies.length) return peacetime(s, f, s.armies.filter((a) => a.owner === fi && idle(s, a)));
  // idle armies, plus armies holding a battle (they may need to pull out)
  const armies = s.armies.filter((a) => a.owner === fi && (idle(s, a) || (inBattle(s, a) && !a.path.length)));

  const isEnemyLand = (pid: number) => enemies.includes(w.controller[pid]);
  const front = new Set<number>();
  for (const p of w.map.provinces) {
    if (w.controller[p.id] !== fi) continue;
    if (enemyPowerAt(s, fi, p.id) > 0 || p.neighbors.some(([q]) => isEnemyLand(q) || enemyPowerAt(s, fi, q) > 0)) front.add(p.id);
  }
  const aggression = AGGRESSION[f.id] ?? 1.3;
  const moved = new Set<number>();

  for (const army of armies) {
    if (moved.has(army.id)) continue;
    const here = army.province;
    // in battle: stay unless our side is clearly losing, then pull out
    if (inBattle(s, army)) {
      const ours = s.armies.filter((a) => a.owner === fi && a.province === here && !a.retreating).reduce((p, a) => p + armyPower(a), 0);
      if (ours < enemyPowerAt(s, fi, here) * WITHDRAW_RATIO) {
        const safe = w.provinceById[here]!.neighbors.map(([q]) => q).find((q) => w.controller[q] === fi && enemyPowerAt(s, fi, q) === 0);
        if (safe !== undefined) orderMove(s, fi, army.id, safe);
      }
      continue;
    }
    // standing in enemy land: hold until the occupation completes
    if (atWar(s, fi, w.controller[here])) continue;
    const h = armyHealth(army);
    if (h.str < 0.45) {
      // rest away from the guns
      if (front.has(here)) {
        const safe = w.provinceById[here]!.neighbors.map(([q]) => q).find((q) => w.controller[q] === fi && !front.has(q));
        if (safe !== undefined) orderMove(s, fi, army.id, safe);
      }
      continue;
    }
    const hostile = hostileArmyProvinces(s, fi);
    const stack = armies.filter((a) => a.province === here && !moved.has(a.id) && armyHealth(a).str >= 0.45 && !inBattle(s, a));
    const power = stack.reduce((p, a) => p + armyPower(a), 0);
    let best = -1, bestValue = 0;
    for (const [v, , river] of w.provinceById[here]!.neighbors) {
      const enemyLand = isEnemyLand(v);
      const ep = enemyPowerAt(s, fi, v);
      if (!enemyLand && ep === 0) continue;
      if (!enemyLand && w.controller[v] !== fi && !atWar(s, fi, w.controller[v])) continue;
      if (zocBlocked(s, fi, here, v, hostile)) continue;
      let threat = ep;
      for (const [q] of w.provinceById[v]!.neighbors) threat += 0.4 * enemyPowerAt(s, fi, q);
      const fort = s.buildings[v * NB + BUILDING.fort.index];
      const need = threat * TERRAIN_DEF[w.provinceById[v]!.terrain] * (1 + 0.15 * fort) * (river ? 1.25 : 1) * aggression;
      if (power < need || (ep === 0 && threat > power)) continue;
      const capital = w.capital[w.owner[v]] === v ? 15 : 0;
      const value = (1 + w.dev[v] + capital + (w.owner[v] === fi ? 8 : 0)) / (1 + ep * 0.05) + rand(s);
      if (value > bestValue) (bestValue = value), (best = v);
    }
    if (best >= 0) {
      for (const a of stack) {
        orderMove(s, fi, a.id, best);
        moved.add(a.id);
      }
      continue;
    }
    if (front.has(here)) continue;
    // move up to the front line that is least covered
    let target = -1, worst = -Infinity;
    for (const pid of front) {
      let threat = 0;
      for (const [q] of w.provinceById[pid]!.neighbors) threat += enemyPowerAt(s, fi, q);
      let ownHere = 0;
      for (const a of s.armies) if (a.owner === fi && (a.province === pid || a.path[a.path.length - 1] === pid)) ownHere += armyPower(a);
      const gap = threat + 30 - ownHere + rand(s) * 5;
      if (gap > worst) (worst = gap), (target = pid);
    }
    if (target >= 0 && findPath(s, army, target)) {
      orderMove(s, fi, army.id, target);
      moved.add(army.id);
    }
  }
}

function peacetime(s: GameState, f: FactionState, armies: Army[]) {
  const w = s.world;
  const fi = f.index;
  // keep one army at the capital, spread the rest along the border
  const cap = w.capital[fi];
  const covered = new Set(s.armies.filter((a) => a.owner === fi).map((a) => a.path[a.path.length - 1] ?? a.province));
  for (const army of armies) {
    const atCapital = army.province === cap;
    const othersAtCapital = s.armies.filter((a) => a.owner === fi && a.province === cap).length;
    if (atCapital && othersAtCapital <= 1) continue;
    const here = w.provinceById[army.province]!;
    const onBorder = here.neighbors.some(([q]) => w.owner[q] !== fi && w.owner[q] >= 0);
    if (onBorder && !atCapital) continue;
    const spot = w.map.provinces.find(
      (p) => w.controller[p.id] === fi && !covered.has(p.id) && p.neighbors.some(([q]) => w.owner[q] !== fi && w.owner[q] >= 0),
    );
    if (spot && !orderMove(s, fi, army.id, spot.id)) covered.add(spot.id);
  }
}

/** share of an ally's army the war AI expects to face: bordering the target or us, or not */
const ALLY_NEAR = 0.6;
const ALLY_FAR = 0.3;

/** no new wars in the first months of a match */
const WAR_GRACE_DAYS = 120;
/** days after any peace treaty before a faction starts another war */
const WAR_REST_DAYS = 270;

/**
 * Monthly: a faction at peace looks at its neighbours and may attack one it
 * clearly outguns (counting the target's pact allies). The player can be a target.
 */
export function runWarAI(s: GameState) {
  if (s.day < WAR_GRACE_DAYS) return;
  const w = s.world;
  const power = s.factions.map(() => 0);
  for (const a of s.armies) power[a.owner] += armyPower(a);
  for (const f of s.factions) {
    const fi = f.index;
    if (!f.alive || fi === s.player || enemiesOf(s, fi).length || f.stability < 35) continue;
    // a conqueror digests its gains before the next war
    if (f.infamy >= INFAMY_WAR_BLOCK) continue;
    // rest after the last peace treaty before starting another war
    let lastPeace = -Infinity;
    for (let j = 0; j < s.factions.length; j++) lastPeace = Math.max(lastPeace, s.truce[fi * s.factions.length + j] - TRUCE_DAYS);
    if (s.day - lastPeace < WAR_REST_DAYS) continue;
    // border length with each neighbour, and the development we would be fighting over
    const border = new Map<number, number>();
    for (const p of w.map.provinces) {
      if (w.owner[p.id] !== fi) continue;
      for (const [q] of p.neighbors) {
        const o = w.owner[q];
        if (o >= 0 && o !== fi) border.set(o, (border.get(o) ?? 0) + w.dev[q]);
      }
    }
    const base = 1.15 * (AGGRESSION[f.id] ?? 1.3);
    const diff = difficultyOf(s);
    let best = -1, bestScore = 0;
    for (const [t, prize] of border) {
      if (declareBlocker(s, fi, t)) continue;
      // difficulty: how soon and how readily the AI turns on the player
      if (t === s.player && s.day < diff.playerGrace) continue;
      const need = base * (t === s.player ? diff.warOnPlayer : 1);
      // allies count for what they can bring: less from far away, less when busy elsewhere (GDD 12.2)
      const nbT = neighbours(s, t);
      const nbF = neighbours(s, fi);
      let theirs = power[t];
      for (const x of alliesOf(s, t)) {
        if (x === fi) continue;
        let share = nbT.has(x) || nbF.has(x) ? ALLY_NEAR : ALLY_FAR;
        if (enemiesOf(s, x).length) share *= 0.5;
        theirs += power[x] * share;
      }
      const ratio = power[fi] / Math.max(20, theirs);
      const rel = relation(s, fi, t);
      if (ratio < need || rel > 40) continue;
      // friends are less tempting, lost land more
      const score = (ratio / need) * (1 + prize / 20) * (1 - rel / 150) * (claims(s, fi, t) ? 1.5 : 1);
      if (score > bestScore) (bestScore = score), (best = t);
    }
    if (best >= 0 && rand(s) < 0.2) declareWar(s, fi, best);
  }
}

/** Monthly: AI-vs-AI wars end when stalled or decided. */
/** Monthly: an AI at war with the player may offer terms; the player answers in a popup (GDD 12.1). */
function peaceOfferToPlayer(s: GameState, ai: number, player: number) {
  if (s.campaign) return;
  const days = warDays(s, ai, player);
  if (days < PEACE_OFFER_MIN_DAYS) return;
  const score = warScore(s, ai, player);
  // losing: offer the control line (the player keeps what it took)
  if (score <= -30 && rand(s) < 0.3) offerPeace(s, ai, player, 'cede');
  // winning big: offer to stop if the player accepts the losses
  else if (score >= 30 && rand(s) < 0.15) offerPeace(s, ai, player, 'cede');
  // a long stalemate: white peace
  else if (days > 360 && Math.abs(score) < 10 && rand(s) < 0.2) offerPeace(s, ai, player, 'white');
}

/** an AI does not talk peace with the player before this */
const PEACE_OFFER_MIN_DAYS = 120;

export function runPeaceAI(s: GameState) {
  for (const f of s.factions) {
    if (!f.alive || f.index === s.player) continue;
    for (const e of enemiesOf(s, f.index)) {
      if (e === s.player) {
        peaceOfferToPlayer(s, f.index, e);
        continue;
      }
      if (e < f.index) continue;
      const score = warScore(s, f.index, e);
      const days = warDays(s, f.index, e);
      if (score >= 35 && rand(s) < 0.25) makePeace(s, f.index, e, 'cede');
      else if (score <= -35 && rand(s) < 0.25) makePeace(s, e, f.index, 'cede');
      else if (days > 540 && Math.abs(score) < 8 && rand(s) < 0.15) makePeace(s, f.index, e, 'white');
    }
  }
}
