// Player fronts (GDD 11.5): armies grouped against one enemy hold the shared
// border and, at war, push along an offensive line one province at a time.
// Runs every other day; commands call runFront right away so orders feel instant.
import { emit } from './engine';
import { armyHealth, armyPower, atWar, canEnter, distKm, inBattle, orderMove } from './military';
import type { Army, Front, GameState } from './state';

/** armies that lead an attack; the rest of the front keeps holding */
export const SPEARHEAD = 3;
/** armies weaker than this share of full strength hold instead of attacking */
export const SPEARHEAD_MIN_STR = 0.35;
/** longest offensive line, in provinces */
const MAX_TARGETS = 30;

const dest = (a: Army) => (a.path.length ? a.path[a.path.length - 1] : a.province);

/** Provinces we control that touch land the enemy controls. */
export function frontProvinces(s: GameState, owner: number, enemy: number): number[] {
  const w = s.world;
  const out: number[] = [];
  for (const p of w.map.provinces) {
    if (w.controller[p.id] === owner && p.neighbors.some(([q]) => w.controller[q] === enemy)) out.push(p.id);
  }
  return out;
}

/** Next province to take on the offensive line, or -1 when nothing is left. */
export function nextTarget(s: GameState, f: Front): number {
  const w = s.world;
  const open = f.targets.filter((t) => w.controller[t] !== f.owner && canEnter(s, f.owner, t));
  if (!open.length) return -1;
  // prefer the first one we can reach from our side of the line
  return open.find((t) => w.provinceById[t]!.neighbors.some(([q]) => w.controller[q] === f.owner)) ?? open[0];
}

function threatAt(s: GameState, f: Front, pid: number): number {
  const w = s.world;
  let t = 0;
  for (const [q] of w.provinceById[pid]!.neighbors) {
    if (w.controller[q] !== f.enemy) continue;
    for (const a of s.armies) if (a.province === q && a.owner !== f.owner && atWar(s, f.owner, a.owner)) t += armyPower(a);
  }
  return t;
}

function frontArmies(s: GameState, f: Front): Army[] {
  f.armies = f.armies.filter((id) => s.armies.some((a) => a.id === id && a.owner === f.owner));
  return f.armies.map((id) => s.armies.find((a) => a.id === id)!);
}

/** Spread armies over the border: one per province first, then where the threat per army is highest. */
function hold(s: GameState, f: Front, list: Army[]) {
  const w = s.world;
  const border = frontProvinces(s, f.owner, f.enemy);
  if (!border.length) return;
  const onBorder = new Set(border);
  const count = new Map<number, number>();
  const rest: Army[] = [];
  for (const a of [...list].sort((x, y) => x.id - y.id)) {
    // already pushed into enemy land: let it finish the occupation
    if (w.controller[a.province] !== f.owner && !a.path.length) continue;
    const d = dest(a);
    if (onBorder.has(d) && !count.get(d)) count.set(d, 1);
    else rest.push(a);
  }
  for (const a of rest) {
    const d = dest(a);
    const empty = border.filter((p) => !count.get(p));
    let to = -1;
    if (empty.length) {
      let best = Infinity;
      for (const p of empty) {
        const km = distKm(s, a.province, p);
        if (km < best) (best = km), (to = p);
      }
    } else if (onBorder.has(d)) {
      to = d;
    } else {
      let best = -Infinity;
      for (const p of border) {
        const v = (1 + threatAt(s, f, p)) / (1 + (count.get(p) ?? 0)) - distKm(s, a.province, p) * 1e-4;
        if (v > best) (best = v), (to = p);
      }
    }
    count.set(to, (count.get(to) ?? 0) + 1);
    if (to !== d) orderMove(s, f.owner, a.id, to);
  }
}

/** One scheduling pass for a front. */
export function runFront(s: GameState, f: Front) {
  const free = frontArmies(s, f).filter((a) => !a.retreating && !inBattle(s, a));
  let holders = free;
  if (f.attacking && atWar(s, f.owner, f.enemy)) {
    const t = nextTarget(s, f);
    if (t < 0) {
      f.attacking = false;
      emit(s, { faction: f.owner, kind: 'info', text: `对${s.world.factions[f.enemy].name}的进攻线已全部拿下，前线转入驻守` });
    } else {
      const spear = free
        .filter((a) => armyHealth(a).str >= SPEARHEAD_MIN_STR)
        .sort((a, b) => armyPower(b) - armyPower(a) || a.id - b.id)
        .slice(0, SPEARHEAD);
      for (const a of spear) if (dest(a) !== t) orderMove(s, f.owner, a.id, t);
      holders = free.filter((a) => !spear.includes(a));
    }
  }
  hold(s, f, holders);
}

/** Every other day: drop dead fronts and run the rest. */
export function stepFronts(s: GameState) {
  s.fronts = s.fronts.filter((f) => s.factions[f.owner].alive && s.factions[f.enemy].alive && frontArmies(s, f).length > 0);
  if (s.day % 2) return;
  for (const f of s.fronts) runFront(s, f);
}

const ownFront = (s: GameState, owner: number, id: number) => s.fronts.find((f) => f.id === id && f.owner === owner);

export function leaveFront(s: GameState, owner: number, armies: number[]) {
  for (const f of s.fronts) if (f.owner === owner) f.armies = f.armies.filter((id) => !armies.includes(id));
  s.fronts = s.fronts.filter((f) => f.armies.length > 0);
}

/** Put armies on the front against `enemy` (one front per enemy; armies leave any other front). */
export function createFront(s: GameState, owner: number, armies: number[], enemy: number): string | null {
  if (enemy === owner || !s.factions[enemy]?.alive) return '目标势力不存在';
  const own = armies.filter((id) => s.armies.some((a) => a.id === id && a.owner === owner));
  if (!own.length) return '没有可用的军团';
  if (!frontProvinces(s, owner, enemy).length) return '和对方没有接壤的边境';
  leaveFront(s, owner, own);
  let f = s.fronts.find((x) => x.owner === owner && x.enemy === enemy);
  if (f) f.armies.push(...own);
  else {
    f = { id: s.nextFrontId++, owner, enemy, armies: own, targets: [], attacking: false };
    s.fronts.push(f);
  }
  runFront(s, f);
  return null;
}

export function deleteFront(s: GameState, owner: number, id: number): string | null {
  if (!ownFront(s, owner, id)) return '前线不存在';
  s.fronts = s.fronts.filter((f) => f.id !== id);
  return null;
}

export function setFrontTargets(s: GameState, owner: number, id: number, targets: number[]): string | null {
  const f = ownFront(s, owner, id);
  if (!f) return '前线不存在';
  const w = s.world;
  const seen = new Set<number>();
  // only our side and the enemy's side of the line count; a third country's land is dropped
  const ok = (t: number) =>
    Number.isInteger(t) && !!w.provinceById[t] && (w.controller[t] === owner || w.controller[t] === f.enemy) && !seen.has(t) && !!seen.add(t);
  f.targets = targets.filter(ok).slice(0, MAX_TARGETS);
  if (!f.targets.length) f.attacking = false;
  return null;
}

export function setFrontAttack(s: GameState, owner: number, id: number, on: boolean): string | null {
  const f = ownFront(s, owner, id);
  if (!f) return '前线不存在';
  if (on) {
    if (!f.targets.length) return '先在地图上画一条进攻线';
    if (!atWar(s, owner, f.enemy)) return '和对方不在战争状态';
    if (nextTarget(s, f) < 0) return '进攻线上没有可以进攻的省份';
  }
  f.attacking = on;
  runFront(s, f);
  return null;
}
