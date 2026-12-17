// Armies: production, movement, daily combat, withdrawal, occupation,
// war and peace. Pure functions over GameState, called once per day by engine.ts.
import { BUILDING, NB, TECH, UNITS, type UnitDef } from './defs';
import { emit, ownedProvinces } from './engine';
import { rand } from './rng';
import type { Army, Battle, FactionState, GameState, ProductionItem, Unit } from './state';
import type { Terrain } from './types';
import { NO_OWNER } from './world';
import { claims, hasPact, napDays, onCession, onWarDeclared, requestJoin } from './diplomacy';
import { jammed } from './cyber';
import { MERIT, armyBonus, awardMerit, checkGenerals } from './meta';

/** max combined width of one army */
export const ARMY_WIDTH = 24;
/** armies per side that fight in a battle at once; the rest wait their turn */
export const ENGAGED_ARMIES = 2;
/** share of incoming damage that lands as lost strength */
const DAMAGE_SCALE = 0.5;
/** km per day per point of unit speed */
const KM_PER_SPEED = 6;

const COMBAT_WIDTH: Record<Terrain, number> = { plains: 30, desert: 30, hills: 24, forest: 24, urban: 24, mountain: 18, flood: 18 };
/** attacker damage multiplier by terrain */
const TERRAIN_ATTACK: Record<Terrain, number> = { plains: 1, desert: 1, hills: 0.85, forest: 0.85, urban: 0.8, mountain: 0.7, flood: 0.75 };
const TERRAIN_MOVE: Record<Terrain, number> = { plains: 1, desert: 0.85, forest: 0.8, hills: 0.75, urban: 0.9, mountain: 0.55, flood: 0.6 };
const RIVER_ATTACK = 0.8;
const RIVER_MOVE = 0.8;
/** credits per day per credit of unit cost */
const UPKEEP_RATE = 0.002;

// ---------------------------------------------------------------- wars

const nF = (s: GameState) => s.factions.length;

export function atWar(s: GameState, a: number, b: number): boolean {
  if (a < 0 || b < 0 || a === b) return false;
  return s.war[a * nF(s) + b] === 1;
}

export function enemiesOf(s: GameState, a: number): number[] {
  const out: number[] = [];
  for (let b = 0; b < nF(s); b++) if (atWar(s, a, b)) out.push(b);
  return out;
}

export function setWar(s: GameState, a: number, b: number, on: boolean) {
  const n = nF(s);
  s.war[a * n + b] = s.war[b * n + a] = on ? 1 : 0;
  if (on) s.warStart[a * n + b] = s.warStart[b * n + a] = s.day;
}

export function warDays(s: GameState, a: number, b: number) {
  return s.day - s.warStart[a * nF(s) + b];
}

const fname = (s: GameState, i: number) => s.world.factions[i]?.name ?? '?';
const pname = (s: GameState, pid: number) => s.world.provinceById[pid]?.name_zh ?? '?';

/** after a peace treaty neither side may declare war on the other for this long */
export const TRUCE_DAYS = 365;

/** Other living members of `a`'s defensive pacts. */
export function alliesOf(s: GameState, a: number): number[] {
  const out: number[] = [];
  for (const f of s.factions) if (f.alive && hasPact(s, a, f.index, 'alliance')) out.push(f.index);
  return out;
}

export function truceDays(s: GameState, a: number, b: number): number {
  return Math.max(0, s.truce[a * nF(s) + b] - s.day);
}

export function declareBlocker(s: GameState, a: number, b: number): string | null {
  if (a === b) return '不能对自己宣战';
  if (!s.factions[b]?.alive) return '目标势力不存在';
  if (atWar(s, a, b)) return '已经在交战';
  if (alliesOf(s, a).includes(b)) return '双方有互助条约';
  const t = truceDays(s, a, b);
  if (t > 0) return `停战协定还有 ${t} 天到期`;
  const nap = napDays(s, a, b);
  if (nap > 0) return `互不侵犯条约还有 ${nap} 天，先撕毁条约才能宣战`;
  return null;
}

export function declareWar(s: GameState, a: number, b: number): string | null {
  const why = declareBlocker(s, a, b);
  if (why) return why;
  // retaking land that was ours at the start is justified; anything else costs stability
  if (!claims(s, a, b)) s.factions[a].stability = Math.max(0, s.factions[a].stability - 10);
  onWarDeclared(s, a, b);
  setWar(s, a, b, true);
  emit(s, { faction: a, kind: 'war', text: `${fname(s, a)}向${fname(s, b)}宣战` });
  emit(s, { faction: b, kind: 'war', text: `${fname(s, a)}向我们宣战！`, alert: true });
  // defensive pacts: the target's allies join in; the player is asked first
  for (const c of alliesOf(s, b)) {
    if (c === a || atWar(s, a, c)) continue;
    if (c === s.player) {
      requestJoin(s, b, c, a);
      continue;
    }
    joinWar(s, c, a);
  }
  return null;
}

/** `c` honours its defensive pact and goes to war with the attacker `a`. */
export function joinWar(s: GameState, c: number, a: number) {
  onWarDeclared(s, c, a);
  setWar(s, a, c, true);
  emit(s, { faction: c, kind: 'war', text: `履行互助条约：我们对${fname(s, a)}宣战` });
  emit(s, { faction: a, kind: 'war', text: `${fname(s, c)}履行互助条约，对我们宣战！`, alert: true });
}

/**
 * War score of `a` against `b`, roughly -100..100: development of the other
 * side's land you hold, minus what they hold of yours, relative to the smaller side.
 */
