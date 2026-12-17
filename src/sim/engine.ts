// Daily / monthly settlement and player commands. Pure functions over GameState.
import { assignGeneral } from './meta';
import { createFront, deleteFront, leaveFront, setFrontAttack, setFrontTargets, stepFronts } from './fronts';
import { BUILDING, BUILDINGS, NB, TECHS, type BuildingDef } from './defs';
import { NO_OWNER } from './world';
import { DEV_MAX } from './development';
import { legacyGrid } from './resources';
import {
  armyUpkeep, declareWar, makePeace, mergeArmies, orderMove, peaceRefusal, queueProduction, setDeploy, splitArmy, stepMilitary,
  type PeaceTerms,
} from './military';
import { answerProposal, cancelPact, proposePact, publicRelations, sendGift, stepDiplomacy } from './diplomacy';
import { CHARTER_CUT, LOBBY_TAX, lobbyingCorps, signContract, stepCorps } from './corps';
import { runCyberOp, sabotagedBuilding } from './cyber';
import { cancelFocus, startFocus, stepFocus } from './focus';
import { chooseEvent, expireEvents, stepEvents } from './events';
import { stepTimed } from './effects';
import type { PactKind } from './state';
import { NO_CORP } from './world';
import {
  BASE_STABILITY, POP_POWER, POP_WATER, bIdx, count, emptyStats, slotCount, slotsUsed,
  type FactionState, type FactionStats, type GameState, type GameEvent,
} from './state';

/** industry kept while the capital is occupied */
export const CAPITAL_LOST_INDUSTRY = 0.5;

/** civilian factories one construction project can use */
export const ITEM_CAP = 10;
/** construction lines: a base number plus one per CIV_PER_LINE factories */
export const BASE_PARALLEL = 3;
const CIV_PER_LINE = 20;
export const BASE_RESEARCH_SLOTS = 2;
export const START_YEAR = 2071;
/** compute cost per tech tier, and the year it is "meant" to be researched */
/** all compute now goes to research (it used to be ~80%), so costs are 25% higher */
export const TECH_COST = [0, 3100, 5600, 8800, 12500];
export const TECH_YEAR = [0, 2071, 2072, 2074, 2076];
/** credits per million people per day */
const TAX_PER_MILLION = 0.2;
const UPKEEP_PER_BUILDING = 0.03;
const BASE_INCOME = 2;
const COMPUTE_PER_DEV = 0.15;
/** share of taxes and factory credits a non-core province gives */
export const NON_CORE_YIELD = 0.5;
/** stability lost per non-core province held, and the cap */
export const nonCoreUnrest = (n: number) => Math.min(25, n * 0.75);

// ---------- dates ----------

const START = Date.UTC(2071, 2, 1);
const DAY_MS = 86400000;

