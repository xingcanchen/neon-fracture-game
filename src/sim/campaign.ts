// Campaign levels: a closed part of the map, a scripted enemy (reinforcement
// waves sent at set targets, then local tactical AI), objectives with a time
// limit, and a tutorial that advances as the player does each thing once.
import { UNITS } from './defs';
import { emit } from './engine';
import { atWar, freshUnit, inBattle, newArmy, orderMove } from './military';
import type { GameState, Unit } from './state';
import { NO_OWNER, type World } from './world';

export interface CampaignObjective {
  /** hold: all provinces still controlled when time runs out; capture: control all; lose: losing any one ends the level */
  type: 'hold' | 'capture' | 'lose';
  provinces: string[];
  text: string;
}

export interface CampaignWave {
  day: number;
  spawn: string;
  target: string;
  units: Record<string, number>;
  text: string;
}

export type TutorialGoal = 'build' | 'produce' | 'move' | 'battle' | 'occupy';

export interface CampaignDef {
  id: string;
  order: number;
  name: string;
  name_en: string;
  startDate: string;
  briefing: string;
  player: string;
  enemy: string;
  /** province keys; "US-MI-*" matches every province key with that prefix */
  region: string[];
  /** province key -> faction id, overriding the scenario */
  owners?: Record<string, string>;
  /** province key -> faction id holding it at the start */
  occupied?: Record<string, string>;
  capitals: Record<string, string>;
  credits?: Record<string, number>;
  /** false: the enemy builds and produces nothing, it only gets the scripted waves */
  enemyEconomy?: boolean;
  armies: { owner: string; province: string; units: Record<string, number> }[];
  timeLimit: number;
  victory: CampaignObjective[];
  defeat: CampaignObjective[];
  waves: CampaignWave[];
  events: { day: number; text: string; credits?: number }[];
  tutorial: { id: string; title: string; text: string; goal: TutorialGoal }[];
}

export interface CampaignState {
  def: CampaignDef;
  player: number;
  enemy: number;
  /** index of the current tutorial step; tutorial.length = finished */
  tutorial: number;
  outcome: 'victory' | 'defeat' | null;
  outcomeText: string;
  /** controller of every province at the start, to tell captures apart */
  ctrl0: Int16Array;
}

const regionMatch = (pattern: string, key: string) => (pattern.endsWith('*') ? key.startsWith(pattern.slice(0, -1)) : pattern === key);

function pid(w: World, key: string): number {
  const p = w.provinceByKey.get(key);
  if (!p) throw new Error(`campaign: unknown province ${key}`);
  return p.id;
}

function fidx(w: World, id: string): number {
  const i = w.factionIndex.get(id);
  if (i === undefined) throw new Error(`campaign: unknown faction ${id}`);
  return i;
}

/** Province ids inside the level's region. */
export function campaignRegion(w: World, def: CampaignDef): Set<number> {
  return new Set(w.map.provinces.filter((p) => def.region.some((r) => regionMatch(r, p.key))).map((p) => p.id));
}

/**
 * Turn a scenario world into the level's world: everything outside the region
 * has no owner (closed, grey, impassable), owners/occupations/capitals as the
 * level says, one war between player and enemy. Used by the worker and the UI.
 */
export function applyCampaign(w: World, def: CampaignDef) {
  const region = campaignRegion(w, def);
  for (const p of w.map.provinces) if (!region.has(p.id)) w.owner[p.id] = NO_OWNER;
  for (const [key, f] of Object.entries(def.owners ?? {})) w.owner[pid(w, key)] = fidx(w, f);
  w.controller.set(w.owner);
  for (const [key, f] of Object.entries(def.occupied ?? {})) w.controller[pid(w, key)] = fidx(w, f);
  w.capital.fill(-1);
  for (const [f, key] of Object.entries(def.capitals)) w.capital[fidx(w, f)] = pid(w, key);
  w.wars = [[fidx(w, def.enemy), fidx(w, def.player)]];
  w.alliances = [];
  w.armyScale = w.factions.map(() => 1);
  w.borderForts = w.factions.map(() => 0);
  w.extraBuildings = w.factions.map(() => ({}));
}

function unitsOf(spec: Record<string, number>): Unit[] {
  const out: Unit[] = [];
  for (const [id, n] of Object.entries(spec)) {
    const u = UNITS.find((x) => x.id === id);
    if (!u) throw new Error(`campaign: unknown unit ${id}`);
    for (let i = 0; i < n; i++) out.push(freshUnit(u.index));
  }
  return out;
}

/** Level setup on a fresh GameState built from an applyCampaign'd world. */
export function setupCampaign(s: GameState, def: CampaignDef) {
  const w = s.world;
  const player = fidx(w, def.player), enemy = fidx(w, def.enemy);
  s.player = player;
  for (const f of s.factions) {
    f.alive = w.owner.indexOf(f.index) >= 0;
    if (def.credits?.[f.id] !== undefined) f.credits = def.credits[f.id];
  }
  for (const a of def.armies) newArmy(s, fidx(w, a.owner), pid(w, a.province), unitsOf(a.units));
  s.campaign = { def, player, enemy, tutorial: 0, outcome: null, outcomeText: '', ctrl0: Int16Array.from(w.controller) };
}

function spawnPoint(s: GameState, enemy: number, wanted: number): number {
  const w = s.world;
  if (w.controller[wanted] === enemy) return wanted;
  if (w.controller[w.capital[enemy]] === enemy) return w.capital[enemy];
  return w.map.provinces.find((p) => w.controller[p.id] === enemy)?.id ?? -1;
}

