// Cyber operations, paid for with the cyber-op points that build up from the
// compute not spent on research. Defined in data/cyber_ops.csv.
import { BUILDING, BUILDINGS, CYBER_OPS, NB } from './defs';
import { emit } from './engine';
import { addRelation } from './diplomacy';
import { atWar, armyHealth } from './military';
import { rand } from './rng';
import type { GameState } from './state';

const nO = () => CYBER_OPS.length;
const fname = (s: GameState, i: number) => s.world.factions[i]?.name ?? '?';

export const cyberReadyIn = (s: GameState, fi: number, op: number) => Math.max(0, s.cyberReady[fi * nO() + op] - s.day);

/** Faction a cyber op hits, by target kind. */
function targetFaction(s: GameState, op: number, target: number): number {
  const kind = CYBER_OPS[op].target;
  if (kind === 'faction') return target;
  if (kind === 'army') return s.armies.find((a) => a.id === target)?.owner ?? -1;
  return s.world.controller[target] ?? -1;
}

/** Success chance: 70% + our network attack − their defence − 3% per network node they run. */
export function cyberChance(s: GameState, fi: number, victim: number): number {
  const a = s.factions[fi], d = s.factions[victim];
  if (!d) return 0;
  let nodes = 0;
  for (const p of s.world.map.provinces) if (s.world.owner[p.id] === victim) nodes += s.buildings[p.id * NB + BUILDING.netnode.index];
  const c = 0.7 + (a.mods.cyber_attack ?? 0) - (d.mods.cyber_defense ?? 0) - 0.03 * nodes;
  return Math.max(0.1, Math.min(0.95, c));
}

/** Why `fi` cannot run `op` on `target` now, or null. */
export function cyberBlocker(s: GameState, fi: number, op: number, target: number): string | null {
  const def = CYBER_OPS[op];
  if (!def) return '行动不存在';
  const f = s.factions[fi];
  const victim = targetFaction(s, op, target);
  if (victim < 0 || victim === fi) return '目标无效';
  if (def.target !== 'faction' && !atWar(s, fi, victim)) return '只能对交战国使用';
  if (def.target === 'province' && s.world.owner[target] === fi) return '这是我们自己的省份';
  const wait = cyberReadyIn(s, fi, op);
  if (wait > 0) return `冷却中，还有 ${wait} 天`;
  if (f.credits < def.cost) return `需要 ${def.cost} 信用点`;
  return null;
}

/** The most valuable building in a province (by cost), or -1. */
function bestBuilding(s: GameState, pid: number): number {
  let best = -1;
  for (const b of BUILDINGS) if (s.buildings[pid * NB + b.index] > 0 && (best < 0 || b.cost > BUILDINGS[best].cost)) best = b.index;
  return best;
}

/** Run a cyber op. Points and cooldown are spent either way; returns an error, or null with the result as an event. */
export function runCyberOp(s: GameState, fi: number, op: number, target: number): string | null {
  const why = cyberBlocker(s, fi, op, target);
  if (why) return why;
  const def = CYBER_OPS[op];
  const f = s.factions[fi];
  const victim = targetFaction(s, op, target);
  f.credits -= def.cost;
  s.cyberReady[fi * nO() + op] = s.day + def.cooldown;
  const w = s.world;
  const where = def.target === 'province' ? w.provinceById[target]!.name_zh : def.target === 'army' ? s.armies.find((a) => a.id === target)!.name : fname(s, victim);
  if (rand(s) >= cyberChance(s, fi, victim)) {
    if (!atWar(s, fi, victim)) addRelation(s, fi, victim, -15);
    emit(s, { faction: fi, kind: 'cyber', text: `${def.name}失败：${where}的防火墙拦下了入侵` });
    emit(s, { faction: victim, kind: 'cyber', text: `挫败了${fname(s, fi)}对${where}的${def.name}` });
    return null;
  }
  let detail = '';
  switch (def.id) {
    case 'sabotage': {
      const b = bestBuilding(s, target);
      s.sabotaged[target] = b;
      s.sabotageUntil[target] = s.day + def.days;
      detail = b >= 0 ? `${BUILDINGS[b].name}停工 ${def.days} 天` : '没有可以瘫痪的建筑';
      break;
    }
    case 'jam':
      s.jamUntil[target] = s.day + def.days;
      detail = `守军行军速度减半 ${def.days} 天`;
      break;
    case 'intrusion': {
      const army = s.armies.find((a) => a.id === target)!;
      for (const u of army.units) u.str = Math.max(1, u.str * 0.9);
      detail = `兵力降到 ${Math.round(armyHealth(army).str * 100)}%`;
      break;
    }
    case 'propaganda':
      s.factions[victim].stability = Math.max(0, s.factions[victim].stability - 5);
      if (!atWar(s, fi, victim)) addRelation(s, fi, victim, -5);
      detail = '稳定度 −5';
      break;
  }
  emit(s, { faction: fi, kind: 'cyber', text: `${def.name}成功：${where}，${detail}`, province: def.target === 'province' ? target : undefined });
  emit(s, { faction: victim, kind: 'cyber', text: `遭到${fname(s, fi)}的${def.name}：${where}，${detail}`, province: def.target === 'province' ? target : undefined });
  return null;
}

/** The building index knocked out in `pid` today, or -1. */
export const sabotagedBuilding = (s: GameState, pid: number) => (s.sabotageUntil[pid] > s.day ? s.sabotaged[pid] : -1);
export const jammed = (s: GameState, pid: number) => s.jamUntil[pid] > s.day;
