// Effects shared by in-match national focuses and events (GDD 14.0).
// "credits:0.1;prod:-0.1@60;money:500;build:mil:3;army:infantry:3;relation:charter:-15"
import { BUILDING, NB, UNIT, describeEffect } from './defs';
import { buildBlocker, emit, recomputeLevels } from './engine';
import { ARMY_WIDTH, autoDepot, freshUnit, newArmy } from './military';
import { addRelation } from './diplomacy';
import type { GameState, Unit } from './state';

export interface Fx {
  key: string;
  value: number;
  /** building / unit / faction id for build, army and relation */
  target?: string;
  /** a timed modifier lasting this many days */
  days?: number;
}

/** effects that happen once instead of becoming a modifier */
const INSTANT = new Set(['money', 'stability_now', 'infamy']);

export function parseFx(text: string): Fx[] {
  if (!text) return [];
  return text
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((part) => {
      const seg = part.split(':').map((x) => x.trim());
      if (seg[0] === 'build' || seg[0] === 'army' || seg[0] === 'relation') {
        return { key: seg[0], target: seg[1], value: Number(seg[2]) };
      }
      const [v, d] = seg[1].split('@');
      return d ? { key: seg[0], value: Number(v), days: Number(d) } : { key: seg[0], value: Number(v) };
    });
}

/** Problems with an effect list from the data files, for the consistency tests. */
export function fxErrors(fx: Fx[], factionIds: string[]): string[] {
  const out: string[] = [];
  for (const e of fx) {
    if (!Number.isFinite(e.value)) out.push(`${e.key}: not a number`);
    if (e.key === 'build' && !BUILDING[e.target!]) out.push(`unknown building ${e.target}`);
    if (e.key === 'army' && !UNIT[e.target!]) out.push(`unknown unit ${e.target}`);
    if (e.key === 'relation' && !factionIds.includes(e.target!)) out.push(`unknown faction ${e.target}`);
    if (e.days !== undefined && (!(e.days > 0) || INSTANT.has(e.key))) out.push(`${e.key}: bad duration`);
  }
  return out;
}

/** `factionName` turns a faction id into its name for relation effects. */
export function describeFx(e: Fx, factionName: (id: string) => string = (id) => id): string {
  const sign = e.value >= 0 ? '+' : '−';
  const v = Math.abs(e.value);
  switch (e.key) {
    case 'money':
      return `${e.value >= 0 ? '获得' : '花费'} ${v} 信用点`;
    case 'stability_now':
      return `当前稳定度 ${sign}${v}`;
    case 'infamy':
      return `侵略度 ${sign}${v}`;
    case 'build':
      return `免费建成 ${v} 座${BUILDING[e.target!]?.name ?? e.target}`;
    case 'army':
      return `新军团：${v} 个${UNIT[e.target!]?.name ?? e.target}`;
    case 'relation':
      return `与${factionName(e.target!)}关系 ${sign}${v}`;
  }
  const text = describeEffect({ key: e.key, value: e.value });
  return e.days ? `${text}（${e.days} 天）` : text;
}

/** Free buildings: forts on the border first, anything else in the most developed provinces. */
function placeBuildings(s: GameState, fi: number, id: string, n: number): number {
  const b = BUILDING[id];
  if (!b) return 0;
  const w = s.world;
  const f = s.factions[fi];
  const border = (pid: number) => w.provinceById[pid]!.neighbors.some(([q]) => w.owner[q] !== fi && w.owner[q] >= 0);
  const list = w.map.provinces
    .map((p) => p.id)
    .filter((pid) => w.owner[pid] === fi && w.controller[pid] === fi)
    .sort((a, c) => (b.id === 'fort' ? Number(border(c)) - Number(border(a)) : 0) || w.dev[c] - w.dev[a] || a - c);
  let placed = 0;
  // spread them out: one per province per round
  for (let round = 0; placed < n && round < n; round++) {
    let any = false;
    for (const pid of list) {
      if (placed >= n) break;
      if (buildBlocker(s, f, pid, b.index)) continue;
      s.buildings[pid * NB + b.index]++;
      recomputeLevels(s, pid);
      placed++;
      any = true;
    }
    if (!any) break;
  }
  return placed;
}

function spawnArmy(s: GameState, fi: number, id: string, n: number) {
  const u = UNIT[id];
  const at = autoDepot(s, fi);
  if (!u || at < 0) return;
  let units: Unit[] = [];
  for (let i = 0; i < n; i++) {
    if ((units.length + 1) * u.width > ARMY_WIDTH) {
      newArmy(s, fi, at, units);
      units = [];
    }
    units.push(freshUnit(u.index));
  }
  if (units.length) newArmy(s, fi, at, units);
}

export function applyFx(s: GameState, fi: number, fx: Fx[]) {
  const f = s.factions[fi];
  for (const e of fx) {
    switch (e.key) {
      case 'money':
        f.credits += e.value;
        break;
      case 'stability_now':
        f.stability = Math.max(0, Math.min(100, f.stability + e.value));
        break;
      case 'infamy':
        f.infamy = Math.max(0, f.infamy + e.value);
        break;
      case 'build': {
        const placed = placeBuildings(s, fi, e.target!, e.value);
        if (placed < e.value) emit(s, { faction: fi, kind: 'info', text: `没有足够的空位：只建成 ${placed} 座${BUILDING[e.target!]?.name ?? ''}` });
        break;
      }
      case 'army':
        spawnArmy(s, fi, e.target!, e.value);
        break;
      case 'relation': {
        const j = s.world.factionIndex.get(e.target!);
        if (j !== undefined && j !== fi) addRelation(s, fi, j, e.value);
        break;
      }
      default:
        f.mods[e.key] = (f.mods[e.key] ?? 0) + e.value;
        if (e.days) f.timed.push({ key: e.key, value: e.value, until: s.day + e.days });
    }
  }
}

/** Take timed modifiers off when they run out. */
export function stepTimed(s: GameState) {
  for (const f of s.factions) {
    if (!f.timed.length) continue;
    const left = [];
    for (const t of f.timed) {
      if (t.until > s.day) left.push(t);
      else f.mods[t.key] = (f.mods[t.key] ?? 0) - t.value;
    }
    f.timed = left;
  }
}