function goalMet(s: GameState, goal: TutorialGoal): boolean {
  const c = s.campaign!;
  const f = s.factions[c.player];
  const w = s.world;
  switch (goal) {
    case 'build':
      return f.queue.length > 0;
    case 'produce':
      return f.production.length > 0;
    case 'move':
      return s.armies.some((a) => a.owner === c.player && a.path.length > 0);
    case 'battle':
      return s.armies.some((a) => a.owner === c.player && inBattle(s, a));
    case 'occupy':
      return w.map.provinces.some((p) => w.controller[p.id] === c.player && c.ctrl0[p.id] !== c.player);
  }
}

/** Advance the tutorial past every step whose goal is met (also called right after player commands). */
export function updateTutorial(s: GameState) {
  const c = s.campaign;
  if (!c) return;
  const steps = c.def.tutorial;
  while (c.tutorial < steps.length && goalMet(s, steps[c.tutorial].goal)) c.tutorial++;
}

export function skipTutorial(s: GameState) {
  if (s.campaign) s.campaign.tutorial = s.campaign.def.tutorial.length;
}

const controls = (s: GameState, fi: number, keys: string[]) => keys.every((k) => s.world.controller[pid(s.world, k)] === fi);

function finish(s: GameState, outcome: 'victory' | 'defeat', text: string) {
  const c = s.campaign!;
  c.outcome = outcome;
  c.outcomeText = text;
  emit(s, { faction: c.player, kind: 'campaign', text: `${outcome === 'victory' ? '胜利' : '失败'}：${text}` });
}

function checkOutcome(s: GameState) {
  const c = s.campaign!;
  const w = s.world;
  if (!s.factions[c.player].alive) return finish(s, 'defeat', '工团已经灭亡');
  for (const o of c.def.defeat) {
    if (o.type === 'lose' && !controls(s, c.player, o.provinces)) return finish(s, 'defeat', o.text);
  }
  for (const o of c.def.victory) {
    if (o.type === 'capture' && controls(s, c.player, o.provinces)) return finish(s, 'victory', o.text.replace(/^或者：/, ''));
  }
  if (!s.factions[c.enemy].alive || !atWar(s, c.player, c.enemy)) return finish(s, 'victory', `${w.factions[c.enemy].name}停止进攻，签订和约`);
  if (s.day >= c.def.timeLimit) {
    const hold = c.def.victory.find((o) => o.type === 'hold');
    if (hold && controls(s, c.player, hold.provinces)) return finish(s, 'victory', hold.text.replace(/，直到.*$/, '') + `，坚持了 ${c.def.timeLimit} 天`);
    const lost = hold?.provinces.filter((k) => w.controller[pid(w, k)] !== c.player).map((k) => w.provinceByKey.get(k)!.name_zh) ?? [];
    return finish(s, 'defeat', `时限已到，${lost.join('、') || '目标'}不在你手里`);
  }
}

/** Daily, before the day is simulated: outcome, scripted waves and events, tutorial. */
export function runCampaign(s: GameState) {
  const c = s.campaign!;
  if (c.outcome) return;
  // count yesterday's progress first: the capture that wins the level is also the occupy step
  updateTutorial(s);
  checkOutcome(s);
  if (c.outcome) return;
  const w = s.world;
  for (const wave of c.def.waves) {
    if (wave.day !== s.day) continue;
    const at = spawnPoint(s, c.enemy, pid(w, wave.spawn));
    if (at < 0) continue;
    const army = newArmy(s, c.enemy, at, unitsOf(wave.units));
    orderMove(s, c.enemy, army.id, pid(w, wave.target));
    emit(s, { faction: c.player, kind: 'campaign', text: wave.text, province: at });
  }
  for (const e of c.def.events) {
    if (e.day !== s.day) continue;
    if (e.credits) s.factions[c.player].credits += e.credits;
    emit(s, { faction: c.player, kind: 'info', text: e.credits ? `${e.text}（+${e.credits} 信用点）` : e.text });
  }
  updateTutorial(s);
}

/** Days until the next scripted wave, or null. */
export function nextWaveIn(s: GameState): number | null {
  const next = s.campaign?.def.waves.filter((x) => x.day >= s.day).sort((a, b) => a.day - b.day)[0];
  return next ? next.day - s.day : null;
}

/** For the objectives panel: one line per objective with its live status. */
export function objectiveStatus(s: GameState) {
  const c = s.campaign!;
  const w = s.world;
  const name = (k: string) => w.provinceByKey.get(k)!.name_zh ?? k;
  const line = (o: CampaignObjective, kind: 'victory' | 'defeat') => {
    const held = o.provinces.map((k) => ({ name: name(k), ours: w.controller[pid(w, k)] === c.player }));
    let detail = held.map((h) => `${h.name}${h.ours ? '✓' : '✗'}`).join(' ');
    if (o.type === 'hold') detail += ` · 还剩 ${Math.max(0, c.def.timeLimit - s.day)} 天`;
    if (o.type === 'capture') {
      const k = pid(w, o.provinces[0]);
      if (s.occBy[k] === c.player && s.occ[k] > 0) detail += ` · 占领进度 ${Math.round(s.occ[k] * 100)}%`;
    }
    // hold is only achieved when time runs out; lose is "done" when the level is lost
    const all = held.every((h) => h.ours);
    const done = o.type === 'lose' ? !all : o.type === 'hold' ? all && s.day >= c.def.timeLimit : all;
    return { kind, text: o.text, detail, done };
  };
  return [...c.def.victory.map((o) => line(o, 'victory')), ...c.def.defeat.map((o) => line(o, 'defeat'))];
}
