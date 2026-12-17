// Megacorps: influence per faction, contracts that trade influence (and
// sometimes a charter zone) for money, troops or resources, lobbying above
// 50 influence and corporate power grabs above 80.
import { CONTRACTS, UNIT, type ContractDef } from './defs';
import { emit, ownedProvinces } from './engine';
import { freshUnit, newArmy } from './military';
import { rand } from './rng';
import type { FactionState, GameState, Unit } from './state';
import { NO_CORP } from './world';

/** influence lost every month */
export const INFLUENCE_DECAY = 2;
export const LOBBY_AT = 50;
export const COUP_AT = 80;
/** tax lost per lobbying corp */
export const LOBBY_TAX = 0.05;
/** monthly chance of a power grab per corp above COUP_AT */
const COUP_CHANCE = 0.06;
/** share of a charter zone's factory income that goes to the corp */
export const CHARTER_CUT = 0.3;

const nC = (s: GameState) => s.world.corps.length;
export const influence = (s: GameState, fi: number, corp: number) => s.influence[fi * nC(s) + corp];

function addInfluence(s: GameState, fi: number, corp: number, d: number) {
  const i = fi * nC(s) + corp;
  s.influence[i] = Math.max(0, Math.min(100, s.influence[i] + d));
}

const corpIndex = (s: GameState, id: string) => s.world.corpIndex.get(id) ?? -1;
const corpName = (s: GameState, i: number) => s.world.corps[i]?.name ?? '?';

/** Starting influence: scenario values plus 20 for every charter zone. */
export function initCorps(s: GameState) {
  const w = s.world;
  w.factions.forEach((_, fi) => w.corps.forEach((_, ci) => (s.influence[fi * nC(s) + ci] = w.corpInfluence[fi]?.[ci] ?? 0)));
  for (const p of w.map.provinces) if (w.charter[p.id] !== NO_CORP && w.owner[p.id] >= 0) addInfluence(s, w.owner[p.id], w.charter[p.id], 20);
}

/** Corps currently lobbying a faction (influence above LOBBY_AT). */
export function lobbyingCorps(s: GameState, fi: number): number[] {
  return s.world.corps.map((_, ci) => ci).filter((ci) => influence(s, fi, ci) > LOBBY_AT);
}

/** Where a new charter zone goes: the least developed held province without one, never the capital. */
function charterSpot(s: GameState, fi: number, exclude: number[] = []): number {
  const w = s.world;
  const cands = ownedProvinces(s, fi).filter(
    (p) => w.controller[p] === fi && w.charter[p] === NO_CORP && p !== w.capital[fi] && !exclude.includes(p),
  );
  cands.sort((a, b) => w.dev[a] - w.dev[b]);
  return cands[0] ?? -1;
}

export function contractBlocker(s: GameState, f: FactionState, c: ContractDef): string | null {
  if (s.campaign) return '战役里没有企业合同';
  if (s.world.factions[f.index].corpBan) return '工团章程禁止和企业签约';
  if (f.contracts.some((a) => a.contract === c.index)) return '这份合同还在执行';
  if (f.credits < c.upfront) return `需要 ${c.upfront} 信用点`;
  if (c.charter > 0) {
    const spots: number[] = [];
    for (let i = 0; i < c.charter; i++) {
      const p = charterSpot(s, f.index, spots);
      if (p < 0) return '没有可以划为特许区的省份';
      spots.push(p);
    }
  }
  return null;
}

function unitsOf(effects: ContractDef['effects'], key: string): Unit[] {
  const out: Unit[] = [];
  for (const e of effects) if (e.key === key && e.target) for (let i = 0; i < e.value; i++) out.push(freshUnit(UNIT[e.target].index));
  return out;
}

/** effects that live in f.mods while the contract runs */
const MOD_KEYS = new Set(['flat_power', 'flat_water', 'flat_compute', 'cyber_defense', 'augment_cost', 'stability']);

function applyMods(f: FactionState, c: ContractDef, sign: 1 | -1) {
  for (const e of c.effects) if (MOD_KEYS.has(e.key)) f.mods[e.key] = (f.mods[e.key] ?? 0) + sign * e.value;
}

