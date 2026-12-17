/// <reference lib="webworker" />
// Simulation host. Owns the GameState, advances days on a timer and posts
// snapshots to the UI. All game rules live in engine.ts / ai.ts.
import factionsData from '../../data/factions.json';
import corpsData from '../../data/corps.json';
import scenarioData from '../../data/scenarios/2071.json';
import type { CorpDef, FactionDef, ScenarioDef } from './types';
import { createWorld } from './world';
import { slotCount, slotsUsed, type GameState } from './state';
import { newGame } from './game';
import { GENERALS, applyLoadout, generalBonus } from './meta';
import { applyCommand, buildBlocker, dateOf, dateString, refreshStats, researchBlocker, researchSlots, stepDay, techCost } from './engine';
import { runAI } from './ai';
import { applyDifficulty } from './difficulty';
import { restoreGame, saveGame } from './save';
import { frontProvinces, nextTarget } from './fronts';
import { BUILDINGS, TECHS, UNITS } from './defs';
import {
  armyHealth, armyPower, armyWidth, autoDepot, declareBlocker, depots, distKm, enemiesOf, etaDays, inBattle, occupationDays, produceBlocker, engagedArmies,
  warDays, warScore,
} from './military';
import { SPEEDS, type FromWorker, type Snapshot, type ToWorker } from './protocol';
import { nextWaveIn, objectiveStatus, skipTutorial, updateTutorial } from './campaign';
import { levelById } from './levels';
import {
  PR_COST, allyDays, claims, evaluatePact, giftBlocker, giftCost, hasPact, napDays, offerPeace, pactBlocker, peacePreview, prBlocker, relation,
  setPact, subsidyCost,
} from './diplomacy';
import { alliesOf, atWar, declareWar, setWar } from './military';
import { contractBlocker, influence, lobbyingCorps } from './corps';
import { cyberChance, cyberReadyIn, sabotagedBuilding } from './cyber';
import { CONTRACTS, CYBER_OPS } from './defs';
import { FOCUSES, focusBlocker } from './focus';
import { EVENT_DAYS } from './events';
import type { PactKind } from './state';

const KINDS: PactKind[] = ['alliance', 'nap', 'access'];

declare const self: DedicatedWorkerGlobalScope;

let s: GameState | null = null;
let speed = 2;
let paused = true;
let watched: number | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let eventCursor = 0;

const post = (m: FromWorker) => self.postMessage(m);

