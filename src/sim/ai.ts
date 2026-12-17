// Economic AI: keeps power and water in balance, then grows factories,
// compute according to a per-faction personality, and keeps the
// research slots busy. Runs weekly per faction, staggered across days.
import { BUILDING, BUILDINGS, TECHS, type Branch } from './defs';
import { applyCommand, buildBlocker, ownedProvinces, researchBlocker, techCost } from './engine';
import { rand } from './rng';
import { debtDue } from './corps';
import { runArmyAI, runPeaceAI, runProductionAI, runWarAI } from './aiMilitary';
import { dateOf } from './engine';
import { runCampaign } from './campaign';
import { aiPickFocus } from './focus';
import { runContractAI, runCyberAI, runDiplomacyAI } from './aiStrategy';
import type { FactionState, GameState } from './state';

interface Personality {
  /** relative desire for each growth building */
  build: Partial<Record<'civ' | 'mil' | 'datacenter', number>>;
  branch: Partial<Record<Branch, number>>;
  /** credits kept in reserve before queueing more */
  reserve: number;
}

const DEFAULT: Personality = {
  build: { civ: 3, mil: 2, datacenter: 1.5 },
  branch: { industry: 1.2, energy: 1, military: 1, cyberware: 0.8, network: 0.8 },
  reserve: 150,
};

const PERSONALITY: Record<string, Partial<Personality>> = {
  directorate: { build: { civ: 2, mil: 3.5, datacenter: 1 }, branch: { military: 1.6, industry: 1.1, energy: 0.8, cyberware: 0.7, network: 1 } },
  syndicate: { build: { civ: 3.5, mil: 2.5, datacenter: 0.8 }, branch: { industry: 1.8, military: 1.1, energy: 0.8, cyberware: 0.6, network: 0.6 } },
  cascadia: { build: { civ: 2.5, mil: 1, datacenter: 2 }, branch: { energy: 1.6, network: 1.2, industry: 1, military: 0.7, cyberware: 0.8 } },
  charter: { build: { civ: 2, mil: 1, datacenter: 3.5 }, branch: { network: 1.8, cyberware: 1.4, industry: 0.9, energy: 0.9, military: 0.6 } },
  lonestar: { build: { civ: 3, mil: 2.5, datacenter: 1 }, branch: { military: 1.4, energy: 1.2, industry: 1.1, cyberware: 0.8, network: 0.6 } },
  compact: { build: { civ: 2.5, mil: 2, datacenter: 1 }, branch: { energy: 1.8, military: 1.1, industry: 1, cyberware: 0.6, network: 0.7 } },
  coral: { build: { civ: 2, mil: 1, datacenter: 2 }, branch: { cyberware: 1.6, network: 1.3, energy: 1 } },
};

function personality(id: string): Personality {
  const p = PERSONALITY[id] ?? {};
  return {
    build: { ...DEFAULT.build, ...p.build },
    branch: { ...DEFAULT.branch, ...p.branch },
    reserve: p.reserve ?? DEFAULT.reserve,
  };
}

function pick<T>(s: GameState, items: T[], weight: (t: T) => number): T | null {
  let total = 0;
  for (const it of items) total += Math.max(0, weight(it));
  if (total <= 0) return null;
  let r = rand(s) * total;
  for (const it of items) {
    r -= Math.max(0, weight(it));
    if (r <= 0) return it;
  }
  return items[items.length - 1] ?? null;
}

/** Best province to put `buildingId` in, or -1. */
function placeFor(s: GameState, f: FactionState, buildingId: string, owned: number[]): number {
  const b = BUILDING[buildingId];
  const w = s.world;
  let best = -1;
  let bestScore = -Infinity;
  for (const pid of owned) {
    if (buildBlocker(s, f, pid, b.index)) continue;
    const p = w.provinceById[pid]!;
    let score = rand(s) * 0.5;
    if (buildingId === 'solar') score += (p.terrain === 'desert' ? 3 : 0) - w.dev[pid] * 0.2;
    else if (buildingId === 'desal' || buildingId === 'well') score += s.res.pop[pid] / 2000;
    else score += w.dev[pid];
    if (score > bestScore) {
      bestScore = score;
      best = pid;
    }
  }
  return best;
}

