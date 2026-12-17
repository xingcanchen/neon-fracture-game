// Out-of-match progression: merit, generals and doctrines. The profile lives on
// the main thread (saved locally); a match only sees the loadout it starts with.
import generalsData from '../../data/generals.json';
import doctrinesData from '../../data/doctrines.json';
import { parseEffects, type Effect } from './defs';
import { emit } from './engine';
import type { Army, GameState } from './state';

export type GeneralStyle = 'assault' | 'hold' | 'balanced';

export interface GeneralDef {
  index: number;
  id: string;
  name: string;
  name_en: string;
  style: GeneralStyle;
  /** owned from the first launch */
  start?: boolean;
  bio: string;
}

export type DoctrineBranch = 'economy' | 'industry' | 'military';

export interface DoctrineDef {
  id: string;
  name: string;
  branch: DoctrineBranch;
  tier: number;
  cost: number;
  effects: Effect[];
  desc: string;
}

export const GENERALS: GeneralDef[] = (generalsData as Omit<GeneralDef, 'index'>[]).map((g, index) => ({ ...g, index }));
export const GENERAL = Object.fromEntries(GENERALS.map((g) => [g.id, g])) as Record<string, GeneralDef>;
export const DOCTRINES: DoctrineDef[] = (doctrinesData as (Omit<DoctrineDef, 'effects'> & { effects: string })[]).map((d) => ({
  ...d,
  effects: parseEffects(d.effects),
}));
export const DOCTRINE = Object.fromEntries(DOCTRINES.map((d) => [d.id, d])) as Record<string, DoctrineDef>;

export const STYLE_NAMES: Record<GeneralStyle, string> = { assault: '突击', hold: '坚守', balanced: '全能' };
/** attack and defence bonus per level, by style */
export const STYLE_BONUS: Record<GeneralStyle, { atk: number; def: number }> = {
  assault: { atk: 0.08, def: 0.03 },
  hold: { atk: 0.03, def: 0.08 },
  balanced: { atk: 0.06, def: 0.06 },
};
export const MAX_LEVEL = 5;
/** merit to go from level i to i+1 */
export const LEVEL_COST = [0, 100, 200, 350, 550];
export const RECRUIT_COST = 150;
/** lifetime merit needed for each doctrine tier */
export const TIER_MERIT = [0, 0, 300, 800, 1600];
export const BRANCH_NAMES: Record<DoctrineBranch, string> = { economy: '经济', industry: '工业', military: '军事' };
/** days a general is out after their army is wiped out */
export const WOUND_DAYS = 30;

export const MERIT = { battle: 3, occupy: 2, capitulation: 40, campaignFirst: 150, campaignRepeat: 40 };

export function generalBonus(style: GeneralStyle, level: number) {
  const b = STYLE_BONUS[style];
  return { atk: b.atk * level, def: b.def * level };
}

// ---------------------------------------------------------------- profile (main thread)

export interface Profile {
  merit: number;
  /** lifetime merit, never spent: unlocks doctrine tiers */
  totalMerit: number;
  /** owned generals and their level */
  generals: Record<string, number>;
  doctrines: string[];
  /** campaign levels won at least once */
  cleared: string[];
}

export function newProfile(): Profile {
  const generals: Record<string, number> = {};
  for (const g of GENERALS) if (g.start) generals[g.id] = 1;
  return { merit: 0, totalMerit: 0, generals, doctrines: [], cleared: [] };
}

export function earn(p: Profile, n: number): Profile {
  return { ...p, merit: p.merit + n, totalMerit: p.totalMerit + n };
}

export function upgradeBlocker(p: Profile, id: string): string | null {
  const lv = p.generals[id];
  if (!lv) return '还没有招募';
  if (lv >= MAX_LEVEL) return '已经满级';
  if (p.merit < LEVEL_COST[lv]) return `需要 ${LEVEL_COST[lv]} 战功`;
  return null;
}

export function upgradeGeneral(p: Profile, id: string): Profile {
  if (upgradeBlocker(p, id)) return p;
  const lv = p.generals[id];
  return { ...p, merit: p.merit - LEVEL_COST[lv], generals: { ...p.generals, [id]: lv + 1 } };
}

