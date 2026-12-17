// Messages between the main thread (UI) and the simulation worker.
import type { Loadout } from './meta';
import type { Difficulty } from './difficulty';
import type { SaveData } from './save';
import type { Command } from './engine';
import type { Battle, FactionStats, GameEvent, ProductionItem, QueueItem, Unit } from './state';
import type { MapMeta } from './types';

import type { Verdict } from './diplomacy';
import type { PactKind, Proposal } from './state';

/** ms of real time per game day at each speed */
export const SPEEDS = [1500, 700, 300, 100, 30];

export type ToWorker =
  | { type: 'init'; map: MapMeta; player: number; seed: number; campaign?: string; loadout?: Loadout; difficulty?: Difficulty; save?: SaveData }
  /** pack the match; the worker answers with saveData */
  | { type: 'save'; reqId: number; id: string; name: string }
  | { type: 'skipTutorial' }
  | { type: 'command'; id: number; command: Command }
  | { type: 'setSpeed'; speed: number }
  | { type: 'setPaused'; paused: boolean }
  | { type: 'watch'; province: number | null }
  /** dev builds only: force a scripted situation to test the UI (see worker.ts debugOp) */
  | { type: 'debug'; op: 'peace' | 'join' | 'capitulate'; faction: number; other?: number };

export interface FactionView {
  index: number;
  id: string;
  alive: boolean;
  credits: number;
  stability: number;
  techCount: number;
  stats: FactionStats;
  /** aggressive expansion (GDD 12.2) */
  infamy: number;
}

export interface PactView {
  alliance: boolean;
  /** days left on a non-aggression pact, 0 = none */
  nap: number;
  access: boolean;
}

export interface OfferView {
  /** why we cannot offer it, null = we can */
  blocker: string | null;
  /** how the AI would weigh it */
  verdict: Verdict | null;
}

export interface DiplomacyView {
  relations: number[];
  pacts: PactView[];
  /** provinces of ours (at the start) each faction owns now */
  claims: number[];
  offers: Record<PactKind, OfferView>[];
  /** per faction: a one-year alliance with a subsidy (GDD 12.2) */
  temp: OfferView[];
  subsidy: number[];
  /** per faction: days left on our defensive pact, 0 = none */
  allyDays: number[];
  /** per faction: price of a gift and why we cannot send one now */
  gift: { cost: number; blocker: string | null }[];
  /** per faction: who would declare war on us along with it (its allies) */
  joiners: number[][];
  /** international PR */
  pr: { cost: number; blocker: string | null };
  proposals: ProposalView[];
}

/** A proposal to the player, with what a peace offer would hand over. */
export interface ProposalView extends Proposal {
  gain: number[];
  lose: number[];
}

export interface CorpView {
  influence: number[];
  contracts: { contract: number; monthsLeft: number; provinces: number[] }[];
  /** per contract: why we cannot sign it, null = we can */
  blockers: (string | null)[];
  lobbying: number[];
}

export interface CyberView {
  /** days until each op is ready again */
  ready: number[];
  /** success chance against each faction */
  chance: number[];
}

export interface PlayerView {
  faction: number;
  /** researched flag per tech */
  techs: number[];
  research: number[];
  /** progress 0–1 per tech */
  techProgress: number[];
  techCost: number[];
  /** why each tech cannot be started, null = available */
  techBlockers: (string | null)[];
  queue: QueueItem[];
  mods: Record<string, number>;
  unlocked: string[];
  slots: number;
  production: ProductionItem[];
  /** why each unit type cannot be produced, null = available */
  unitBlockers: (string | null)[];
  /** provinces new units can appear in, and the automatic choice (-1 = none) */
  depots: number[];
  autoDepot: number;
  /** capital occupied: industry halved */
  capitalLost: boolean;
  /** factions we are at war with, with our war score against each */
  wars: { faction: number; score: number; days: number }[];
  /** per faction: why we cannot declare war on it (truce, pact…), null = we can */
  declareBlockers: (string | null)[];
  diplomacy: DiplomacyView;
  corps: CorpView;
  cyber: CyberView;
  /** the player's generals in this match */
  generals: GeneralView[];
  /** merit earned in this match */
  merit: number;
  fronts: FrontView[];
  /** national focus in progress (index into FOCUSES), null = none */
  focus: { focus: number; days: number } | null;
  focusDone: number[];
  /** why each focus in FOCUSES cannot be started, null = it can */
  focusBlockers: (string | null)[];
  /** timed modifiers and the days they have left */
  timed: { key: string; value: number; days: number }[];
  /** events waiting for our choice */
  events: { id: number; event: number; days: number }[];
}

export interface FrontView {
  id: number;
  enemy: number;
  armies: number[];
  /** offensive line, in order */
  targets: number[];
  attacking: boolean;
  /** our provinces on the border with the enemy */
  border: number[];
  /** province the attack is going for now, -1 = none */
  next: number;
}

export interface GeneralView {
  /** index into GENERALS */
  general: number;
  level: number;
  /** army led, -1 = none */
  army: number;
  /** days until back from a wound, 0 = ready */
  wounded: number;
  atk: number;
  def: number;
}

export interface ArmyView {
  id: number;
  owner: number;
  name: string;
  province: number;
  path: number[];
  /** 0–1 along the way to path[0] */
  t: number;
  units: Unit[];
  retreating: boolean;
  battle: boolean;
  eta: number;
  power: number;
  /** share of full strength left */
  str: number;
  width: number;
  /** fighting today (false = waiting its turn in a battle) */
  engaged: boolean;
}

export interface ProvinceView {
  province: number;
  slots: number;
  used: number;
  pop: number;
  hydro: number;
  grid: number;
  water: number;
  /** why each building cannot be queued by the player, null = allowed */
  blockers: (string | null)[];
  occupation: number;
  occupier: number;
  occupationDays: number;
  /** building knocked out by sabotage and days left, or null */
  sabotage: { building: number; days: number } | null;
  /** days of traffic jamming left */
  jam: number;
}

export interface CampaignView {
  id: string;
  day: number;
  timeLimit: number;
  objectives: { kind: 'victory' | 'defeat'; text: string; detail: string; done: boolean }[];
  /** current tutorial step; = number of steps when finished */
  tutorial: number;
  outcome: 'victory' | 'defeat' | null;
  outcomeText: string;
  /** days until the next scripted enemy wave, null = no more */
  nextWave: number | null;
}

export interface Snapshot {
  day: number;
  difficulty: Difficulty;
  date: string;
  speed: number;
  paused: boolean;
  factions: FactionView[];
  player: PlayerView | null;
  watched: ProvinceView | null;
  dev: Float32Array;
  industry: Float32Array;
  data: Float32Array;
  grayout: Uint8Array;
  owner: Int16Array;
  controller: Int16Array;
  /** capital province per faction (capitals move when they are ceded) */
  capital: Int32Array;
  /** corp holding a charter per province (contracts add charter zones) */
  charter: Int16Array;
  buildings: Uint8Array;
  events: GameEvent[];
  armies: ArmyView[];
  battles: Battle[];
  /** pairs of factions at war */
  wars: [number, number][];
  /** every defensive pact and non-aggression pact on the map, as pairs */
  alliances: [number, number][];
  naps: [number, number][];
  campaign: CampaignView | null;
}

export type FromWorker =
  | { type: 'ready' }
  | { type: 'snapshot'; snapshot: Snapshot }
  | { type: 'commandResult'; id: number; error: string | null }
  /** reqId 0 = the monthly autosave */
  | { type: 'saveData'; reqId: number; data: SaveData }
  | { type: 'error'; error: string };