export function warScore(s: GameState, a: number, b: number): number {
  const w = s.world;
  let gain = 0, loss = 0, sizeA = 0, sizeB = 0;
  for (const p of w.map.provinces) {
    const v = 1 + w.dev[p.id] + (w.capital[w.owner[p.id]] === p.id ? 8 : 0);
    if (w.owner[p.id] === a) {
      sizeA += v;
      if (w.controller[p.id] === b) loss += v;
    } else if (w.owner[p.id] === b) {
      sizeB += v;
      if (w.controller[p.id] === a) gain += v;
    }
  }
  return Math.max(-100, Math.min(100, ((gain - loss) / Math.max(1, Math.min(sizeA, sizeB))) * 100));
}

export type PeaceTerms = 'white' | 'cede';

/** Development each side would gain under `terms` (a's view). */
function netCession(s: GameState, a: number, b: number): number {
  const w = s.world;
  let net = 0;
  for (const p of w.map.provinces) {
    if (w.owner[p.id] === b && w.controller[p.id] === a) net += 1 + w.dev[p.id];
    if (w.owner[p.id] === a && w.controller[p.id] === b) net -= 1 + w.dev[p.id];
  }
  return net;
}

/** Would AI faction `ai` accept peace with `other` on these terms? Returns a reason when it refuses. */
export function peaceRefusal(s: GameState, ai: number, other: number, terms: PeaceTerms): string | null {
  if (!atWar(s, ai, other)) return '双方没有交战';
  const score = warScore(s, ai, other);
  const days = warDays(s, ai, other);
  if (terms === 'white') {
    if (score > 10) return `对方认为自己占优（战争分数 ${Math.round(score)}）`;
    if (days < 90 && score > -5) return '战争才刚开始，对方还不想停';
    return null;
  }
  const net = netCession(s, ai, other);
  if (net >= 0 && days >= 30) return null;
  if (score <= -25) return null;
  if (net >= 0) return '战争才刚开始，对方还不想停';
  return `对方不愿割让领土（战争分数 ${Math.round(score)}）`;
}

/** at most this share of the loser's provinces changes hands in one treaty (at least CEDE_MIN) */
export const CEDE_SHARE = 0.35;
const CEDE_MIN = 2;

/** Occupied provinces of `loser` that `winner` keeps under a control-line peace: border and rich land first, capped. */
export function cededProvinces(s: GameState, winner: number, loser: number): number[] {
  const w = s.world;
  const owned = w.map.provinces.filter((p) => w.owner[p.id] === loser);
  const held = owned.filter((p) => w.controller[p.id] === winner);
  // a faction with nothing left under its own control is annexed whole
  if (!owned.some((p) => w.controller[p.id] === loser)) return held.map((p) => p.id);
  const cap = Math.max(CEDE_MIN, Math.ceil(owned.length * CEDE_SHARE));
  const touches = (pid: number) => w.provinceById[pid]!.neighbors.some(([q]) => w.owner[q] === winner);
  held.sort((p, q) => Number(touches(q.id)) - Number(touches(p.id)) || w.dev[q.id] - w.dev[p.id]);
  return held.slice(0, cap).map((p) => p.id);
}

/** "；A 获得 X、Y；B 获得 Z" for a treaty, from the provinces that changed owner. */
function cessionText(s: GameState, a: number, b: number, ceded: Set<number>): string {
  const w = s.world;
  const part = (f: number) => {
    const got = [...ceded].filter((p) => w.owner[p] === f).map((p) => pname(s, p));
    if (!got.length) return '';
    return `；${fname(s, f)}获得 ${got.length} 个省份（${got.slice(0, 4).join('、')}${got.length > 4 ? '等' : ''}）`;
  };
  const t = part(a) + part(b);
  return t || '；没有省份易手';
}

export function makePeace(s: GameState, a: number, b: number, terms: PeaceTerms) {
  const w = s.world;
  const ceded = new Set(terms === 'cede' ? [...cededProvinces(s, a, b), ...cededProvinces(s, b, a)] : []);
  for (const p of w.map.provinces) {
    const o = w.owner[p.id], c = w.controller[p.id];
    if (!((o === a && c === b) || (o === b && c === a))) continue;
    if (ceded.has(p.id)) {
      w.owner[p.id] = c;
      onCession(s, c, p.id);
    } else w.controller[p.id] = o;
    s.occ[p.id] = 0;
    s.occBy[p.id] = -1;
  }
  setWar(s, a, b, false);
  const n = nF(s);
  s.truce[a * n + b] = s.truce[b * n + a] = s.day + TRUCE_DAYS;
  // armies standing in the other side's land go home
  for (const army of s.armies) {
    const other = army.owner === a ? b : army.owner === b ? a : -1;
    if (other >= 0 && w.controller[army.province] === other) {
      const home = nearestControlled(s, army.owner, army.province);
      if (home >= 0) army.province = home;
      army.path = [];
      army.progress = 0;
      army.retreating = false;
    }
  }
  const text = terms === 'cede' ? `${fname(s, a)}与${fname(s, b)}签订和约：按实际控制线停战${cessionText(s, a, b, ceded)}` : `${fname(s, a)}与${fname(s, b)}签订白和平，归还所有占领的省份`;
  emit(s, { faction: a, kind: 'peace', text });
  emit(s, { faction: b, kind: 'peace', text });
  relocateCapitals(s);
}

