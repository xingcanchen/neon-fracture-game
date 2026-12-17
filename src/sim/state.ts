// Mutable game state for a running match. Plain data (typed arrays + objects)
// so it can live in a Web Worker and be advanced by the engine.
import type { Difficulty } from './difficulty';
import { BUILDING, BUILDINGS, CYBER_OPS, NB, TECHS } from './defs';
import { computeResources, type ProvinceResources } from './resources';
import { NO_OWNER, type World } from './world';
import { mulberry32Seed } from './rng';
import type { CampaignState } from './campaign';

export interface QueueItem {
  uid: number;
  building: number;
  province: number;
  /** days of work done, finished at building.days */
  progress: number;
}

/** One brigade-sized unit inside an army. */
export interface Unit {
  type: number;
  str: number;
}

export interface Army {
  id: number;
  owner: number;
  name: string;
  province: number;
  units: Unit[];
  /** provinces still to walk through, next one first */
  path: number[];
  /** km walked toward path[0] */
  progress: number;
  retreating: boolean;
  /** entered the current province across a river (attack penalty) */
  crossedRiver: boolean;
}

export interface ProductionItem {
  uid: number;
  unit: number;
  /** units still to make, including the one in progress */
  count: number;
  /** industry points poured into the current unit */
  progress: number;
  /** credits for the current unit are paid */
  paid: boolean;
  /** province to deploy to, -1 = automatic (depot nearest the front) */
  deploy: number;
}

export interface ActiveContract {
  contract: number;
  /** months still to run (0 for permanent contracts) */
  monthsLeft: number;
  /** mercenary army that leaves when the contract ends */
  army: number;
  /** charter zones handed over */
  provinces: number[];
}

/** A pact offer waiting for the player's answer. */
/** pacts, a peace offer, or an ally asking us to join its defensive war (GDD 12.1) */
export type ProposalKind = PactKind | 'peace' | 'join';

export interface Proposal {
  id: number;
  from: number;
  to: number;
  kind: ProposalKind;
  day: number;
  /** peace offers: the terms */
  terms?: 'white' | 'cede';
  /** join: who attacked our ally */
  target?: number;
}

export type PactKind = 'alliance' | 'nap' | 'access';

export interface Battle {
  province: number;
  attacker: number;
  defender: number;
  start: number;
  /** strength lost so far by attacker / defender */
  lossA: number;
  lossD: number;
}

export interface FactionStats {
  provinces: number;
  pop: number;
  powerProd: number;
  powerUse: number;
  powerEff: number;
  waterProd: number;
  waterUse: number;
  waterEff: number;
  tax: number;
  civIncome: number;
  upkeep: number;
  income: number;
  civ: number;
  mil: number;
  buildPoints: number;
  buildUsed: number;
  parallel: number;
  compute: number;
  researchPerSlot: number;
  /** provinces held that were not ours at the start */
  nonCore: number;
  /** industry points per day for the production queue */
  industry: number;
  stabilityTarget: number;
  efficiency: number;
  slotsFree: number;
  /** unit upkeep included in income */
  armyUpkeep: number;
  units: number;
}

export interface FactionState {
  index: number;
  id: string;
  alive: boolean;
  credits: number;
  stability: number;
  /** 1 = researched */
  techs: Uint8Array;
  /** compute already spent on each tech; kept if research is cancelled */
  techProgress: Float32Array;
  /** tech index per research slot, -1 = empty */
  research: number[];
  queue: QueueItem[];
  production: ProductionItem[];
  armyCounter: number;
  /** summed tech effects */
  mods: Record<string, number>;
  /** corporate contracts in force */
  contracts: ActiveContract[];
  /** aggressive expansion: grows with land taken by force, decays monthly */
  infamy: number;
  /** national focus in progress (index into FOCUSES) and days put in */
  focus: { focus: number; days: number } | null;
  /** completed focuses, in order */
  focusDone: number[];
  /** modifiers from focuses / events that run out; already counted in mods */
  timed: { key: string; value: number; until: number }[];
  /** event id → day it last happened */
  eventSeen: Record<string, number>;
  /** day international PR is available again */
  prReady: number;
  unlocked: Set<string>;
  stats: FactionStats;
}

