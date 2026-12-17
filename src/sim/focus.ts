// In-match national focuses (GDD 14.0): one at a time, data in data/focuses.json.
import focusData from '../../data/focuses.json';
import { applyFx, parseFx, type Fx } from './effects';
import { emit } from './engine';
import { enemiesOf } from './military';
import { rand } from './rng';
import type { FactionState, GameState } from './state';

export type FocusTag = 'economy' | 'industry' | 'military' | 'politics';

export interface FocusDef {
  index: number;
  id: string;
  name: string;
  /** faction id, '' = the generic tree everyone has */
  faction: string;
  tag: FocusTag;
  /** position in the tree */
  x: number;
  y: number;
  /** each entry must be done; 'a|b' = either */
  requires: string[];
  /** taking this one locks these for good */
  exclusive: string[];
  days: number;
  effects: Fx[];
  /** AI weight */
  ai: number;
  desc: string;
}

export const FOCUS_DAYS = 35;

interface RawFocus {
  id: string;
  name: string;
  faction: string;
  tag: FocusTag;
  x: number;
  y: number;
  requires?: string[];
  exclusive?: string[];
  days?: number;
  effects: string;
  ai?: number;
  desc: string;
}

export const FOCUSES: FocusDef[] = (focusData as RawFocus[]).map((r, index) => ({
  index,
  id: r.id,
  name: r.name,
  faction: r.faction,
  tag: r.tag,
  x: r.x,
  y: r.y,
  requires: r.requires ?? [],
  exclusive: r.exclusive ?? [],
  days: r.days ?? FOCUS_DAYS,
  effects: parseFx(r.effects),
  ai: r.ai ?? 1,
  desc: r.desc,
}));
const BY_ID = new Map(FOCUSES.map((x) => [x.id, x]));

export const focusById = (id: string) => BY_ID.get(id);
export const focusDone = (f: FactionState, id: string) => f.focusDone.includes(BY_ID.get(id)?.index ?? -1);

/** Why `f` cannot start focus `i`, or null. */
export function focusBlocker(s: GameState, f: FactionState, i: number): string | null {
  const d = FOCUSES[i];
  if (!d) return '国策不存在';
  if (s.campaign) return '战役里没有国策';
  if (d.faction && d.faction !== f.id) return '不是本国国策';
  if (f.focusDone.includes(i)) return '已完成';
  if (f.focus?.focus === i) return '进行中';
  const taken = d.exclusive.find((id) => focusDone(f, id) || f.focus?.focus === BY_ID.get(id)?.index);
  if (taken) return `和「${BY_ID.get(taken)?.name}」互斥`;
  for (const req of d.requires) {
    const any = req.split('|');
    if (!any.some((id) => focusDone(f, id))) return `需要：${any.map((id) => BY_ID.get(id)?.name ?? id).join(' 或 ')}`;
  }
  return null;
}

/** Start a focus; whatever was in progress is dropped. */
export function startFocus(s: GameState, fi: number, i: number): string | null {
  const f = s.factions[fi];
  const why = focusBlocker(s, f, i);
  if (why) return why;
  f.focus = { focus: i, days: 0 };
  return null;
}

export function cancelFocus(s: GameState, fi: number): string | null {
  const f = s.factions[fi];
  if (!f.focus) return '没有进行中的国策';
  f.focus = null;
  return null;
}

function completeFocus(s: GameState, f: FactionState, i: number) {
  f.focus = null;
  f.focusDone.push(i);
  applyFx(s, f.index, FOCUSES[i].effects);
  emit(s, { faction: f.index, kind: 'focus', text: `国策完成：${FOCUSES[i].name}` });
}

export function stepFocus(s: GameState) {
  for (const f of s.factions) {
    if (!f.alive || !f.focus) continue;
    f.focus.days++;
    if (f.focus.days >= FOCUSES[f.focus.focus].days) completeFocus(s, f, f.focus.focus);
  }
}

/** AI: pick the next focus by weight; military ones at war, economic ones when broke. */
export function aiPickFocus(s: GameState, f: FactionState) {
  if (f.focus || s.campaign) return;
  const war = enemiesOf(s, f.index).length > 0;
  const options: [number, number][] = [];
  let total = 0;
  for (const d of FOCUSES) {
    if (focusBlocker(s, f, d.index)) continue;
    let w = d.ai;
    if (war && d.tag === 'military') w *= 3;
    if (f.credits < 0 && d.tag === 'economy') w *= 2;
    options.push([d.index, w]);
    total += w;
  }
  if (!options.length) return;
  // a separate random stream, so focuses do not reshuffle battles and the rest of the AI
  let r = rand(s.flavor) * total;
  for (const [i, w] of options) {
    r -= w;
    if (r <= 0) {
      f.focus = { focus: i, days: 0 };
      return;
    }
  }
  f.focus = { focus: options[options.length - 1][0], days: 0 };
}