/** Living faction pairs (a < b) for which `test` holds. */
function pairs(st: GameState, test: (a: number, b: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  for (const f of st.factions) for (const g of st.factions) if (f.index < g.index && f.alive && g.alive && test(f.index, g.index)) out.push([f.index, g.index]);
  return out;
}

function snapshot(): Snapshot {
  const st = s!;
  const w = st.world;
  // armies fighting today in each battle (the rest wait their turn)
  const engaged = new Set<number>();
  for (const b of st.battles)
    for (const side of [b.attacker, b.defender])
      for (const a of engagedArmies(st.armies.filter((x) => x.owner === side && x.province === b.province && !x.retreating))) engaged.add(a.id);
  const pf = st.player >= 0 ? st.factions[st.player] : null;
  const events = st.events.filter((e) => e.seq > eventCursor);
  eventCursor = st.eventSeq;
  return {
    difficulty: st.difficulty,
    day: st.day,
    date: dateString(st.day),
    speed,
    paused,
    factions: st.factions.map((f) => ({
      index: f.index,
      id: f.id,
      alive: f.alive,
      credits: f.credits,
      stability: f.stability,
      techCount: f.techs.reduce((a, b) => a + b, 0),
      stats: f.stats,
      infamy: f.infamy,
    })),
    player: pf && {
      faction: pf.index,
      techs: Array.from(pf.techs),
      research: [...pf.research],
      techProgress: TECHS.map((t) => Math.min(1, pf.techProgress[t.index] / techCost(st, t.index))),
      techCost: TECHS.map((t) => techCost(st, t.index)),
      techBlockers: TECHS.map((t) => researchBlocker(pf, t.index)),
      queue: pf.queue.map((q) => ({ ...q })),
      mods: { ...pf.mods },
      unlocked: [...pf.unlocked],
      slots: researchSlots(pf),
      production: pf.production.map((p) => ({ ...p })),
      unitBlockers: UNITS.map((u) => produceBlocker(pf, u.index)),
      depots: depots(st, pf.index),
      autoDepot: autoDepot(st, pf.index),
      capitalLost: st.world.controller[st.world.capital[pf.index]] !== pf.index,
      wars: enemiesOf(st, pf.index).map((e) => ({ faction: e, score: warScore(st, pf.index, e), days: warDays(st, pf.index, e) })),
      declareBlockers: st.factions.map((f) => declareBlocker(st, pf.index, f.index)),
      diplomacy: {
        relations: st.factions.map((f) => relation(st, pf.index, f.index)),
        pacts: st.factions.map((f) => ({
          alliance: hasPact(st, pf.index, f.index, 'alliance'),
          nap: napDays(st, pf.index, f.index),
          access: hasPact(st, pf.index, f.index, 'access'),
        })),
        claims: st.factions.map((f) => (f.index === pf.index ? 0 : claims(st, pf.index, f.index))),
        offers: st.factions.map((f) =>
          Object.fromEntries(
            KINDS.map((k) => {
              const blocker = f.index === pf.index ? '自己' : pactBlocker(st, pf.index, f.index, k);
              return [k, { blocker, verdict: blocker ? null : evaluatePact(st, pf.index, f.index, k) }];
            }),
          ) as Record<PactKind, { blocker: string | null; verdict: ReturnType<typeof evaluatePact> | null }>,
        ),
        proposals: st.proposals.filter((p) => p.to === pf.index).map((p) => ({ ...p, ...peacePreview(st, p) })),
        temp: st.factions.map((f) => {
          const blocker = f.index === pf.index ? '自己' : pactBlocker(st, pf.index, f.index, 'alliance');
          return { blocker, verdict: blocker ? null : evaluatePact(st, pf.index, f.index, 'alliance', true) };
        }),
        subsidy: st.factions.map((f) => subsidyCost(st, f.index)),
        allyDays: st.factions.map((f) => allyDays(st, pf.index, f.index)),
        gift: st.factions.map((f) => ({ cost: giftCost(st, f.index), blocker: f.index === pf.index ? '自己' : giftBlocker(st, pf.index, f.index) })),
        joiners: st.factions.map((f) => (f.index === pf.index ? [] : alliesOf(st, f.index).filter((c) => c !== pf.index && !atWar(st, pf.index, c)))),
        pr: { cost: PR_COST, blocker: prBlocker(st, pf.index) },
      },
      corps: {
        influence: w.corps.map((_, ci) => influence(st, pf.index, ci)),
        contracts: pf.contracts.map((c) => ({ contract: c.contract, monthsLeft: c.monthsLeft, provinces: [...c.provinces] })),
        blockers: CONTRACTS.map((c) => contractBlocker(st, pf, c)),
        lobbying: lobbyingCorps(st, pf.index),
      },
      cyber: {
        ready: CYBER_OPS.map((o) => cyberReadyIn(st, pf.index, o.index)),
        chance: st.factions.map((f) => (f.index === pf.index ? 0 : cyberChance(st, pf.index, f.index))),
      },
      generals: st.generals.map((g) => ({
        general: g.general,
        level: g.level,
        army: g.army,
        wounded: Math.max(0, g.woundedUntil - st.day),
        ...generalBonus(GENERALS[g.general].style, g.level),
      })),
      merit: st.merit,
      focus: pf.focus && { ...pf.focus },
      focusDone: [...pf.focusDone],
      focusBlockers: FOCUSES.map((d) => focusBlocker(st, pf, d.index)),
      timed: pf.timed.map((t) => ({ key: t.key, value: t.value, days: t.until - st.day })),
      events: st.pendingEvents
        .filter((p) => p.faction === pf.index)
        .map((p) => ({ id: p.id, event: p.event, days: EVENT_DAYS - (st.day - p.day) })),
      fronts: st.fronts
        .filter((f) => f.owner === pf.index)
        .map((f) => ({ ...f, armies: [...f.armies], targets: [...f.targets], border: frontProvinces(st, f.owner, f.enemy), next: f.attacking ? nextTarget(st, f) : -1 })),
    },
    watched:
      watched === null
        ? null
        : {
            province: watched,
            slots: slotCount(st, watched, w.owner[watched] >= 0 ? st.factions[w.owner[watched]] : undefined),
            used: slotsUsed(st, watched),
            pop: st.res.pop[watched],
            hydro: st.res.hydro[watched],
            grid: st.res.grid[watched],
            water: st.res.water[watched],
            blockers: BUILDINGS.map((b) => (pf ? buildBlocker(st, pf, watched!, b.index) : '观战模式')),
            occupation: st.occ[watched],
            occupier: st.occBy[watched],
            occupationDays: occupationDays(st, watched),
            sabotage:
              sabotagedBuilding(st, watched) >= 0 ? { building: sabotagedBuilding(st, watched), days: st.sabotageUntil[watched] - st.day } : null,
            jam: Math.max(0, st.jamUntil[watched] - st.day),
          },
    dev: Float32Array.from(w.dev),
    industry: Float32Array.from(w.industry),
    data: Float32Array.from(w.data),
    grayout: Uint8Array.from(w.grayout),
    owner: Int16Array.from(w.owner),
    controller: Int16Array.from(w.controller),
    capital: Int32Array.from(w.capital),
    charter: Int16Array.from(w.charter),
    buildings: Uint8Array.from(st.buildings),
    events,
    armies: st.armies.map((a) => {
      const h = armyHealth(a);
      return {
        id: a.id,
        owner: a.owner,
        name: a.name,
        province: a.province,
        path: [...a.path],
        t: a.path.length ? Math.min(1, a.progress / distKm(st, a.province, a.path[0])) : 0,
        units: a.units.map((u) => ({ ...u })),
        retreating: a.retreating,
        battle: inBattle(st, a),
        eta: a.path.length ? etaDays(st, a) : 0,
        power: armyPower(a),
        str: h.str,
        width: armyWidth(a),
        engaged: engaged.has(a.id),
      };
    }),
    battles: st.battles.map((b) => ({ ...b })),
    wars: st.factions.flatMap((f) => enemiesOf(st, f.index).filter((e) => e > f.index).map((e) => [f.index, e] as [number, number])),
    alliances: pairs(st, (a, b) => hasPact(st, a, b, 'alliance')),
    naps: pairs(st, (a, b) => hasPact(st, a, b, 'nap')),
    campaign: st.campaign
      ? {
          id: st.campaign.def.id,
          day: st.day,
          timeLimit: st.campaign.def.timeLimit,
          objectives: objectiveStatus(st),
          tutorial: st.campaign.tutorial,
          outcome: st.campaign.outcome,
          outcomeText: st.campaign.outcomeText,
          nextWave: nextWaveIn(st),
        }
      : null,
  };
}

const publish = () => post({ type: 'snapshot', snapshot: snapshot() });

function schedule() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (!s || paused) return;
  const ms = SPEEDS[speed];
  timer = setTimeout(tick, ms);
}