function queuedDelta(f: FactionState, key: 'power' | 'water') {
  let d = 0;
  for (const q of f.queue) d += BUILDINGS[q.building][key];
  return d;
}

function chooseBuild(s: GameState, f: FactionState, pers: Personality, owned: number[]): string | null {
  const st = f.stats;
  const powerAfter = st.powerProd + queuedDelta(f, 'power') - st.powerUse;
  const waterAfter = st.waterProd + queuedDelta(f, 'water') - st.waterUse;
  // keep a margin for the next factory
  if (waterAfter < st.waterUse * 0.05 + 1) {
    if (placeFor(s, f, 'desal', owned) >= 0) return 'desal';
    if (placeFor(s, f, 'well', owned) >= 0) return 'well';
  }
  if (powerAfter < st.powerUse * 0.06 + 6) return f.unlocked.has('fusion') && f.credits > 600 ? 'fusion' : 'solar';

  const civBusy = st.civ <= st.parallel * 10 + 2;
  const options = Object.entries(pers.build) as [keyof Personality['build'], number][];
  const choice = pick(s, options, ([id, wgt]) => {
    if (placeFor(s, f, id, owned) < 0) return 0;
    if (id === 'civ' && !civBusy) return wgt * 0.25;
    return wgt;
  });
  return choice ? choice[0] : null;
}

export function runEconomyAI(s: GameState, f: FactionState) {
  const pers = personality(f.id);
  const owned = ownedProvinces(s, f.index);
  const st = f.stats;

  // construction: keep the active lines plus one waiting item fed
  for (let guard = 0; guard < 4 && f.queue.length < st.parallel + 1; guard++) {
    const pending = f.queue.reduce((sum, q) => sum + BUILDINGS[q.building].cost * (1 - q.progress / BUILDINGS[q.building].days), 0);
    if (f.credits - pending * 0.3 < pers.reserve && st.income < 5) break;
    // save up for loans falling due
    if (f.credits - pending * 0.3 < debtDue(f)) break;
    const id = chooseBuild(s, f, pers, owned);
    if (!id) break;
    const pid = placeFor(s, f, id, owned);
    if (pid < 0) break;
    applyCommand(s, f.index, { type: 'build', province: pid, building: BUILDING[id].index });
  }

  // research: fill empty slots, cheaper and favoured branches first
  for (let slot = 0; slot < f.research.length; slot++) {
    if (f.research[slot] !== -1) continue;
    const avail = TECHS.filter((t) => !researchBlocker(f, t.index));
    const t = pick(s, avail, (t) => (pers.branch[t.branch] ?? 1) * (4000 / techCost(s, t.index)) ** 2);
    if (t) applyCommand(s, f.index, { type: 'research', tech: t.index, slot });
  }
}

/** Run the AI for every non-player faction whose turn it is today. */
export function runAI(s: GameState) {
  if (s.campaign) return runCampaignAI(s);
  for (const f of s.factions) {
    if (!f.alive || f.index === s.player) continue;
    if ((s.day + f.index) % 7 === 0) {
      runEconomyAI(s, f);
      runProductionAI(s, f);
      runCyberAI(s, f);
    }
    if ((s.day + f.index) % 2 === 0) runArmyAI(s, f);
    if (!f.focus) aiPickFocus(s, f);
  }
  if (dateOf(s.day).d === 1) {
    runPeaceAI(s);
    runWarAI(s);
    runDiplomacyAI(s);
    for (const f of s.factions) if (f.alive && f.index !== s.player) runContractAI(s, f);
  }
}

/** Campaign: the script sends the waves, the enemy's armies fight with the tactical AI, no diplomacy. */
function runCampaignAI(s: GameState) {
  runCampaign(s);
  const c = s.campaign!;
  const f = s.factions[c.enemy];
  if (!f.alive) return;
  if (c.def.enemyEconomy && (s.day + f.index) % 7 === 0) {
    runEconomyAI(s, f);
    runProductionAI(s, f);
  }
  if ((s.day + f.index) % 2 === 0) runArmyAI(s, f);
}