export type GameEventKind = 'built' | 'researched' | 'shortage' | 'info' | 'war' | 'battle' | 'occupied' | 'unit' | 'peace' | 'defeat' | 'campaign' | 'diplomacy' | 'corp' | 'cyber' | 'focus' | 'event';

export interface GameEvent {
  /** increasing id, so consumers can tell which events they have seen */
  seq: number;
  day: number;
  faction: number;
  kind: GameEventKind;
  text: string;
  province?: number;
  /** needs the player's attention: the UI pauses and pops it up (war on us, capitulation, broken pact…) */
  alert?: boolean;
}

export interface GeneralState {
  /** index into GENERALS */
  general: number;
  level: number;
  /** army led, -1 = none */
  army: number;
  /** day the general is back from a wound */
  woundedUntil: number;
}

/** A player front: armies that hold the border with one enemy and push along an offensive line. */
export interface Front {
  id: number;
  owner: number;
  enemy: number;
  armies: number[];
  /** offensive line, provinces in order */
  targets: number[];
  attacking: boolean;
}

export interface PendingEvent {
  id: number;
  faction: number;
  /** index into EVENTS */
  event: number;
  day: number;
}

export interface GameState {
  world: World;
  day: number;
  seed: number;
  rng: number;
  /** -1 = observer */
  player: number;
  factions: FactionState[];
  res: ProvinceResources;
  /** building counts, province id * NB + building index */
  buildings: Uint8Array;
  /** counts at the start of the match; development moves with the difference */
  baseBuildings: Uint8Array;
  dev0: Float32Array;
  ind0: Float32Array;
  data0: Float32Array;
  repaired: Uint8Array;
  nextUid: number;
  eventSeq: number;
  events: GameEvent[];
  armies: Army[];
  nextArmyId: number;
  battles: Battle[];
  /** n*n, 1 = at war */
  war: Uint8Array;
  /** n*n, day the war started */
  warStart: Int32Array;
  /** n*n, day until which neither side may declare war again (set by peace treaties) */
  truce: Int32Array;
  /** occupation progress 0–1 per province, and by whom */
  occ: Float32Array;
  occBy: Int16Array;
  /** events waiting for the player's choice */
  pendingEvents: PendingEvent[];
  nextEventId: number;
  /** random stream for focuses and events, apart from the one battles and the AI use */
  flavor: { rng: number };
  /** set when playing a campaign level */
  campaign?: CampaignState;
  /** n*n relations -100..100, symmetric */
  rel: Float32Array;
  /** n*n pact bits (diplomacy.ts PACT_*), symmetric */
  pact: Uint8Array;
  /** n*n day a non-aggression pact runs out */
  napUntil: Int32Array;
  /** n*n, day a defensive pact runs out (GDD 12.2) */
  allyUntil: Int32Array;
  /** n*n, day `a` may send `b` another gift */
  giftReady: Int32Array;
  proposals: Proposal[];
  nextProposalId: number;
  /** owners at the start of the match: land taken from you is a claim */
  owner0: Int16Array;
  /** factions * corps, corporate influence 0–100 */
  influence: Float32Array;
  /** factions * cyber ops, day the op is ready again */
  cyberReady: Int32Array;
  /** per province: sabotage until day, which building is down; supply jam until day */
  sabotageUntil: Int32Array;
  sabotaged: Int16Array;
  jamUntil: Int32Array;
  /** the player's generals (AI factions have none) */
  generals: GeneralState[];
  /** merit the player earned in this match */
  merit: number;
  fronts: Front[];
  nextFrontId: number;
  /** set by applyDifficulty; observers play on normal */
  difficulty: Difficulty;
}

export const BASE_STABILITY: Record<string, number> = {
  directorate: 40, syndicate: 65, cascadia: 70, charter: 60, lonestar: 60, compact: 50,
  mexico: 70, canada: 75, quebec: 65, plains: 60, gulf: 35, coral: 45,
};