export function recruitBlocker(p: Profile, id: string): string | null {
  if (p.generals[id]) return '已经招募';
  if (p.merit < RECRUIT_COST) return `需要 ${RECRUIT_COST} 战功`;
  return null;
}

export function recruitGeneral(p: Profile, id: string): Profile {
  if (recruitBlocker(p, id)) return p;
  return { ...p, merit: p.merit - RECRUIT_COST, generals: { ...p.generals, [id]: 1 } };
}

export function doctrineBlocker(p: Profile, id: string): string | null {
  const d = DOCTRINE[id];
  if (!d) return '国策不存在';
  if (p.doctrines.includes(id)) return '已经拥有';
  if (p.totalMerit < TIER_MERIT[d.tier]) return `累计战功达到 ${TIER_MERIT[d.tier]} 后解锁`;
  const prev = DOCTRINES.find((x) => x.branch === d.branch && x.tier === d.tier - 1);
  if (prev && !p.doctrines.includes(prev.id)) return `需要先拥有「${prev.name}」`;
  if (p.merit < d.cost) return `需要 ${d.cost} 战功`;
  return null;
}

export function buyDoctrine(p: Profile, id: string): Profile {
  if (doctrineBlocker(p, id)) return p;
  return { ...p, merit: p.merit - DOCTRINE[id].cost, doctrines: [...p.doctrines, id] };
}

// ---------------------------------------------------------------- in the match

/** What the player brings into a match. */
export interface Loadout {
  generals: { id: string; level: number }[];
  doctrines: string[];
}

export const loadoutOf = (p: Profile): Loadout => ({
  generals: Object.entries(p.generals).map(([id, level]) => ({ id, level })),
  doctrines: [...p.doctrines],
});

/** Start of a match: the player's generals join, doctrines apply to the player faction. */
export function applyLoadout(s: GameState, l: Loadout | undefined) {
  if (!l || s.player < 0) return;
  const f = s.factions[s.player];
  s.generals = l.generals
    .filter((g) => GENERAL[g.id])
    .map((g) => ({ general: GENERAL[g.id].index, level: Math.max(1, Math.min(MAX_LEVEL, g.level)), army: -1, woundedUntil: 0 }));
  for (const id of l.doctrines) {
    for (const e of DOCTRINE[id]?.effects ?? []) {
      if (e.key === 'start_credits') f.credits += e.value;
      else if (e.key === 'stability') f.stability += e.value;
      if (e.key !== 'start_credits') f.mods[e.key] = (f.mods[e.key] ?? 0) + e.value;
    }
  }
}

/** The general leading `army`, if any. */
export function generalOf(s: GameState, army: Army) {
  return s.generals.find((g) => g.army === army.id);
}

/** Attack / defence bonus an army gets from its general. */
export function armyBonus(s: GameState, army: Army) {
  const g = generalOf(s, army);
  return g ? generalBonus(GENERALS[g.general].style, g.level) : { atk: 0, def: 0 };
}

export function assignGeneral(s: GameState, fi: number, armyId: number, general: number): string | null {
  if (fi !== s.player) return '只有玩家有将领';
  const army = s.armies.find((a) => a.id === armyId && a.owner === fi);
  if (!army) return '军团不存在';
  const current = generalOf(s, army);
  if (general < 0) {
    if (current) current.army = -1;
    return null;
  }
  const g = s.generals.find((x) => x.general === general);
  if (!g) return '没有这位将领';
  if (g.woundedUntil > s.day) return `负伤中，还有 ${g.woundedUntil - s.day} 天`;
  if (current) current.army = -1;
  // a general moves from their old army to this one
  g.army = army.id;
  return null;
}

/** Armies that disappeared take their general out of action for a while. */
export function checkGenerals(s: GameState) {
  for (const g of s.generals) {
    if (g.army < 0 || s.armies.some((a) => a.id === g.army)) continue;
    g.army = -1;
    g.woundedUntil = s.day + WOUND_DAYS;
    emit(s, { faction: s.player, kind: 'battle', text: `${GENERALS[g.general].name}所在的军团全军覆没，将领负伤，${WOUND_DAYS} 天后归队` });
  }
}

export function awardMerit(s: GameState, n: number) {
  if (s.player >= 0) s.merit += n;
}
