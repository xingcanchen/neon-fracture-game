// In-match events (GDD 14.0): rolled monthly, data in data/events.json.
import eventData from '../../data/events.json';
import { applyFx, parseFx, type Fx } from './effects';
import { dateOf, emit } from './engine';
import { focusDone } from './focus';
import { enemiesOf } from './military';
import { rand } from './rng';
import type { FactionState, GameState } from './state';

export interface EventWhen {
  war?: boolean;
  stability_below?: number;
  stability_above?: number;
  water_short?: boolean;
  power_short?: boolean;
  credits_below?: number;
  from_year?: number;
  to_year?: number;
  /** focus id that must be done */
  focus?: string;
  capital_lost?: boolean;
}

export interface EventOption {
  text: string;
  effects: Fx[];
  ai: number;
}

export interface EventDef {
  index: number;
  id: string;
  title: string;
  text: string;
  /** monthly chance while the conditions hold */
  chance: number;
  /** faction ids that can get it, empty = everyone */
  factions: string[];
  when: EventWhen;
  once: boolean;
  /** days before it can happen again */
  cooldown: number;
  options: EventOption[];
}

/** days the player has to answer before the first option is taken */
export const EVENT_DAYS = 30;
const SHORT = 0.9;

interface RawEvent {
  id: string;
  title: string;
  text: string;
  chance: number;
  factions?: string[];
  when?: EventWhen;
  once?: boolean;
  cooldown?: number;
  options: { text: string; effects: string; ai?: number }[];
}

export const EVENTS: EventDef[] = (eventData as RawEvent[]).map((r, index) => ({
  index,
  id: r.id,
  title: r.title,
  text: r.text,
  chance: r.chance,
  factions: r.factions ?? [],
  when: r.when ?? {},
  once: !!r.once,
  cooldown: r.cooldown ?? 365,
  options: r.options.map((o) => ({ text: o.text, effects: parseFx(o.effects), ai: o.ai ?? 1 })),
}));

export function eventEligible(s: GameState, f: FactionState, e: EventDef): boolean {
  if (e.factions.length && !e.factions.includes(f.id)) return false;
  const last = f.eventSeen[e.id];
  if (last !== undefined && (e.once || s.day - last < e.cooldown)) return false;
  const c = e.when;
  const st = f.stats;
  const y = dateOf(s.day).y;
  if (c.war !== undefined && c.war !== enemiesOf(s, f.index).length > 0) return false;
  if (c.stability_below !== undefined && !(f.stability < c.stability_below)) return false;
  if (c.stability_above !== undefined && !(f.stability > c.stability_above)) return false;
  if (c.water_short !== undefined && c.water_short !== st.waterEff < SHORT) return false;
  if (c.power_short !== undefined && c.power_short !== st.powerEff < SHORT) return false;
  if (c.credits_below !== undefined && !(f.credits < c.credits_below)) return false;
  if (c.from_year !== undefined && y < c.from_year) return false;
  if (c.to_year !== undefined && y > c.to_year) return false;
  if (c.focus !== undefined && !focusDone(f, c.focus)) return false;
  if (c.capital_lost !== undefined && c.capital_lost !== (s.world.controller[s.world.capital[f.index]] !== f.index)) return false;
  return true;
}

function resolve(s: GameState, f: FactionState, e: EventDef, option: number) {
  const o = e.options[option];
  applyFx(s, f.index, o.effects);
  emit(s, { faction: f.index, kind: 'event', text: `${e.title}：${o.text}` });
}

/** credits an option costs up front */
const cost = (o: EventOption) => -o.effects.reduce((a, e) => a + (e.key === 'money' ? e.value : 0), 0);

function aiOption(s: GameState, f: FactionState, e: EventDef): number {
  // the AI does not pay what it cannot afford, unless every option costs money
  const affordable = e.options.map((o) => cost(o) <= 0 || cost(o) <= f.credits - 200);
  const weight = (i: number) => (affordable.some(Boolean) && !affordable[i] ? 0 : e.options[i].ai);
  const total = e.options.reduce((a, _, i) => a + weight(i), 0);
  let r = rand(s.flavor) * total;
  for (let i = 0; i < e.options.length; i++) {
    r -= weight(i);
    if (weight(i) > 0 && r <= 0) return i;
  }
  return e.options.length - 1;
}

/** Fire `e` for `f` now: the player gets a choice, the AI picks at once. */
export function fireEvent(s: GameState, f: FactionState, e: EventDef) {
  f.eventSeen[e.id] = s.day;
  if (f.index === s.player) {
    s.pendingEvents.push({ id: s.nextEventId++, faction: f.index, event: e.index, day: s.day });
    emit(s, { faction: f.index, kind: 'event', text: e.title });
  } else resolve(s, f, e, aiOption(s, f, e));
}

/** Monthly: each faction rolls the events it qualifies for and gets at most one. */
export function stepEvents(s: GameState) {
  if (s.campaign) return;
  for (const f of s.factions) {
    if (!f.alive) continue;
    // the player answers one event at a time
    if (s.pendingEvents.some((p) => p.faction === f.index)) continue;
    const hits = EVENTS.filter((e) => eventEligible(s, f, e) && rand(s.flavor) < e.chance);
    if (hits.length) fireEvent(s, f, hits[Math.floor(rand(s.flavor) * hits.length)]);
  }
}

/** Daily: an unanswered event takes its first option. */
export function expireEvents(s: GameState) {
  for (const p of [...s.pendingEvents]) if (s.day - p.day >= EVENT_DAYS) chooseEvent(s, p.faction, p.id, 0);
}

export function chooseEvent(s: GameState, fi: number, id: number, option: number): string | null {
  const p = s.pendingEvents.find((x) => x.id === id && x.faction === fi);
  if (!p) return '事件已经过期';
  const e = EVENTS[p.event];
  if (!e.options[option]) return '没有这个选项';
  s.pendingEvents = s.pendingEvents.filter((x) => x !== p);
  resolve(s, s.factions[fi], e, option);
  return null;
}