/** A faction whose capital changed hands moves it to its most developed remaining province. */
function relocateCapitals(s: GameState) {
  const w = s.world;
  for (const f of s.factions) {
    const fi = f.index;
    if (w.owner[w.capital[fi]] === fi) continue;
    let best = -1, bestScore = -Infinity;
    for (const p of w.map.provinces) {
      if (w.owner[p.id] !== fi) continue;
      const score = w.dev[p.id] + (w.controller[p.id] === fi ? 100 : 0);
      if (score > bestScore) (bestScore = score), (best = p.id);
    }
    if (best < 0) continue;
    w.capital[fi] = best;
    emit(s, { faction: fi, kind: 'info', text: `迁都至${pname(s, best)}`, province: best });
  }
}

/** A faction that holds none of its own land, or lost its capital and most of the rest, gives up. */
function checkCapitulation(s: GameState) {
  const w = s.world;
  for (const f of s.factions) {
    if (!f.alive) continue;
    const enemies = enemiesOf(s, f.index);
    if (!enemies.length) continue;
    let own = 0, held = 0;
    const takenBy = new Map<number, number>();
    for (const p of w.map.provinces) {
      if (w.owner[p.id] !== f.index) continue;
      own++;
      if (w.controller[p.id] === f.index) held++;
      else takenBy.set(w.controller[p.id], (takenBy.get(w.controller[p.id]) ?? 0) + 1);
    }
    const capLost = w.controller[w.capital[f.index]] !== f.index;
    if (own === 0 || held === 0 || (capLost && held / own < 0.25)) {
      const before = w.map.provinces.filter((p) => w.owner[p.id] === f.index).map((p) => p.id);
      for (const e of enemies) makePeace(s, f.index, e, 'cede');
      // the control line works both ways: the loser can also keep enemy land it holds, so count each side apart
      const lost = before.filter((pid) => w.owner[pid] !== f.index).length;
      const left = w.map.provinces.filter((p) => w.owner[p.id] === f.index).length;
      const gained = left - (before.length - lost);
      const winners = [...takenBy.keys()].map((e) => fname(s, e)).join('、');
      const text = left
        ? `${fname(s, f.index)}投降：向${winners}割让 ${lost} 个省份${gained > 0 ? `，按控制线得到 ${gained} 个，现有 ${left} 个` : `，剩下 ${left} 个`}`
        : `${fname(s, f.index)}灭亡：全部领土被${winners}吞并`;
      emit(s, { faction: f.index, kind: 'defeat', text });
      for (const e of enemies) emit(s, { faction: e, kind: 'peace', text, alert: true });
      if (s.player >= 0 && enemies.includes(s.player)) awardMerit(s, MERIT.capitulation);
    }
  }
  // a faction with no land left disbands its armies and production
  for (const f of s.factions) {
    if (w.owner.indexOf(f.index) >= 0) continue;
    s.armies = s.armies.filter((a) => a.owner !== f.index);
    f.production = [];
    for (const e of enemiesOf(s, f.index)) setWar(s, f.index, e, false);
  }
  // land held by someone its owner is no longer at war with goes back to the owner
  for (const p of w.map.provinces) {
    const o = w.owner[p.id], c = w.controller[p.id];
    if (c === o || o < 0 || atWar(s, o, c)) continue;
    w.controller[p.id] = o;
    s.occ[p.id] = 0;
    s.occBy[p.id] = -1;
  }
}

// ---------------------------------------------------------------- geometry & movement

export function distKm(s: GameState, a: number, b: number): number {
  const p = s.world.provinceById[a]!, q = s.world.provinceById[b]!;
  return Math.hypot(p.label[0] - q.label[0], p.label[1] - q.label[1]) * s.world.map.km_per_px;
}

function riverBetween(s: GameState, a: number, b: number): boolean {
  return s.world.provinceById[a]!.neighbors.some(([n, , r]) => n === b && r);
}

export function armySpeed(army: Army): number {
  let v = Infinity;
  for (const u of army.units) v = Math.min(v, UNITS[u.type].speed);
  return (v === Infinity ? 5 : v) * KM_PER_SPEED;
}

function hasTrait(army: Army, trait: UnitDef['trait']) {
  return army.units.some((u) => UNITS[u.type].trait === trait);
}

/** Days to walk from `a` into neighbouring `b`. */
export function stepDays(s: GameState, army: Army, a: number, b: number): number {
  const t = s.world.provinceById[b]!.terrain;
  const allDrones = army.units.every((u) => UNITS[u.type].trait === 'drone' || UNITS[u.type].trait === 'gunship');
  let speed = armySpeed(army) * (allDrones ? 1 : TERRAIN_MOVE[t]);
  if (riverBetween(s, a, b) && !hasTrait(army, 'gunship')) speed *= RIVER_MOVE;
  // a traffic jam hack slows the side that holds the province
  const w = s.world;
  if ((jammed(s, a) && w.controller[a] === army.owner) || (jammed(s, b) && w.controller[b] === army.owner)) speed *= 0.5;
  return distKm(s, a, b) / speed;
}

/** Can armies of `owner` walk into `pid`? Own land, or land of someone they are at war with. */
export function canEnter(s: GameState, owner: number, pid: number): boolean {
  const c = s.world.controller[pid];
  return c === owner || atWar(s, owner, c) || (s.world.owner[pid] === owner && c !== NO_OWNER) || (c >= 0 && hasPact(s, owner, c, 'access'));
}

/** Provinces where an army of someone at war with `owner` stands (not retreating). */
export function hostileArmyProvinces(s: GameState, owner: number): Set<number> {
  const out = new Set<number>();
  for (const a of s.armies) if (!a.retreating && a.units.length && atWar(s, owner, a.owner)) out.add(a.province);
  return out;
}

/** Zone of control (GDD 11.3.1): a step from `a` into land held by an enemy of `owner` is blocked
 * while an enemy army stands in a third province next to both. Attacking an army is always allowed. */