export function signContract(s: GameState, fi: number, contract: number): string | null {
  const f = s.factions[fi];
  const c = CONTRACTS[contract];
  if (!c) return '合同不存在';
  const why = contractBlocker(s, f, c);
  if (why) return why;
  const w = s.world;
  const ci = corpIndex(s, c.corp);
  f.credits -= c.upfront;
  const provinces: number[] = [];
  for (let i = 0; i < c.charter; i++) {
    const p = charterSpot(s, fi, provinces);
    w.charter[p] = ci;
    provinces.push(p);
  }
  for (const e of c.effects) if (e.key === 'credits_now') f.credits += e.value;
  const home = w.controller[w.capital[fi]] === fi ? w.capital[fi] : ownedProvinces(s, fi).find((p) => w.controller[p] === fi) ?? -1;
  const given = unitsOf(c.effects, 'units');
  if (given.length && home >= 0) newArmy(s, fi, home, given);
  let army = -1;
  const mercs = unitsOf(c.effects, 'mercs');
  if (mercs.length && home >= 0) {
    const a = newArmy(s, fi, home, mercs);
    a.name = `${corpName(s, ci)}雇佣兵`;
    army = a.id;
  }
  applyMods(f, c, 1);
  f.contracts.push({ contract: c.index, monthsLeft: c.months, army, provinces });
  addInfluence(s, fi, ci, c.influence);
  const zone = provinces.length ? `，${provinces.map((p) => w.provinceById[p]!.name_zh).join('、')}划为特许区` : '';
  emit(s, { faction: fi, kind: 'corp', text: `与${corpName(s, ci)}签订「${c.name}」${zone}` });
  return null;
}

/** Lump repayments falling due within `months`: what an AI keeps back from spending. */
export function debtDue(f: FactionState, months = 6): number {
  let due = 0;
  for (const a of f.contracts) {
    if (a.monthsLeft > months) continue;
    for (const e of CONTRACTS[a.contract].effects) if (e.key === 'repay') due += e.value;
  }
  return due;
}

function endContract(s: GameState, f: FactionState, idx: number) {
  const a = f.contracts[idx];
  const c = CONTRACTS[a.contract];
  applyMods(f, c, -1);
  for (const e of c.effects) if (e.key === 'repay') f.credits -= e.value;
  if (a.army >= 0) s.armies = s.armies.filter((x) => x.id !== a.army);
  f.contracts.splice(idx, 1);
  const repay = c.effects.find((e) => e.key === 'repay');
  emit(s, {
    faction: f.index,
    kind: 'corp',
    text: `「${c.name}」到期${repay ? `，偿还 ${repay.value} 信用点` : ''}${a.army >= 0 ? '，雇佣兵撤走' : ''}`,
  });
}

/** Monthly: pay running contracts, end expired ones, influence decays, lobbying and power grabs. */
export function stepCorps(s: GameState) {
  const w = s.world;
  for (const f of s.factions) {
    if (!f.alive) {
      f.contracts = [];
      continue;
    }
    for (let i = f.contracts.length - 1; i >= 0; i--) {
      const a = f.contracts[i];
      const c = CONTRACTS[a.contract];
      f.credits -= c.monthly;
      if (c.months > 0 && --a.monthsLeft <= 0) endContract(s, f, i);
    }
    for (let ci = 0; ci < nC(s); ci++) {
      const before = influence(s, f.index, ci);
      // charter zones keep a floor under the corp's influence
      const zones = w.map.provinces.filter((p) => w.charter[p.id] === ci && w.owner[p.id] === f.index).length;
      addInfluence(s, f.index, ci, before > zones * 10 ? -INFLUENCE_DECAY : 0);
      const now = influence(s, f.index, ci);
      if (before <= LOBBY_AT && now > LOBBY_AT) {
        emit(s, { faction: f.index, kind: 'corp', text: `${corpName(s, ci)}开始游说政府：税收 −${LOBBY_TAX * 100}%` });
      }
      if (now > COUP_AT && rand(s) < COUP_CHANCE) corpPowerGrab(s, f, ci);
    }
  }
}

/** Above COUP_AT a corp may force a new charter zone on the state and shake it. */
function corpPowerGrab(s: GameState, f: FactionState, ci: number) {
  const w = s.world;
  const p = charterSpot(s, f.index);
  if (p >= 0) w.charter[p] = ci;
  f.stability = Math.max(0, f.stability - 10);
  addInfluence(s, f.index, ci, -20);
  const zone = p >= 0 ? `，强行把${w.provinceById[p]!.name_zh}划为特许区` : '';
  emit(s, { faction: f.index, kind: 'corp', text: `企业夺权：${corpName(s, ci)}操纵议会${zone}，稳定度 −10`, province: p >= 0 ? p : undefined });
}

/** Charter zones a faction holds, with the corp. */
export function charterZones(s: GameState, fi: number): { province: number; corp: number }[] {
  const w = s.world;
  return w.map.provinces.filter((p) => w.owner[p.id] === fi && w.charter[p.id] !== NO_CORP).map((p) => ({ province: p.id, corp: w.charter[p.id] }));
}