/** how much spare power / water each faction starts with (supply ÷ demand) */
const POWER_TARGET: Record<string, number> = {
  lonestar: 1.5, cascadia: 1.4, quebec: 1.4, canada: 1.3, charter: 0.92, directorate: 1.0, gulf: 0.9,
};
const WATER_TARGET: Record<string, number> = { compact: 0.78, charter: 0.86, cascadia: 1.6, canada: 1.8 };
const START_CREDITS: Record<string, number> = { directorate: 1500, charter: 1400, syndicate: 1200, lonestar: 1300 };

export function emptyStats(): FactionStats {
  return {
    provinces: 0, pop: 0, powerProd: 0, powerUse: 0, powerEff: 1, waterProd: 0, waterUse: 0, waterEff: 1,
    tax: 0, civIncome: 0, upkeep: 0, income: 0, civ: 0, mil: 0, buildPoints: 0, buildUsed: 0, parallel: 0,
    compute: 0, researchPerSlot: 0, nonCore: 0, industry: 0, stabilityTarget: 50,
    efficiency: 1, slotsFree: 0, armyUpkeep: 0, units: 0,
  };
}

export const bIdx = (pid: number, b: number) => pid * NB + b;

export function count(s: GameState, pid: number, b: number): number {
  return s.buildings[pid * NB + b];
}

/** building slots in a province at its current development */
export function slotCount(s: GameState, pid: number, f?: FactionState): number {
  const dev = s.world.dev[pid];
  return Math.floor(dev / 2) + 2 + (f?.mods.slots ?? 0);
}

export function slotsUsed(s: GameState, pid: number, withQueue?: FactionState): number {
  let n = 0;
  for (const b of BUILDINGS) if (b.slot) n += s.buildings[pid * NB + b.index];
  if (withQueue) for (const q of withQueue.queue) if (q.province === pid && BUILDINGS[q.building].slot) n++;
  return n;
}

/** Province population (thousands) as the economy sees it. */
export function popOf(s: GameState, pid: number) {
  return s.res.pop[pid];
}

/**
 * Seed the 2071 economy: factories in proportion to development, data centres
 * where the data level is high, then enough power plants
 * and water works to hit each faction's starting balance.
 */
function seedBuildings(s: GameState) {
  const w = s.world;
  const B = BUILDING;
  const add = (pid: number, id: string, n = 1) => (s.buildings[bIdx(pid, B[id].index)] += n);
  const free = (pid: number) => slotCount(s, pid) - slotsUsed(s, pid);

  for (const p of w.map.provinces) {
    if (w.owner[p.id] === NO_OWNER) continue;
    const d = w.dev[p.id];
    const slots = slotCount(s, p.id);
    const want: [string, number][] = [
      ['civ', d >= 2 ? Math.round(d * 0.2) : 0],
      ['datacenter', Math.round(w.data[p.id] * 0.15)],
      ['mil', Math.round(d * 0.08 + w.industry[p.id] * 0.03)],
    ];
    // leave room for power, water and growth
    let budget = Math.max(0, Math.floor(slots * 0.6));
    for (const [id, n] of want) {
      const k = Math.min(n, budget);
      if (k > 0) add(p.id, id, k);
      budget -= k;
    }
  }

  w.factions.forEach((f, fi) => {
    const owned = w.map.provinces.filter((p) => w.owner[p.id] === fi);
    const balance = () => {
      let pp = 0, pu = 0, wp = 0, wu = 0;
      for (const p of owned) {
        pp += s.res.hydro[p.id] + s.res.grid[p.id];
        wp += s.res.water[p.id];
        const pop = s.res.pop[p.id] / 1000;
        pu += pop * POP_POWER;
        wu += pop * POP_WATER;
        for (const b of BUILDINGS) {
          const n = s.buildings[bIdx(p.id, b.index)];
          if (!n) continue;
          const solarBoost = b.id === 'solar' && p.terrain === 'desert' ? 1.5 : 1;
          if (b.power > 0) pp += b.power * n * solarBoost;
          else pu -= b.power * n;
          if (b.water > 0) wp += b.water * n;
          else wu -= b.water * n;
        }
      }
      return { pp, pu, wp, wu };
    };
    const byFree = () => owned.filter((p) => free(p.id) > 0);
    // water first (works cost power), then power
    const wt = WATER_TARGET[f.id] ?? 1.15;
    for (let guard = 0; guard < 200; guard++) {
      const { wp, wu } = balance();
      if (wp >= wu * wt) break;
      const cands = byFree();
      const coast = cands.filter((p) => p.coastal).sort((a, b) => s.res.pop[b.id] - s.res.pop[a.id]);
      const wells = cands.filter((p) => count(s, p.id, B.well.index) < B.well.max).sort((a, b) => s.res.pop[b.id] - s.res.pop[a.id]);
      if (coast.length) add(coast[0].id, 'desal');
      else if (wells.length) add(wells[0].id, 'well');
      else break;
    }
    const pt = POWER_TARGET[f.id] ?? 1.1;
    for (let guard = 0; guard < 300; guard++) {
      const { pp, pu } = balance();
      if (pp >= pu * pt) break;
      const cands = byFree().sort((a, b) => (b.terrain === 'desert' ? 1 : 0) - (a.terrain === 'desert' ? 1 : 0) || w.dev[a.id] - w.dev[b.id]);
      if (!cands.length) break;
      add(cands[0].id, 'solar');
    }
  });
}