export function zocBlocked(s: GameState, owner: number, a: number, b: number, hostile = hostileArmyProvinces(s, owner)): boolean {
  // attacking an army is never blocked: only slipping into empty enemy land is
  if (!atWar(s, owner, s.world.controller[b]) || hostile.has(b)) return false;
  const nb = s.world.provinceById[b]!.neighbors;
  for (const [h] of s.world.provinceById[a]!.neighbors) {
    if (h === b || !hostile.has(h)) continue;
    if (nb.some(([q]) => q === h)) return true;
  }
  return false;
}

/** Province-by-province advance: enemy land is entered from our own land or next to it. */
export function frontierOk(s: GameState, owner: number, a: number, b: number): boolean {
  const w = s.world;
  if (!atWar(s, owner, w.controller[b]) || w.controller[a] === owner) return true;
  return w.provinceById[b]!.neighbors.some(([q]) => w.controller[q] === owner);
}

/** Fastest path (list of provinces after the start), or null. */
export function findPath(s: GameState, army: Army, target: number): number[] | null {
  if (target === army.province) return [];
  if (!canEnter(s, army.owner, target)) return null;
  const n = s.world.provinceById.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  dist[army.province] = 0;
  const hostile = hostileArmyProvinces(s, army.owner);
  // the map is small (~220 nodes): a linear-scan Dijkstra is plenty
  for (;;) {
    let u = -1, best = Infinity;
    for (let i = 0; i < n; i++) if (!done[i] && dist[i] < best) (best = dist[i]), (u = i);
    if (u < 0 || u === target) break;
    done[u] = 1;
    for (const [v] of s.world.provinceById[u]!.neighbors) {
      if (done[v] || !canEnter(s, army.owner, v) || zocBlocked(s, army.owner, u, v, hostile)) continue;
      const d = best + stepDays(s, army, u, v);
      if (d < dist[v]) (dist[v] = d), (prev[v] = u);
    }
  }
  if (dist[target] === Infinity) return null;
  const path: number[] = [];
  for (let v = target; v !== army.province; v = prev[v]) path.unshift(v);
  return path;
}

export function etaDays(s: GameState, army: Army): number {
  let t = 0, from = army.province;
  army.path.forEach((p, i) => {
    const d = stepDays(s, army, from, p);
    t += i === 0 ? d * Math.max(0, 1 - army.progress / distKm(s, from, p)) : d;
    from = p;
  });
  return t;
}

export function nearestControlled(s: GameState, owner: number, from: number): number {
  const w = s.world;
  const seen = new Set([from]);
  const queue = [from];
  while (queue.length) {
    const u = queue.shift()!;
    if (w.controller[u] === owner && u !== from) return u;
    for (const [v] of w.provinceById[u]!.neighbors) {
      if (!seen.has(v)) {
        seen.add(v);
        queue.push(v);
      }
    }
  }
  return w.capital[owner];
}

const hostileHere = (s: GameState, owner: number, pid: number) =>
  s.armies.some((a) => a.province === pid && !a.retreating && atWar(s, owner, a.owner));

function stepMovement(s: GameState) {
  for (const army of s.armies) {
    if (!army.path.length) continue;
    // an army locked in battle cannot leave (retreats can)
    if (!army.retreating && inBattle(s, army)) continue;
    const next = army.path[0];
    if (!army.retreating && !canEnter(s, army.owner, next)) {
      army.path = [];
      army.progress = 0;
      continue;
    }
    if (!army.retreating && army.progress === 0) {
      // a fort being taken here holds the march until it falls
      if (!frontierOk(s, army.owner, army.province, next)) continue;
      if (zocBlocked(s, army.owner, army.province, next)) {
        army.path = [];
        if (army.owner === s.player) emit(s, { faction: army.owner, kind: 'info', text: `${army.name}被敌军阻挡，无法进入${pname(s, next)}：先击败相邻的敌军`, province: next });
        continue;
      }
    }
    const total = distKm(s, army.province, next);
    const perDay = total / stepDays(s, army, army.province, next);
    army.progress += perDay * (army.retreating ? 1.2 : 1);
    if (army.progress < total) continue;
    army.crossedRiver = riverBetween(s, army.province, next) && !hasTrait(army, 'gunship');
    army.province = next;
    army.path.shift();
    army.progress = 0;
    if (army.retreating && !army.path.length) army.retreating = false;
    // walking into enemies stops the march: the battle starts here
    if (!army.retreating && hostileHere(s, army.owner, army.province)) army.path = [];
  }
}

// ---------------------------------------------------------------- units & armies

export function unitUnlocked(f: FactionState, u: UnitDef): boolean {
  return !u.requires_tech || f.techs[TECH[u.requires_tech].index] === 1;
}

export function armyWidth(army: Army) {
  return army.units.reduce((w, u) => w + UNITS[u.type].width, 0);
}

/** Rough fighting value used by the AI and the UI. */
export function unitPower(u: Unit): number {
  const d = UNITS[u.type];
  return ((d.soft + d.hard) * 0.6 + d.defense * 0.5) * (u.str / d.strength);
}

export function armyPower(army: Army): number {
  return army.units.reduce((p, u) => p + unitPower(u), 0);
}

/** Share of full strength left (units never heal). */
export function armyHealth(army: Army) {
  let str = 0, strMax = 0;
  for (const u of army.units) {
    str += u.str;
    strMax += UNITS[u.type].strength;
  }
  return { str: strMax ? str / strMax : 0 };
}