export function dateOf(day: number): { y: number; m: number; d: number } {
  const t = new Date(START + day * DAY_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export function dateString(day: number): string {
  const { y, m, d } = dateOf(day);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// ---------- helpers ----------

export function ownedProvinces(s: GameState, fi: number): number[] {
  const out: number[] = [];
  for (const p of s.world.map.provinces) if (s.world.owner[p.id] === fi) out.push(p.id);
  return out;
}

export function techCost(s: GameState, t: number): number {
  const tech = TECHS[t];
  const ahead = Math.max(0, TECH_YEAR[tech.tier] - dateOf(s.day).y);
  return TECH_COST[tech.tier] * (1 + 0.5 * ahead);
}

export function researchSlots(f: FactionState) {
  return BASE_RESEARCH_SLOTS + (f.mods.research_slot ?? 0);
}

export function parallelBuilds(f: FactionState, civ: number) {
  return BASE_PARALLEL + Math.floor(civ / CIV_PER_LINE) + (f.mods.parallel_builds ?? 0);
}

function solarFactor(s: GameState, pid: number, b: BuildingDef) {
  return b.id === 'solar' && s.world.provinceById[pid]!.terrain === 'desert' ? 1.5 : 1;
}

export function emit(s: GameState, e: Omit<GameEvent, 'day' | 'seq'>) {
  s.events.push({ seq: ++s.eventSeq, day: s.day, ...e });
  if (s.events.length > 400) s.events.splice(0, s.events.length - 300);
}

/** Development / industry / data follow the buildings added since 2071. */
export function recomputeLevels(s: GameState, pid: number) {
  let slotD = 0, freeD = 0;
  const d = (id: string) => s.buildings[bIdx(pid, BUILDING[id].index)] - s.baseBuildings[bIdx(pid, BUILDING[id].index)];
  for (const b of BUILDINGS) {
    const delta = s.buildings[bIdx(pid, b.index)] - s.baseBuildings[bIdx(pid, b.index)];
    if (b.slot) slotD += delta;
    else freeD += delta;
  }
  const clamp = (v: number) => Math.max(0, Math.min(DEV_MAX, v));
  const w = s.world;
  w.dev[pid] = clamp(s.dev0[pid] + 0.5 * slotD + 0.15 * freeD + (s.repaired[pid] ? 3 : 0));
  w.industry[pid] = clamp(s.ind0[pid] + 0.7 * (d('civ') + d('mil')));
  w.data[pid] = clamp(s.data0[pid] + 1.2 * d('datacenter') + 0.8 * d('netnode') + (s.repaired[pid] ? 1 : 0));
}

// ---------- building rules ----------

/** Why `building` cannot be queued in `pid` by faction `f`, or null if it can. */
export function buildBlocker(s: GameState, f: FactionState, pid: number, building: number): string | null {
  const b = BUILDINGS[building];
  const w = s.world;
  if (w.owner[pid] !== f.index) return '不是本国省份';
  if (w.controller[pid] !== f.index) return '被敌军占领';
  if (b.requires_tech && !f.techs[TECHS.findIndex((t) => t.id === b.requires_tech)]) {
    return `需要科技：${TECHS.find((t) => t.id === b.requires_tech)?.name ?? b.requires_tech}`;
  }
  const queued = f.queue.filter((q) => q.province === pid && q.building === building).length;
  const have = count(s, pid, building) + queued;
  if (b.condition === 'coastal' && !w.provinceById[pid]!.coastal) return '需要沿海或湖岸';
  if (b.condition === 'dev5' && w.dev[pid] < 5) return '需要发展度 5';
  if (b.max && have >= b.max) return `每省最多 ${b.max} 座`;
  if (b.slot && slotsUsed(s, pid, f) >= slotCount(s, pid, f)) return '建筑槽已满';
  return null;
}

// ---------- commands ----------

export type Command =
  | { type: 'build'; province: number; building: number }
  | { type: 'cancelBuild'; uid: number }
  | { type: 'moveBuild'; uid: number; to: number }
  | { type: 'research'; tech: number; slot?: number }
  | { type: 'cancelResearch'; slot: number }
  | { type: 'moveArmy'; army: number; to: number }
  | { type: 'mergeArmies'; armies: number[] }
  | { type: 'splitArmy'; army: number }
  | { type: 'produce'; unit: number; count: number; deploy: number }
  | { type: 'setDeploy'; uid: number; province: number }
  | { type: 'cancelProduction'; uid: number }
  | { type: 'moveProduction'; uid: number; to: number }
  | { type: 'declareWar'; target: number }
  | { type: 'proposePeace'; target: number; terms: PeaceTerms }
  | { type: 'proposePact'; target: number; kind: PactKind; temp?: boolean }
  | { type: 'gift'; target: number }
  | { type: 'publicRelations' }
  | { type: 'cancelPact'; target: number; kind: PactKind }
  | { type: 'answerProposal'; id: number; accept: boolean }
  | { type: 'signContract'; contract: number }
  | { type: 'cyberOp'; op: number; target: number }
  | { type: 'assignGeneral'; army: number; general: number }
  | { type: 'createFront'; armies: number[]; enemy: number }
  | { type: 'leaveFront'; armies: number[] }
  | { type: 'deleteFront'; front: number }
  | { type: 'setFrontTargets'; front: number; targets: number[] }
  | { type: 'setFrontAttack'; front: number; on: boolean }
  | { type: 'startFocus'; focus: number }
  | { type: 'cancelFocus' }
  | { type: 'chooseEvent'; id: number; option: number };

export function researchBlocker(f: FactionState, t: number): string | null {
  if (f.techs[t]) return '已研究';
  if (f.research.includes(t)) return '研究中';
  const missing = TECHS[t].requires.filter((id) => !f.techs[TECHS.findIndex((x) => x.id === id)]);
  if (missing.length) return `需要：${missing.map((id) => TECHS.find((x) => x.id === id)?.name ?? id).join('、')}`;
  return null;
}

/** Apply a command for faction `fi`. Returns an error message or null. */
export function applyCommand(s: GameState, fi: number, c: Command): string | null {
  const f = s.factions[fi];
  if (!f || !f.alive) return '势力不存在';
  switch (c.type) {
    case 'gift':
      return sendGift(s, fi, c.target);
    case 'publicRelations':
      return publicRelations(s, fi);
    case 'startFocus':
      return startFocus(s, fi, c.focus);
    case 'cancelFocus':
      return cancelFocus(s, fi);
    case 'chooseEvent':
      return chooseEvent(s, fi, c.id, c.option);
    case 'build': {
      const why = buildBlocker(s, f, c.province, c.building);
      if (why) return why;
      f.queue.push({ uid: s.nextUid++, building: c.building, province: c.province, progress: 0 });
      return null;
    }
    case 'cancelBuild': {
      const i = f.queue.findIndex((q) => q.uid === c.uid);
      if (i < 0) return '队列里没有这个项目';
      f.queue.splice(i, 1);
      return null;
    }
    case 'moveBuild': {
      const i = f.queue.findIndex((q) => q.uid === c.uid);
      if (i < 0) return '队列里没有这个项目';
      const [item] = f.queue.splice(i, 1);
      f.queue.splice(Math.max(0, Math.min(f.queue.length, c.to)), 0, item);
      return null;
    }
    case 'research': {
      const why = researchBlocker(f, c.tech);
      if (why) return why;
      let slot = c.slot ?? f.research.indexOf(-1);
      if (slot < 0 || slot >= f.research.length) return '没有空闲的研究槽';
      f.research[slot] = c.tech;
      return null;
    }
    case 'cancelResearch': {
      if (c.slot < 0 || c.slot >= f.research.length) return '研究槽不存在';
      f.research[c.slot] = -1;
      return null;
    }
    case 'moveArmy': {
      // a direct order takes the army off its front
      const err = orderMove(s, fi, c.army, c.to);
      if (!err) leaveFront(s, fi, [c.army]);
      return err;
    }
    case 'mergeArmies':
      return mergeArmies(s, fi, c.armies);
    case 'splitArmy':
      return splitArmy(s, fi, c.army);
    case 'produce':
      return queueProduction(s, fi, c.unit, c.count, c.deploy);
    case 'setDeploy':
      return setDeploy(s, fi, c.uid, c.province);
    case 'cancelProduction': {
      const i = f.production.findIndex((q) => q.uid === c.uid);
      if (i < 0) return '生产队列里没有这个项目';
      f.production.splice(i, 1);
      return null;
    }
    case 'moveProduction': {
      const i = f.production.findIndex((q) => q.uid === c.uid);
      if (i < 0) return '生产队列里没有这个项目';
      const [item] = f.production.splice(i, 1);
      f.production.splice(Math.max(0, Math.min(f.production.length, c.to)), 0, item);
      return null;
    }
    case 'declareWar':
      return s.campaign ? '战役里不能宣战' : declareWar(s, fi, c.target);
    case 'proposePeace': {
      if (s.campaign) return '战役里对方不接受和谈';
      // the other side decides; another human player is not possible yet
      const why = peaceRefusal(s, c.target, fi, c.terms);
      if (why) return `对方拒绝：${why}`;
      makePeace(s, fi, c.target, c.terms);
      return null;
    }
    case 'proposePact':
      return proposePact(s, fi, c.target, c.kind, !!c.temp);
    case 'cancelPact':
      return cancelPact(s, fi, c.target, c.kind);
    case 'answerProposal':
      return s.proposals.find((p) => p.id === c.id)?.to === fi ? answerProposal(s, c.id, c.accept) : '提议已经失效';
    case 'signContract':
      return signContract(s, fi, c.contract);
    case 'cyberOp':
      return runCyberOp(s, fi, c.op, c.target);
    case 'assignGeneral':
      return assignGeneral(s, fi, c.army, c.general);
    case 'createFront':
      return createFront(s, fi, c.armies, c.enemy);
    case 'leaveFront':
      leaveFront(s, fi, c.armies);
      return null;
    case 'deleteFront':
      return deleteFront(s, fi, c.front);
    case 'setFrontTargets':
      return setFrontTargets(s, fi, c.front, c.targets);
    case 'setFrontAttack':
      return setFrontAttack(s, fi, c.front, c.on);
  }
}

// ---------- tech effects ----------

function completeTech(s: GameState, f: FactionState, t: number) {
  const tech = TECHS[t];
  f.techs[t] = 1;
  for (const e of tech.effects) {
    if (e.key === 'unlock' || e.key === 'unlock_unit') f.unlocked.add(e.target!);
    else if (e.key === 'grayout_repair') {
      for (const pid of ownedProvinces(s, f.index)) {
        if (s.world.grayout[pid] && !s.repaired[pid]) {
          s.repaired[pid] = 1;
          s.world.grayout[pid] = 0;
          recomputeLevels(s, pid);
          s.res.grid[pid] = legacyGrid(s.world.dev[pid], false);
          emit(s, { faction: f.index, kind: 'info', text: `${s.world.provinceById[pid]!.name_zh} 的电网重新亮起`, province: pid });
        }
      }
    } else f.mods[e.key] = (f.mods[e.key] ?? 0) + e.value;
  }
  while (f.research.length < researchSlots(f)) f.research.push(-1);
  emit(s, { faction: f.index, kind: 'researched', text: `研究完成：${tech.name}` });
}

// ---------- daily economy ----------

/** Recompute a faction's daily balance sheet from its provinces and buildings. */
export function computeStats(s: GameState, f: FactionState): FactionStats {
  const st = emptyStats();
  const w = s.world;
  const m = f.mods;
  let pop = 0, powerProd = 0, powerUse = 0, waterProd = 0, waterUse = 0;
  let civ = 0, mil = 0, civCredits = 0, compute = 0, nBuild = 0, slotsFree = 0;
  let industrySum = 0;
  for (const p of w.map.provinces) {
    // occupied provinces produce nothing for either side
    if (w.owner[p.id] !== f.index || w.controller[p.id] !== f.index) continue;
    st.provinces++;
    industrySum += w.industry[p.id];
    const pid = p.id;
    // land that was not ours at the start yields half the taxes and recruits
    const core = s.owner0[pid] === f.index;
    if (!core) st.nonCore++;
    pop += s.res.pop[pid] * (core ? 1 : NON_CORE_YIELD);
    powerProd += s.res.hydro[pid] + s.res.grid[pid];
    waterProd += s.res.water[pid];
    compute += w.dev[pid] * COMPUTE_PER_DEV;
    slotsFree += Math.max(0, slotCount(s, pid, f) - slotsUsed(s, pid));
    // charter zones: the corp maintains the buildings and takes a cut of factory income
    const charter = w.charter[pid] !== NO_CORP;
    const down = sabotagedBuilding(s, pid);
    for (const b of BUILDINGS) {
      // a sabotaged building stands idle
      const n = s.buildings[pid * NB + b.index] - (b.index === down ? 1 : 0);
      if (n <= 0) continue;
      if (!charter) nBuild += n;
      if (b.power > 0) powerProd += b.power * n * solarFactor(s, pid, b);
      else powerUse -= b.power * n;
      if (b.water > 0) waterProd += b.water * n;
      else waterUse -= b.water * n;
      civ += b.build * n;
      mil += b.prod * n;
      civCredits += b.credits * n * (charter ? 1 - CHARTER_CUT : 1) * (core ? 1 : NON_CORE_YIELD);
      compute += b.compute * n;
    }
  }
  powerProd += m.flat_power ?? 0;
  waterProd += m.flat_water ?? 0;
  compute += m.flat_compute ?? 0;
  const popM = pop / 1000;
  powerUse += popM * POP_POWER;
  waterUse += popM * POP_WATER * (1 + (m.water_demand ?? 0));
  powerProd *= 1 + (m.power ?? 0);
  waterProd *= 1 + (m.water ?? 0);
  const powerEff = powerUse > 0 ? Math.min(1, powerProd / powerUse) : 1;
  const waterEff = waterUse > 0 ? Math.min(1, waterProd / waterUse) : 1;

  const stabPenalty = f.stability < 40 ? (40 - f.stability) / 100 : 0;
  const efficiency = Math.max(0.2, powerEff * (1 - stabPenalty));

  st.pop = pop;
  st.powerProd = powerProd;
  st.powerUse = powerUse;
  st.powerEff = powerEff;
  st.waterProd = waterProd;
  st.waterUse = waterUse;
  st.waterEff = waterEff;
  st.efficiency = efficiency;
  st.civ = civ;
  st.mil = mil;
  st.parallel = parallelBuilds(f, civ);
  st.buildPoints = civ * (1 + (m.build_speed ?? 0)) * efficiency;
  st.tax = (BASE_INCOME + popM * TAX_PER_MILLION) * (0.5 + 0.5 * f.stability / 100) * (1 + (m.credits ?? 0)) * (1 - LOBBY_TAX * lobbyingCorps(s, f.index).length);
  st.civIncome = civCredits * efficiency * (1 + (m.credits ?? 0));
  const army = armyUpkeep(s, f.index);
  st.armyUpkeep = army.upkeep;
  st.units = army.units;
  st.upkeep = nBuild * UPKEEP_PER_BUILDING;
  st.income = st.tax + st.civIncome - st.upkeep - st.armyUpkeep;
  st.compute = compute * (1 + (m.compute ?? 0)) * powerEff;
  const slots = researchSlots(f);
  st.researchPerSlot = st.compute / slots;
  st.industry = mil * (1 + (m.prod ?? 0)) * efficiency;
  // an occupied capital cuts the war economy in half (GDD 11.6)
  if (w.controller[w.capital[f.index]] !== f.index) st.industry *= CAPITAL_LOST_INDUSTRY;
  st.slotsFree = slotsFree;
  st.stabilityTarget = Math.max(
    0,
    Math.min(
      100,
      (BASE_STABILITY[f.id] ?? 50) + (m.stability ?? 0) - 25 * (1 - waterEff) - 15 * (1 - powerEff) -
        (f.credits < 0 ? 10 : 0) - nonCoreUnrest(st.nonCore),
    ),
  );
  return st;
}

function stepConstruction(s: GameState, f: FactionState) {
  const st = f.stats;
  let civLeft = st.civ;
  const speed = (1 + (f.mods.build_speed ?? 0)) * st.efficiency;
  const n = Math.min(f.queue.length, st.parallel);
  const done: number[] = [];
  let used = 0;
  for (let i = 0; i < n && civLeft > 0; i++) {
    const q = f.queue[i];
    const b = BUILDINGS[q.building];
    // the province may have changed hands since the item was queued
    if (s.world.owner[q.province] !== f.index) {
      done.push(q.uid);
      continue;
    }
    // occupied: work stops until it is back
    if (s.world.controller[q.province] !== f.index) continue;
    const staff = Math.min(ITEM_CAP, civLeft);
    let dp = (staff / ITEM_CAP) * speed;
    dp = Math.min(dp, b.days - q.progress);
    let charge = (b.cost * dp) / b.days;
    if (charge > Math.max(0, f.credits)) {
      dp *= Math.max(0, f.credits) / charge;
      charge = Math.max(0, f.credits);
    }
    if (dp <= 0) break;
    civLeft -= staff;
    used += staff;
    f.credits -= charge;
    q.progress += dp;
    if (q.progress >= b.days - 1e-6) {
      s.buildings[bIdx(q.province, b.index)]++;
      recomputeLevels(s, q.province);
      done.push(q.uid);
      emit(s, { faction: f.index, kind: 'built', text: `${s.world.provinceById[q.province]!.name_zh}：${b.name}建成`, province: q.province });
    }
  }
  st.buildUsed = used;
  if (done.length) f.queue = f.queue.filter((q) => !done.includes(q.uid));
}

function stepResearch(s: GameState, f: FactionState) {
  const per = f.stats.researchPerSlot;
  for (let i = 0; i < f.research.length; i++) {
    const t = f.research[i];
    if (t < 0) continue;
    f.techProgress[t] += per;
    if (f.techProgress[t] >= techCost(s, t)) {
      f.research[i] = -1;
      completeTech(s, f, t);
    }
  }
}

function stepMonthly(s: GameState, f: FactionState) {
  const st = f.stats;
  f.stability += (st.stabilityTarget - f.stability) * 0.25;
  // population: grows slowly, shrinks under drought
  const growth = st.waterEff >= 1 ? 0.0008 : -0.004 * (1 - st.waterEff);
  for (const pid of ownedProvinces(s, f.index)) s.res.pop[pid] *= 1 + growth;
  if (st.waterEff < 0.85) emit(s, { faction: f.index, kind: 'shortage', text: `缺水：供水只有需求的 ${Math.round(st.waterEff * 100)}%` });
  if (st.powerEff < 0.85) emit(s, { faction: f.index, kind: 'shortage', text: `缺电：所有建筑效率 ${Math.round(st.powerEff * 100)}%` });
}

/** Advance the simulation by one day. AI hooks run through `beforeDay`. */
export function stepDay(s: GameState, beforeDay?: (s: GameState) => void) {
  for (const f of s.factions) if (f.alive) f.stats = computeStats(s, f);
  beforeDay?.(s);
  for (const f of s.factions) {
    if (!f.alive) continue;
    f.credits += f.stats.income;
    stepConstruction(s, f);
    stepResearch(s, f);
  }
  stepFronts(s);
  stepMilitary(s);
  stepFocus(s);
  s.day++;
  stepTimed(s);
  expireEvents(s);
  if (dateOf(s.day).d === 1) {
    for (const f of s.factions) if (f.alive) stepMonthly(s, f);
    stepDiplomacy(s);
    stepCorps(s);
    stepEvents(s);
  }
  for (const f of s.factions) f.alive = s.world.owner.indexOf(f.index) >= 0;
}

/** Refresh every faction's stats without advancing time (after load or a command). */
export function refreshStats(s: GameState) {
  for (const f of s.factions) f.stats = computeStats(s, f);
}

export { NO_OWNER };