export const POP_POWER = 0.4;
export const POP_WATER = 1.0;

export function createGameState(world: World, opts: { seed?: number; player?: number } = {}): GameState {
  const n = world.provinceById.length;
  const seed = opts.seed ?? 2071;
  const s: GameState = {
    world,
    day: 0,
    seed,
    rng: mulberry32Seed(seed),
    player: opts.player ?? -1,
    factions: [],
    res: computeResources(world),
    buildings: new Uint8Array(n * NB),
    baseBuildings: new Uint8Array(n * NB),
    dev0: Float32Array.from(world.dev),
    ind0: Float32Array.from(world.industry),
    data0: Float32Array.from(world.data),
    repaired: new Uint8Array(n),
    nextUid: 1,
    eventSeq: 0,
    events: [],
    armies: [],
    nextArmyId: 1,
    battles: [],
    war: new Uint8Array(world.factions.length ** 2),
    warStart: new Int32Array(world.factions.length ** 2),
    truce: new Int32Array(world.factions.length ** 2),
    occ: new Float32Array(n),
    occBy: new Int16Array(n).fill(-1),
    rel: new Float32Array(world.factions.length ** 2),
    pact: new Uint8Array(world.factions.length ** 2),
    napUntil: new Int32Array(world.factions.length ** 2),
    allyUntil: new Int32Array(world.factions.length ** 2),
    giftReady: new Int32Array(world.factions.length ** 2),
    proposals: [],
    nextProposalId: 1,
    owner0: Int16Array.from(world.owner),
    influence: new Float32Array(world.factions.length * world.corps.length),
    cyberReady: new Int32Array(world.factions.length * CYBER_OPS.length),
    sabotageUntil: new Int32Array(n),
    sabotaged: new Int16Array(n).fill(-1),
    jamUntil: new Int32Array(n),
    generals: [],
    merit: 0,
    fronts: [],
    nextFrontId: 1,
    difficulty: 'normal',
    pendingEvents: [],
    nextEventId: 1,
    flavor: { rng: (seed ^ 0x5bd1e995) >>> 0 },
  };
  seedBuildings(s);
  s.baseBuildings.set(s.buildings);

  s.factions = world.factions.map((f, index) => ({
    index,
    id: f.id,
    alive: true,
    credits: START_CREDITS[f.id] ?? 800,
    stability: BASE_STABILITY[f.id] ?? 50,
    techs: new Uint8Array(TECHS.length),
    techProgress: new Float32Array(TECHS.length),
    research: [-1, -1],
    queue: [],
    production: [],
    armyCounter: 0,
    mods: {},
    contracts: [],
    infamy: 0,
    focus: null,
    focusDone: [],
    timed: [],
    eventSeen: {},
    prReady: 0,
    unlocked: new Set<string>(),
    stats: emptyStats(),
  }));
  return s;
}
