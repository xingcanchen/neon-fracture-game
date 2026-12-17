// Building and tech definitions, parsed from the CSV tables in data/.
// Balance lives in those files; nothing here should hold numbers worth tuning.
import buildingsCsv from '../../data/buildings.csv?raw';
import techsCsv from '../../data/techs.csv?raw';
import unitsCsv from '../../data/units.csv?raw';
import contractsCsv from '../../data/contracts.csv?raw';
import cyberOpsCsv from '../../data/cyber_ops.csv?raw';
import { parseCSV } from './csv';

export type BuildingCondition = '' | 'coastal' | 'dev5';

export interface BuildingDef {
  index: number;
  id: string;
  name: string;
  /** credits, paid gradually while it is built */
  cost: number;
  /** days to build with a fully staffed construction line */
  days: number;
  power: number;
  water: number;
  credits: number;
  compute: number;
  build: number;
  prod: number;
  /** occupies a building slot */
  slot: boolean;
  /** max per province, 0 = only limited by slots */
  max: number;
  requires_tech: string | null;
  condition: BuildingCondition;
  desc: string;
}

export type Branch = 'industry' | 'energy' | 'military' | 'cyberware' | 'network';

export interface Effect {
  key: string;
  value: number;
  /** building / unit id for unlock effects */
  target?: string;
}

export interface TechDef {
  index: number;
  id: string;
  name: string;
  branch: Branch;
  tier: number;
  /** all of these must be researched first */
  requires: string[];
  effects: Effect[];
  desc: string;
}

const num = (s: string) => (s === '' ? 0 : Number(s));

export function parseBuildings(text: string): BuildingDef[] {
  return parseCSV(text).map((r, index) => ({
    index,
    id: r.id,
    name: r.name,
    cost: num(r.cost),
    days: num(r.days),
    power: num(r.power),
    water: num(r.water),
    credits: num(r.credits),
    compute: num(r.compute),
    build: num(r.build),
    prod: num(r.prod),
    slot: r.slot === '1',
    max: num(r.max),
    requires_tech: r.requires_tech || null,
    condition: (r.condition || '') as BuildingCondition,
    desc: r.desc,
  }));
}

export function parseEffects(s: string): Effect[] {
  if (!s) return [];
  return s.split(';').map((part) => {
    const [key, val] = part.split(':').map((x) => x.trim());
    if (key === 'unlock' || key === 'unlock_unit') return { key, value: 1, target: val };
    return { key, value: Number(val) };
  });
}

export function parseTechs(text: string): TechDef[] {
  return parseCSV(text).map((r, index) => ({
    index,
    id: r.id,
    name: r.name,
    branch: r.branch as Branch,
    tier: num(r.tier),
    requires: r.requires ? r.requires.split('|').map((x) => x.trim()) : [],
    effects: parseEffects(r.effects),
    desc: r.desc,
  }));
}

export type UnitTrait = '' | 'garrison' | 'urban' | 'plains' | 'artillery' | 'drone' | 'cyber' | 'gunship';

export interface UnitDef {
  index: number;
  id: string;
  name: string;
  width: number;
  /** paid when production of the unit starts */
  credits: number;
  /** industry points poured in before it leaves the factory */
  industry: number;
  strength: number;
  soft: number;
  hard: number;
  defense: number;
  hardness: number;
  speed: number;
  requires_tech: string | null;
  trait: UnitTrait;
  desc: string;
}

export function parseUnits(text: string): UnitDef[] {
  return parseCSV(text).map((r, index) => ({
    index,
    id: r.id,
    name: r.name,
    width: num(r.width),
    credits: num(r.credits),
    industry: num(r.industry),
    strength: num(r.strength),
    soft: num(r.soft),
    hard: num(r.hard),
    defense: num(r.defense),
    hardness: num(r.hardness),
    speed: num(r.speed),
    requires_tech: r.requires_tech || null,
    trait: (r.trait || '') as UnitTrait,
    desc: r.desc,
  }));
}

export const UNITS = parseUnits(unitsCsv);
export const UNIT = Object.fromEntries(UNITS.map((u) => [u.id, u])) as Record<string, UnitDef>;

export const BUILDINGS = parseBuildings(buildingsCsv);
export const TECHS = parseTechs(techsCsv);
export const BUILDING = Object.fromEntries(BUILDINGS.map((b) => [b.id, b])) as Record<string, BuildingDef>;
export const TECH = Object.fromEntries(TECHS.map((t) => [t.id, t])) as Record<string, TechDef>;
export const NB = BUILDINGS.length;