export function newArmy(s: GameState, owner: number, province: number, units: Unit[]): Army {
  const f = s.factions[owner];
  f.armyCounter++;
  const army: Army = {
    id: s.nextArmyId++,
    owner,
    name: `第${f.armyCounter}军团`,
    province,
    units,
    path: [],
    progress: 0,
    retreating: false,
    crossedRiver: false,
  };
  s.armies.push(army);
  return army;
}

export function freshUnit(type: number): Unit {
  const d = UNITS[type];
  return { type, str: d.strength };
}

/** Where new units can appear (GDD 11.6): our own capital and provinces with a military factory, without enemy armies. */
export function depots(s: GameState, owner: number): number[] {
  const w = s.world;
  const out: number[] = [];
  for (const p of w.map.provinces) {
    if (w.owner[p.id] !== owner || w.controller[p.id] !== owner) continue;
    // the capital always musters troops; elsewhere it takes a military factory
    if ((s.buildings[p.id * NB + BUILDING.mil.index] <= 0 && w.capital[owner] !== p.id) || hostileHere(s, owner, p.id)) continue;
    out.push(p.id);
  }
  return out;
}

/** Steps from the nearest of `sources` to every province (-1 = unreachable). */
function hops(s: GameState, sources: number[]): Int32Array {
  const d = new Int32Array(s.world.provinceById.length).fill(-1);
  const queue = [...sources];
  for (const x of sources) d[x] = 0;
  for (let i = 0; i < queue.length; i++) {
    const u = queue[i];
    for (const [v] of s.world.provinceById[u]!.neighbors) {
      if (d[v] >= 0) continue;
      d[v] = d[u] + 1;
      queue.push(v);
    }
  }
  return d;
}

/** Default deploy point: at war, the depot closest to the front; at peace, the capital or the depot nearest it. -1 = none. */
export function autoDepot(s: GameState, owner: number, list = depots(s, owner)): number {
  if (!list.length) return -1;
  const w = s.world;
  const enemies = enemiesOf(s, owner);
  let sources: number[] = [];
  if (enemies.length) {
    for (const p of w.map.provinces) {
      if (w.controller[p.id] !== owner) continue;
      if (p.neighbors.some(([q]) => enemies.includes(w.controller[q]))) sources.push(p.id);
    }
  }
  if (!sources.length) {
    if (list.includes(w.capital[owner])) return w.capital[owner];
    sources = [w.capital[owner]];
  }
  const d = hops(s, sources);
  const mil = (pid: number) => s.buildings[pid * NB + BUILDING.mil.index];
  let best = list[0];
  for (const pid of list) {
    const a = d[pid] < 0 ? 1e9 : d[pid], b = d[best] < 0 ? 1e9 : d[best];
    // ties: the capital first, then the bigger factory town
    const cap = (x: number) => (x === w.capital[owner] ? 1 : 0);
    if (a < b || (a === b && (cap(pid) > cap(best) || (cap(pid) === cap(best) && mil(pid) > mil(best))))) best = pid;
  }
  return best;
}

function deployProvince(s: GameState, owner: number, wanted: number): number {
  const list = depots(s, owner);
  if (wanted >= 0 && list.includes(wanted)) return wanted;
  return autoDepot(s, owner, list);
}

/** Put a finished unit on the map: join an idle army there with room, or form a new one. */
function deploy(s: GameState, owner: number, type: number, pid: number) {
  const width = UNITS[type].width;
  const host = s.armies.find(
    (a) => a.owner === owner && a.province === pid && !a.path.length && !a.retreating && armyWidth(a) + width <= ARMY_WIDTH,
  );
  if (host) host.units.push(freshUnit(type));
  else newArmy(s, owner, pid, [freshUnit(type)]);
}

export function mergeArmies(s: GameState, owner: number, ids: number[]): string | null {
  const group = s.armies.filter((a) => ids.includes(a.id) && a.owner === owner);
  if (group.length < 2) return '至少需要两支军团';
  const pid = group[0].province;
  if (group.some((a) => a.province !== pid || a.retreating)) return '只能合并同一省份里的军团';
  const [host, ...rest] = group;
  for (const a of rest) {
    host.units.push(...a.units);
    // a general in a merged army moves to the host if it has none
    const g = s.generals.find((x) => x.army === a.id);
    if (g) g.army = s.generals.some((x) => x.army === host.id) ? -1 : host.id;
  }
  s.armies = s.armies.filter((a) => !rest.includes(a));
  host.path = [];
  host.progress = 0;
  if (armyWidth(host) > ARMY_WIDTH) emit(s, { faction: owner, kind: 'info', text: `${host.name}超过 ${ARMY_WIDTH} 宽度，作战时多出的单位留作预备队` });
  return null;
}

export function splitArmy(s: GameState, owner: number, id: number): string | null {
  const a = s.armies.find((x) => x.id === id && x.owner === owner);
  if (!a) return '军团不存在';
  if (a.units.length < 2) return '只有一个单位，不能拆分';
  if (a.retreating) return '撤退中不能拆分';
  const half = a.units.splice(Math.ceil(a.units.length / 2));
  newArmy(s, owner, a.province, half);
  return null;
}

export function orderMove(s: GameState, owner: number, id: number, target: number): string | null {
  const a = s.armies.find((x) => x.id === id && x.owner === owner);
  if (!a) return '军团不存在';
  if (a.retreating) return '军团正在撤退';
  const path = findPath(s, a, target);
  if (!path) return canEnter(s, owner, target) ? '没有可以通行的路线' : '没有通行权：只能进入本国或交战国的省份';
  // leaving a battle: only toward a safe province of our own next door
  if (inBattle(s, a)) {
    const next = path[0];
    if (next === undefined) return null;
    if (s.world.controller[next] !== owner || hostileHere(s, owner, next)) return '交战中只能撤往相邻的、没有敌军的己方省份';
    a.path = path;
    a.progress = 0;
    a.retreating = true;
    return null;
  }
  // switching to a different first step resets the walk toward it
  if (a.path[0] !== path[0]) a.progress = 0;
  a.path = path;
  return null;
}