function tick() {
  timer = null;
  if (!s || paused) return;
  const decided = !!s.campaign?.outcome;
  stepDay(s, runAI);
  // a campaign level that just ended stops the clock
  if (s.campaign?.outcome && !decided) paused = true;
  // monthly autosave, one slot per faction (and level)
  if (s.player >= 0 && !s.campaign?.outcome && dateOf(s.day).d === 1) {
    const id = `auto-${s.factions[s.player].id}${s.campaign ? `-${s.campaign.def.id}` : ''}`;
    post({ type: 'saveData', reqId: 0, data: saveGame(s, { id, name: '自动存档', auto: true }) });
  }
  publish();
  schedule();
}

/**
 * Dev-only shortcuts that set up the situations behind the diplomacy pop-ups:
 * - peace: `faction` (at war with the player, declared if needed) offers peace, ceding the line of control
 * - join: `faction` becomes the player's ally and `other` attacks it
 * - capitulate: the player occupies all of `faction`'s provinces; it surrenders next day
 */
function debugOp(st: GameState, op: string, f: number, other?: number) {
  const pl = st.player;
  if (pl < 0 || f === pl) return;
  const forceWar = (a: number, b: number) => {
    if (atWar(st, a, b)) return;
    for (const k of ['alliance', 'nap', 'access'] as const) setPact(st, a, b, k, false);
    const n = st.factions.length;
    st.truce[a * n + b] = st.truce[b * n + a] = 0;
    if (declareWar(st, a, b)) setWar(st, a, b, true);
  };
  if (op === 'peace') {
    forceWar(pl, f);
    offerPeace(st, f, pl, 'cede');
  } else if (op === 'join' && other !== undefined && other !== pl && other !== f) {
    if (atWar(st, pl, f)) setWar(st, pl, f, false);
    setPact(st, pl, f, 'nap', false);
    setPact(st, pl, f, 'alliance', true);
    if (atWar(st, other, f)) setWar(st, other, f, false);
    for (const k of ['alliance', 'nap', 'access'] as const) setPact(st, other, f, k, false);
    if (declareWar(st, other, f)) console.warn('debug join: declareWar refused');
  } else if (op === 'capitulate') {
    forceWar(pl, f);
    const w = st.world;
    const own = w.map.provinces.filter((p) => w.owner[p.id] === f).map((p) => p.id);
    for (const id of own) w.controller[id] = pl;
  }
}

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  switch (m.type) {
    case 'init': {
      const world = createWorld(m.map, factionsData as FactionDef[], corpsData as CorpDef[], scenarioData as ScenarioDef);
      const campaign = m.campaign ? levelById(m.campaign) : undefined;
      if (m.campaign && !campaign) throw new Error(`unknown campaign level ${m.campaign}`);
      if (m.save) {
        try {
          s = restoreGame(m.save, world);
        } catch (e) {
          post({ type: 'error', error: e instanceof Error ? e.message : String(e) });
          return;
        }
        paused = true;
      } else {
        s = newGame(world, { seed: m.seed, player: m.player, campaign });
        applyLoadout(s, m.loadout);
        applyDifficulty(s, m.difficulty);
      }
      refreshStats(s);
      // events from before the save do not pop up again
      eventCursor = m.save ? s.eventSeq : 0;
      post({ type: 'ready' });
      publish();
      schedule();
      break;
    }
    case 'command': {
      if (!s) return;
      const error = s.player >= 0 ? applyCommand(s, s.player, m.command) : '观战模式不能下命令';
      refreshStats(s);
      updateTutorial(s);
      post({ type: 'commandResult', id: m.id, error });
      publish();
      break;
    }
    case 'setSpeed':
      speed = Math.max(0, Math.min(SPEEDS.length - 1, m.speed));
      if (s) publish();
      schedule();
      break;
    case 'setPaused':
      paused = m.paused;
      if (s) publish();
      schedule();
      break;
    case 'save':
      if (s) post({ type: 'saveData', reqId: m.reqId, data: saveGame(s, { id: m.id, name: m.name }) });
      break;
    case 'skipTutorial':
      if (s) {
        skipTutorial(s);
        publish();
      }
      break;
    case 'watch':
      watched = m.province;
      if (s) publish();
      break;
    case 'debug':
      if (!s || !import.meta.env.DEV) return;
      debugOp(s, m.op, m.faction, m.other);
      refreshStats(s);
      publish();
      break;
  }
};