export const BRANCHES: { id: Branch; name: string }[] = [
  { id: 'industry', name: '工业' },
  { id: 'energy', name: '能源与环境' },
  { id: 'military', name: '军事装备' },
  { id: 'cyberware', name: '义体' },
  { id: 'network', name: '网络' },
];

export const UNIT_NAMES: Record<string, string> = Object.fromEntries(UNITS.map((u) => [u.id, u.name]));

const EFFECT_NAMES: Record<string, [string, boolean]> = {
  // key: [label, shown as a percentage]
  build_speed: ['建造速度', true],
  credits: ['信用点收入', true],
  research_slot: ['研究槽', false],
  parallel_builds: ['同时建造项目', false],
  slots: ['每省建筑槽', false],
  prod: ['工业值', true],
  power: ['电力产出', true],
  water: ['水产出', true],
  cyber_defense: ['网络防御', true],
  stability: ['稳定度', false],
  water_demand: ['用水需求', true],
  soft_attack: ['软攻', true],
  artillery: ['炮兵伤害', true],
  armor: ['装甲', true],
  hard_attack: ['硬攻', true],
  urban_combat: ['城市战', true],
  defense: ['防御', true],
  combat: ['战斗力', true],
  overload: ['神经过载风险', true],
  compute: ['算力', true],
  cyber_attack: ['网络攻击', true],
  augment_cost: ['义体兵种造价', true],
};

export function describeEffect(e: Effect): string {
  if (e.key === 'unlock') return `解锁建筑：${BUILDING[e.target!]?.name ?? e.target}`;
  if (e.key === 'unlock_unit') return `解锁兵种：${UNIT_NAMES[e.target!] ?? e.target}`;
  if (e.key === 'grayout_repair') return '修复本国灰冬断电带（发展 +3）';
  const [label, pct] = EFFECT_NAMES[e.key] ?? [e.key, false];
  const sign = e.value >= 0 ? '+' : '−';
  const v = Math.abs(e.value);
  return `${label} ${sign}${pct ? `${Math.round(v * 100)}%` : v}`;
}

// ---------- corporate contracts (data/contracts.csv)

export interface ContractEffect {
  key: string;
  value: number;
  /** unit id for units / mercs */
  target?: string;
}

export interface ContractDef {
  index: number;
  id: string;
  corp: string;
  name: string;
  upfront: number;
  monthly: number;
  /** 0 = permanent */
  months: number;
  influence: number;
  /** charter zones handed over when signing */
  charter: number;
  effects: ContractEffect[];
  desc: string;
}

/** "units:armor*3;flat_power:20" */
function parseContractEffects(text: string): ContractEffect[] {
  return text
    .split(';')
    .filter(Boolean)
    .map((part) => {
      const [key, raw] = part.split(':');
      const m = /^([a-z_]+)\*(\d+)$/.exec(raw);
      return m ? { key, target: m[1], value: Number(m[2]) } : { key, value: Number(raw) };
    });
}

export function parseContracts(text: string): ContractDef[] {
  return parseCSV(text).map((r, index) => ({
    index,
    id: r.id,
    corp: r.corp,
    name: r.name,
    upfront: num(r.upfront),
    monthly: num(r.monthly),
    months: num(r.months),
    influence: num(r.influence),
    charter: num(r.charter),
    effects: parseContractEffects(r.effects),
    desc: r.desc,
  }));
}

// ---------- cyber operations (data/cyber_ops.csv)

export interface CyberOpDef {
  index: number;
  id: string;
  name: string;
  cost: number;
  cooldown: number;
  /** how long the effect lasts, 0 = instant */
  days: number;
  target: 'province' | 'army' | 'faction';
  desc: string;
}

export function parseCyberOps(text: string): CyberOpDef[] {
  return parseCSV(text).map((r, index) => ({
    index,
    id: r.id,
    name: r.name,
    cost: num(r.cost),
    cooldown: num(r.cooldown),
    days: num(r.days),
    target: r.target as CyberOpDef['target'],
    desc: r.desc,
  }));
}

export const CONTRACTS = parseContracts(contractsCsv);
export const CONTRACT = Object.fromEntries(CONTRACTS.map((c) => [c.id, c])) as Record<string, ContractDef>;
export const CYBER_OPS = parseCyberOps(cyberOpsCsv);
export const CYBER_OP = Object.fromEntries(CYBER_OPS.map((c) => [c.id, c])) as Record<string, CyberOpDef>;