// ---------------------------------------------------------------- production

/** cyberware units get cheaper under a Vela trial contract */
const AUGMENTED = new Set(['commando', 'mech']);
export function unitCredits(f: FactionState, u: UnitDef): number {
  return Math.round(u.credits * (AUGMENTED.has(u.id) ? 1 + (f.mods.augment_cost ?? 0) : 1));
}

export function produceBlocker(f: FactionState, unit: number): string | null {
  const u = UNITS[unit];
  if (!u) return '兵种不存在';
  if (!unitUnlocked(f, u)) return `需要科技：${TECH[u.requires_tech!]?.name ?? u.requires_tech}`;
  return null;
}

/** Change where an order's units appear: a depot, or -1 for automatic. */
export function setDeploy(s: GameState, fi: number, uid: number, province: number): string | null {
  const item = s.factions[fi].production.find((q) => q.uid === uid);
  if (!item) return '生产队列里没有这个项目';
  if (province >= 0 && !depots(s, fi).includes(province)) return '只能在有军工厂、没有敌军的己方省份出兵';
  item.deploy = province;
  return null;
}

export function queueProduction(s: GameState, fi: number, unit: number, count: number, deploy: number): string | null {
  const f = s.factions[fi];
  const why = produceBlocker(f, unit);
  if (why) return why;
  f.production.push({ uid: s.nextUid++, unit, count: Math.max(1, Math.min(99, Math.round(count))), progress: 0, paid: false, deploy });
  return null;
}

function stepProduction(s: GameState, f: FactionState) {
  let left = f.stats.industry;
  const done: ProductionItem[] = [];
  for (const item of f.production) {
    const u = UNITS[item.unit];
    // industry flows down the queue: the first item fills up before the next gets any
    while (left > 0 && item.count > 0) {
      if (!item.paid) {
        const cost = unitCredits(f, u);
        if (f.credits < cost) break;
        f.credits -= cost;
        item.paid = true;
      }
      const put = Math.min(u.industry - item.progress, left);
      item.progress += put;
      left -= put;
      if (item.progress < u.industry - 1e-6) break;
      // no factory left to roll out of: the finished unit waits
      const at = deployProvince(s, f.index, item.deploy);
      if (at < 0) break;
      deploy(s, f.index, item.unit, at);
      item.count--;
      item.progress = 0;
      item.paid = false;
    }
    if (item.count <= 0) done.push(item);
    if (left <= 0) break;
  }
  if (done.length) f.production = f.production.filter((x) => !done.includes(x));
}

// ---------------------------------------------------------------- combat

export function inBattle(s: GameState, army: Army) {
  return !army.retreating && s.battles.some((b) => b.province === army.province && (b.attacker === army.owner || b.defender === army.owner));
}

function frontLine(units: Unit[], width: number) {
  const front: Unit[] = [];
  const back: Unit[] = [];
  let w = 0, bw = 0;
  const ready = units.filter((u) => u.str > 0).sort((a, b) => b.str - a.str);
  for (const u of ready) {
    const d = UNITS[u.type];
    if (d.trait === 'artillery') {
      if (bw + d.width <= width / 2) (back.push(u), (bw += d.width));
    } else if (w + d.width <= width) (front.push(u), (w += d.width));
  }
  return { front, back };
}

interface Side {
  owner: number;
  armies: Army[];
  units: Unit[];
}

function sideAttack(s: GameState, side: Side, enemy: Side, pid: number, attacking: boolean, front: Unit[], back: Unit[], enemyFront: Unit[], bonus: Map<Unit, { atk: number; def: number }>) {
  const w = s.world;
  const p = w.provinceById[pid]!;
  const f = s.factions[side.owner];
  const m = f.mods;
  let hardness = 0, ew = 0;
  for (const u of enemyFront) {
    const d = UNITS[u.type];
    hardness += d.hardness * d.width;
    ew += d.width;
  }
  hardness = ew ? hardness / ew : 0;
  const urban = p.terrain === 'urban' || w.dev[pid] >= 6;
  const fort = s.buildings[pid * NB + BUILDING.fort.index];
  const enemyEcm = s.buildings[pid * NB + BUILDING.ecm.index] > 0 && w.controller[pid] === enemy.owner;
  const enemyCyber = enemy.units.some((u) => UNITS[u.type].trait === 'cyber' && u.str > 0);
  const riverPenalty = attacking && side.armies.some((a) => a.crossedRiver);
  let total = 0;
  for (const u of [...front, ...back]) {
    const d = UNITS[u.type];
    let atk = (d.soft * (1 + (m.soft_attack ?? 0)) * (1 - hardness) + d.hard * (1 + (m.hard_attack ?? 0)) * hardness) * (u.str / d.strength);
    atk *= 1 + (m.combat ?? 0) + (bonus.get(u)?.atk ?? 0);
    if (d.trait === 'artillery') atk *= 1 + (m.artillery ?? 0);
    if (d.trait === 'urban' && urban) atk *= 1.2;
    if (urban) atk *= 1 + (m.urban_combat ?? 0);
    if (d.trait === 'plains' && (p.terrain === 'plains' || p.terrain === 'desert')) atk *= 1.15;
    if (d.trait === 'garrison' && !attacking && w.controller[pid] === side.owner) atk *= 1.25;
    if ((d.trait === 'drone' || d.trait === 'gunship') && enemyEcm) atk *= 0.5;
    if (d.trait === 'drone' && enemyCyber) atk *= 0.7;
    if (attacking) {
      if (d.trait !== 'drone') atk *= TERRAIN_ATTACK[p.terrain];
      atk /= 1 + 0.15 * fort;
      if (riverPenalty && d.trait !== 'gunship' && d.trait !== 'drone') atk *= RIVER_ATTACK;
    }
    total += atk;
  }
  return total * (0.85 + 0.3 * rand(s));
}

function applyDamage(s: GameState, dmg: number, front: Unit[], target: Side, bonus: number, general: Map<Unit, { atk: number; def: number }>): number {
  const m = s.factions[target.owner].mods;
  let def = 0, w = 0;
  for (const u of front) {
    const d = UNITS[u.type];
    let dd = d.defense * (1 + (m.defense ?? 0));
    if (d.hardness >= 0.5) dd *= 1 + (m.armor ?? 0);
    def += dd * d.width;
    w += d.width;
  }
  if (!w) return 0;
  def /= w;
  const dealt = ((dmg * 100) / (100 + def)) * DAMAGE_SCALE * bonus;
  let lost = 0;
  for (const u of front) {
    const share = (dealt * UNITS[u.type].width) / w / (1 + (general.get(u)?.def ?? 0));
    const l = Math.min(u.str, share);
    u.str -= l;
    lost += l;
  }
  return lost;
}

/** The armies of one side that fight today: the strongest few, the rest wait in the province. */
export function engagedArmies(armies: Army[]): Army[] {
  return [...armies].sort((a, b) => armyPower(b) - armyPower(a)).slice(0, ENGAGED_ARMIES);
}

function stepCombat(s: GameState) {
  const w = s.world;
  const byProvince = new Map<number, Army[]>();
  for (const a of s.armies) {
    if (a.retreating || !a.units.length) continue;
    const list = byProvince.get(a.province) ?? [];
    list.push(a);
    byProvince.set(a.province, list);
  }
  const battles: Battle[] = [];
  for (const [pid, armies] of byProvince) {
    const owners = [...new Set(armies.map((a) => a.owner))];
    if (owners.length < 2) continue;
    // find a warring pair; the controller of the province defends if involved
    let A = -1, D = -1;
    for (const x of owners) for (const y of owners) if (A < 0 && atWar(s, x, y)) (A = x), (D = y);
    if (A < 0) continue;
    if (w.controller[pid] === A || (w.controller[pid] !== D && w.owner[pid] === A)) [A, D] = [D, A];
    const prev = s.battles.find((b) => b.province === pid && b.attacker === A && b.defender === D);
    const battle: Battle = prev ?? { province: pid, attacker: A, defender: D, start: s.day, lossA: 0, lossD: 0 };
    if (!prev) emit(s, { faction: D, kind: 'battle', text: `${fname(s, A)}在${pname(s, pid)}发起进攻`, province: pid });

    const sideOf = (o: number): Side => {
      const list = engagedArmies(armies.filter((a) => a.owner === o));
      return { owner: o, armies: list, units: list.flatMap((a) => a.units) };
    };
    const att = sideOf(A), dfd = sideOf(D);
    const width = COMBAT_WIDTH[w.provinceById[pid]!.terrain];
    const fa = frontLine(att.units, width), fd = frontLine(dfd.units, width);
    // generals lift the units of the army they lead
    const gb = new Map<Unit, { atk: number; def: number }>();
    for (const a of [...att.armies, ...dfd.armies]) {
      const b = armyBonus(s, a);
      if (b.atk || b.def) for (const u of a.units) gb.set(u, b);
    }
    if (fa.front.length + fa.back.length > 0 && fd.front.length + fd.back.length > 0) {
      const dmgA = sideAttack(s, att, dfd, pid, true, fa.front, fa.back, fd.front, gb);
      const dmgD = sideAttack(s, dfd, att, pid, false, fd.front, fd.back, fa.front, gb);
      const cyberA = att.units.some((u) => UNITS[u.type].trait === 'cyber' && u.str > 0) ? 1.15 : 1;
      const cyberD = dfd.units.some((u) => UNITS[u.type].trait === 'cyber' && u.str > 0) ? 1.15 : 1;
      // artillery is only hit when nothing stands in front of it
      battle.lossD += applyDamage(s, dmgA, fd.front.length ? fd.front : fd.back, dfd, cyberA, gb);
      battle.lossA += applyDamage(s, dmgD, fa.front.length ? fa.front : fa.back, att, cyberD, gb);
    }
    // units at zero strength are gone; an army with nothing left disbands
    for (const army of [...att.armies, ...dfd.armies]) {
      army.units = army.units.filter((u) => u.str > 0.5);
      if (!army.units.length) emit(s, { faction: army.owner, kind: 'battle', text: `${army.name}在${pname(s, pid)}全军覆没`, province: pid });
    }
    const standing = (o: number) => armies.some((a) => a.owner === o && a.units.length && !a.retreating);
    const aliveA = standing(A), aliveD = standing(D);
    if (aliveA && aliveD) battles.push(battle);
    else {
      const winner = aliveA ? A : D;
      const loser = aliveA ? D : A;
      const text = `${pname(s, pid)}战役：${fname(s, winner)}获胜（损失 ${Math.round(aliveA ? battle.lossA : battle.lossD)} / 歼敌 ${Math.round(aliveA ? battle.lossD : battle.lossA)}）`;
      emit(s, { faction: winner, kind: 'battle', text, province: pid });
      emit(s, { faction: loser, kind: 'battle', text, province: pid });
      if (winner === s.player) awardMerit(s, MERIT.battle);
    }
  }
  s.battles = battles;
  s.armies = s.armies.filter((a) => a.units.length > 0);
  checkGenerals(s);
}

// ---------------------------------------------------------------- occupation

export function occupationDays(s: GameState, pid: number): number {
  const w = s.world;
  const fort = s.buildings[pid * NB + BUILDING.fort.index];
  // v0.8: a few days for open land, more for forts, cities and capitals (GDD 11.3)
  const city = w.dev[pid] >= 6 || w.provinceById[pid]!.terrain === 'urban' ? 2 : 0;
  return 3 + fort * 3 + city + (w.capital[w.owner[pid]] === pid ? 5 : 0);
}

function stepOccupation(s: GameState) {
  const w = s.world;
  const present = new Map<number, Set<number>>();
  for (const a of s.armies) {
    // armies marching through count too: open land falls as they pass
    if (a.retreating) continue;
    const set = present.get(a.province) ?? new Set<number>();
    set.add(a.owner);
    present.set(a.province, set);
  }
  for (const p of w.map.provinces) {
    const pid = p.id;
    const owners = present.get(pid);
    const c = w.controller[pid];
    let taker = -1;
    if (owners && !owners.has(c) && ![...owners].some((x) => [...owners].some((y) => atWar(s, x, y)))) {
      // prefer the rightful owner taking it back
      for (const o of owners) if (atWar(s, o, c) && (taker < 0 || o === w.owner[pid])) taker = o;
    }
    if (taker < 0) {
      s.occ[pid] = 0;
      s.occBy[pid] = -1;
      continue;
    }
    if (s.occBy[pid] !== taker) {
      s.occBy[pid] = taker;
      s.occ[pid] = 0;
    }
    const days = occupationDays(s, pid) * (taker === w.owner[pid] ? 0.5 : 1);
    s.occ[pid] = days > 0 ? s.occ[pid] + 1 / days : 1;
    if (s.occ[pid] < 1) continue;
    w.controller[pid] = taker;
    s.occ[pid] = 0;
    s.occBy[pid] = -1;
    const back = taker === w.owner[pid];
    const text = back ? `收复${p.name_zh}` : `占领${p.name_zh}`;
    emit(s, { faction: taker, kind: 'occupied', text, province: pid });
    if (!back) emit(s, { faction: c, kind: 'occupied', text: `${p.name_zh}被${fname(s, taker)}占领`, province: pid });
    if (!back && taker === s.player) awardMerit(s, MERIT.occupy);
  }
}

// ---------------------------------------------------------------- upkeep

export function armyUpkeep(s: GameState, owner: number): { upkeep: number; units: number } {
  let upkeep = 0, units = 0;
  for (const a of s.armies) {
    if (a.owner !== owner) continue;
    for (const u of a.units) {
      upkeep += UNITS[u.type].credits * UPKEEP_RATE;
      units++;
    }
  }
  return { upkeep, units };
}

// ---------------------------------------------------------------- daily step

export function stepMilitary(s: GameState) {
  for (const f of s.factions) if (f.alive) stepProduction(s, f);
  stepMovement(s);
  stepCombat(s);
  stepOccupation(s);
  checkCapitulation(s);
}

// ---------------------------------------------------------------- 2071 starting forces

/** Starting armies: sized by military industry, placed on the borders that matter. */
export function seedArmies(s: GameState) {
  const w = s.world;
  const U = (id: string) => UNITS.findIndex((u) => u.id === id);
  for (const f of s.factions) {
    const fi = f.index;
    const owned = ownedProvinces(s, fi);
    if (!owned.length) continue;
    let mil = 0;
    for (const pid of owned) mil += s.buildings[pid * NB + BUILDING.mil.index];
    const n = Math.max(3, Math.round(mil * 0.7 * w.armyScale[fi]));
    const units: Unit[] = [];
    for (let i = 0; i < n; i++) {
      const r = i % 8;
      const type = r < 4 ? U('infantry') : r < 6 ? U('militia') : r === 6 ? U('artillery') : U('armor');
      units.push(freshUnit(type));
    }
    // frontier provinces, those facing an enemy first, then by development
    const enemies = new Set(enemiesOf(s, fi));
    const border = owned
      .map((pid) => {
        const nbs = w.provinceById[pid]!.neighbors.map(([q]) => w.owner[q]).filter((o) => o !== fi && o !== NO_OWNER);
        const score = nbs.some((o) => enemies.has(o)) ? 100 : nbs.length ? 10 : 0;
        return { pid, score: score + w.dev[pid] };
      })
      .filter((x) => x.score >= 10)
      .sort((a, b) => b.score - a.score);
    const spots = [w.capital[fi], ...border.map((b) => b.pid)];
    const atWarNow = enemies.size > 0;
    let k = 0;
    while (units.length) {
      const batch: Unit[] = [];
      let width = 0;
      const cap = atWarNow ? 18 : 12;
      while (units.length && width + UNITS[units[0].type].width <= cap) {
        width += UNITS[units[0].type].width;
        batch.push(units.shift()!);
      }
      // at war the first armies go to the front, otherwise spread along the border
      const spot = atWarNow && border.length && border[0].score >= 100 ? (k === 0 && border.length > 1 ? spots[0] : border[k % Math.min(border.length, 4)].pid) : spots[k % spots.length];
      newArmy(s, fi, spot, batch);
      k++;
    }
  }
}
