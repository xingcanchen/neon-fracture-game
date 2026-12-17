// Diplomacy: relations between factions, pacts (defensive alliance,
// non-aggression, military access), territorial claims, and how an AI
// decides whether to accept an offer — with the reasons shown to the player.
import { emit } from './engine';
import { armyPower, atWar, cededProvinces, enemiesOf, joinWar, makePeace, nearestControlled } from './military';
import type { GameState, PactKind, Proposal } from './state';

export const PACT_ALLY = 1;
export const PACT_NAP = 2;
export const PACT_ACCESS = 4;
const BIT: Record<PactKind, number> = { alliance: PACT_ALLY, nap: PACT_NAP, access: PACT_ACCESS };
export const PACT_NAME: Record<PactKind, string> = { alliance: '互助条约', nap: '互不侵犯条约', access: '军事通行权' };

/** a non-aggression pact runs this long */
export const NAP_DAYS = 720;
/** offers to the player lapse after this many days */
export const PROPOSAL_DAYS = 60;
/** peace offers and calls to arms need an answer sooner */
export const URGENT_DAYS = 30;
export const proposalDays = (p: Proposal) => (p.kind === 'peace' || p.kind === 'join' ? URGENT_DAYS : PROPOSAL_DAYS);
/** relation lost with an ally whose call to arms we turn down */
export const REFUSE_JOIN_RELATION = -30;
/** a defensive pact runs this long, then both sides decide whether to renew (GDD 12.2) */
export const ALLY_DAYS = 1825;
/** the scenario's opening alliances */
export const START_ALLY_DAYS = 1095;
/** a temporary alliance, bought with a subsidy */
export const TEMP_ALLY_DAYS = 365;
/** relation bought by a gift, and how often one target takes one */
export const GIFT_RELATION = 15;
export const GIFT_COOLDOWN = 60;
/** public relations: cost, infamy removed, cooldown */
export const PR_COST = 300;
export const PR_INFAMY = 5;
export const PR_COOLDOWN = 90;

/** how readily each AI trusts others, added to every pact evaluation */
const TRUST: Record<string, number> = {
  directorate: -10, cascadia: 10, charter: 5, lonestar: -5, compact: 5, canada: 10, quebec: 5, gulf: -10, coral: -10,
};

const nF = (s: GameState) => s.factions.length;
const fname = (s: GameState, i: number) => s.world.factions[i]?.name ?? '?';

export const relation = (s: GameState, a: number, b: number) => (a === b ? 100 : s.rel[a * nF(s) + b]);

export function addRelation(s: GameState, a: number, b: number, d: number) {
  if (a === b || a < 0 || b < 0) return;
  const n = nF(s);
  const v = Math.max(-100, Math.min(100, s.rel[a * n + b] + d));
  s.rel[a * n + b] = v;
  s.rel[b * n + a] = v;
}

export const allyCount = (s: GameState, a: number) => s.factions.filter((f) => f.alive && hasPact(s, a, f.index, 'alliance')).length;
/** AIs stop looking for allies at this many */
export const MAX_ALLIES = 2;

export const hasPact = (s: GameState, a: number, b: number, kind: PactKind) => a !== b && (s.pact[a * nF(s) + b] & BIT[kind]) !== 0;

export function setPact(s: GameState, a: number, b: number, kind: PactKind, on: boolean, days = ALLY_DAYS) {
  const n = nF(s);
  for (const i of [a * n + b, b * n + a]) s.pact[i] = on ? s.pact[i] | BIT[kind] : s.pact[i] & ~BIT[kind];
  if (kind === 'nap') {
    const until = on ? s.day + NAP_DAYS : 0;
    s.napUntil[a * n + b] = until;
    s.napUntil[b * n + a] = until;
  }
  if (kind === 'alliance') {
    const until = on ? s.day + days : 0;
    s.allyUntil[a * n + b] = until;
    s.allyUntil[b * n + a] = until;
  }
}

/** days left on a defensive pact, 0 = none */
export const allyDays = (s: GameState, a: number, b: number) =>
  hasPact(s, a, b, 'alliance') ? Math.max(0, s.allyUntil[a * nF(s) + b] - s.day) : 0;

/** 1 = shared border, 2 = one faction in between, 3 = farther */
export function factionDistance(s: GameState, a: number, b: number): number {
  const na = neighbours(s, a);
  if (na.has(b)) return 1;
  const nb = neighbours(s, b);
  for (const x of na) if (nb.has(x)) return 2;
  return 3;
}
/** how much a far-away faction cares about our conquests */
export const INFAMY_BY_DISTANCE = [0, 1, 0.6, 0.3];

export const napDays = (s: GameState, a: number, b: number) => (hasPact(s, a, b, 'nap') ? Math.max(0, s.napUntil[a * nF(s) + b] - s.day) : 0);

/** Provinces that `a` held at the start and `b` owns now. */
export function claims(s: GameState, a: number, b: number): number {
  let n = 0;
  for (const p of s.world.map.provinces) if (s.owner0[p.id] === a && s.world.owner[p.id] === b) n++;
  return n;
}

export function militaryPower(s: GameState): number[] {
  const power = s.factions.map(() => 0);
  for (const a of s.armies) power[a.owner] += armyPower(a);
  return power;
}

/** Factions sharing a land border with `a` (by owner). */
export function neighbours(s: GameState, a: number): Set<number> {
  const w = s.world;
  const out = new Set<number>();
  for (const p of w.map.provinces) {
    if (w.owner[p.id] !== a) continue;
    for (const [q] of p.neighbors) if (w.owner[q] >= 0 && w.owner[q] !== a) out.add(w.owner[q]);
  }
  return out;
}

/** Relations and pacts at the start: scenario alliances, starting wars, a little border friction. */
export function initDiplomacy(s: GameState) {
  const w = s.world;
  for (const f of s.factions) for (const nb of neighbours(s, f.index)) if (nb > f.index) addRelation(s, f.index, nb, -10);
  for (const g of w.alliances) {
    for (const a of g) for (const b of g) if (a < b) {
      setPact(s, a, b, 'alliance', true, START_ALLY_DAYS);
      setPact(s, a, b, 'access', true);
      addRelation(s, a, b, 70);
    }
  }
  for (const [a, b] of w.wars) addRelation(s, a, b, -60);
}

/** Why `from` cannot offer `kind` to `to` right now, or null. */
export function pactBlocker(s: GameState, from: number, to: number, kind: PactKind): string | null {
  if (s.campaign) return '战役里不能结盟';
  if (from === to) return '不能和自己签约';
  if (!s.factions[to]?.alive) return '对方已经不存在';
  if (atWar(s, from, to)) return '双方正在交战';
  if (hasPact(s, from, to, kind)) return `已经有${PACT_NAME[kind]}`;
  if (s.proposals.some((p) => p.from === from && p.to === to && p.kind === kind)) return '提议正在等待答复';
  return null;
}

export interface Verdict {
  score: number;
  reasons: { text: string; value: number }[];
}

/** Subsidy that comes with a temporary alliance: two months of the other side's income. */
export const subsidyCost = (s: GameState, to: number) => Math.max(400, Math.round((s.factions[to].stats.income * 60) / 10) * 10);

/**
 * How `to` weighs an offer of `kind` from `from`. Accepts when score > 0.
 * `temp`: a one-year alliance with a subsidy (GDD 12.2).
 */
export function evaluatePact(s: GameState, from: number, to: number, kind: PactKind, temp = false): Verdict {
  const reasons: Verdict['reasons'] = [];
  const add = (text: string, value: number) => value !== 0 && reasons.push({ text, value: Math.round(value) });
  const power = militaryPower(s);
  const ratio = power[from] / Math.max(10, power[to]);
  if (temp) add('一年期的出兵承诺', -15);
  else add(kind === 'alliance' ? '要为你出兵打仗' : kind === 'access' ? '让外国军队过境' : '基础', kind === 'alliance' ? -30 : kind === 'access' ? -15 : -5);
  if (temp) add(`资助 ${subsidyCost(s, to)} 信用点`, 25);
  add('双方关系', relation(s, from, to) * 0.5);
  add('外交风格', TRUST[s.factions[to].id] ?? 0);
  if (claims(s, from, to) + claims(s, to, from) > 0) add('领土争议', -15);

  const theirEnemies = enemiesOf(s, to);
  const shared = enemiesOf(s, from).filter((e) => theirEnemies.includes(e));
  if (shared.length) add(`共同的敌人：${fname(s, shared[0])}`, kind === 'nap' ? 10 : 30);
  // a stronger neighbour of `to` that `from` could help hold off
  const threat = [...neighbours(s, to)].find((t) => t !== from && power[t] > power[to] * 1.2 && relation(s, to, t) < 10);
  if (threat !== undefined && kind !== 'access') add(`共同的威胁：${fname(s, threat)}`, kind === 'alliance' ? 20 : 8);
  // an expanding conqueror on both borders pulls neighbours together
  const conqueror = [...neighbours(s, to)].find((t) => t !== from && s.factions[t].infamy >= INFAMY_THREAT && neighbours(s, from).has(t));
  if (conqueror !== undefined && kind === 'alliance') add(`一起抵御${fname(s, conqueror)}的扩张`, 25);
  if (s.factions[from].infamy >= INFAMY_THREAT) {
    // conquests worry the neighbours; far-off courts care less, and a one-year deal is just business
    const dist = INFAMY_BY_DISTANCE[factionDistance(s, from, to)];
    add(dist < 1 ? '你的侵略扩张（离得远）' : '你的侵略扩张', -Math.min(40, s.factions[from].infamy * 1.5) * dist * (temp ? 0.5 : 1));
  }

  if (kind === 'nap') {
    if (ratio > 1.2) add('他们害怕你', Math.min(30, (ratio - 1) * 30));
    else if (ratio < 0.6) add('你太弱，不值得', -15);
  }
  if (kind === 'alliance') {
    // every pact already signed makes another one less attractive
    const pacts = allyCount(s, to) + allyCount(s, from);
    if (pacts > 1) add('盟约已经够多了', -10 * (pacts - 1));
    if (to !== s.player && allyCount(s, to) >= MAX_ALLIES) add('盟约已满', -40);
    // the promise of spoils: a common enemy on their border they would like a piece of
    if (temp) {
      const nbTo = neighbours(s, to);
      const prey = enemiesOf(s, from).find((e) => nbTo.has(e) && relation(s, to, e) < 0);
      if (prey !== undefined) add(`一起瓜分${fname(s, prey)}`, 15);
    }
    add('你的军力', Math.min(20, ratio * 12));
    const dragged = enemiesOf(s, from).filter((e) => !theirEnemies.includes(e));
    if (dragged.length) add(`会被卷入你和${fname(s, dragged[0])}的战争`, -15);
  }
  if (kind === 'access' && !hasPact(s, from, to, 'alliance')) add('你们不是盟友', -15);
  const score = reasons.reduce((n, r) => n + r.value, 0);
  return { score, reasons };
}

function sign(s: GameState, a: number, b: number, kind: PactKind, temp = false) {
  setPact(s, a, b, kind, true, temp ? TEMP_ALLY_DAYS : ALLY_DAYS);
  if (temp) {
    const pay = subsidyCost(s, b);
    s.factions[a].credits -= pay;
    s.factions[b].credits += pay;
  }
  addRelation(s, a, b, kind === 'alliance' ? 20 : 10);
  const text = `${fname(s, a)}与${fname(s, b)}签订${temp ? '一年期临时同盟' : PACT_NAME[kind]}`;
  emit(s, { faction: a, kind: 'diplomacy', text });
  emit(s, { faction: b, kind: 'diplomacy', text });
}

/**
 * `from` offers a pact to `to`. An AI decides at once; the player gets a
 * proposal to answer. Returns an error / refusal text or null when signed or sent.
 */
export function proposePact(s: GameState, from: number, to: number, kind: PactKind, temp = false): string | null {
  const why = pactBlocker(s, from, to, kind);
  if (why) return why;
  if (temp && kind !== 'alliance') return '只有互助条约可以签临时的';
  if (temp && s.factions[from].credits < subsidyCost(s, to)) return `资助需要 ${subsidyCost(s, to)} 信用点`;
  if (to === s.player) {
    // a pact the AI keeps as insurance among its own allies is noise to the player
    if (kind === 'nap' && hasPact(s, from, to, 'alliance')) return '已经结盟，不需要互不侵犯条约';
    s.proposals.push({ id: s.nextProposalId++, from, to, kind, day: s.day });
    emit(s, { faction: to, kind: 'diplomacy', text: `${fname(s, from)}提议签订${PACT_NAME[kind]}` });
    return null;
  }
  const v = evaluatePact(s, from, to, kind, temp);
  if (v.score <= 0) {
    // name the biggest objection beyond the base cost of the pact itself
    const worst = v.reasons.slice(1).filter((r) => r.value < 0).sort((x, y) => x.value - y.value)[0];
    return `对方拒绝（合计 ${v.score}）：${worst?.text ?? '没有足够的理由签约'}`;
  }
  sign(s, from, to, kind, temp);
  return null;
}

/** Price of a gift to `to`: about two weeks of its income. */
export const giftCost = (s: GameState, to: number) => Math.max(100, Math.round((s.factions[to].stats.income * 15) / 10) * 10);
export const giftReadyIn = (s: GameState, from: number, to: number) => Math.max(0, s.giftReady[from * nF(s) + to] - s.day);

export function giftBlocker(s: GameState, from: number, to: number): string | null {
  if (s.campaign) return '战役里没有外交';
  if (from === to || !s.factions[to]?.alive) return '对象不存在';
  if (atWar(s, from, to)) return '交战中不能送礼';
  const wait = giftReadyIn(s, from, to);
  if (wait > 0) return `${wait} 天后才能再送`;
  if (s.factions[from].credits < giftCost(s, to)) return `需要 ${giftCost(s, to)} 信用点`;
  return null;
}

/** Money for goodwill (GDD 12.2). */
export function sendGift(s: GameState, from: number, to: number): string | null {
  const why = giftBlocker(s, from, to);
  if (why) return why;
  const cost = giftCost(s, to);
  s.factions[from].credits -= cost;
  s.factions[to].credits += cost;
  addRelation(s, from, to, GIFT_RELATION);
  s.giftReady[from * nF(s) + to] = s.day + GIFT_COOLDOWN;
  emit(s, { faction: from, kind: 'diplomacy', text: `向${fname(s, to)}赠送 ${cost} 信用点，关系 +${GIFT_RELATION}` });
  return null;
}

export function prBlocker(s: GameState, fi: number): string | null {
  const f = s.factions[fi];
  if (s.campaign) return '战役里没有外交';
  if (f.infamy < 1) return '没有需要洗白的侵略度';
  if (f.prReady > s.day) return `${f.prReady - s.day} 天后才能再做`;
  if (f.credits < PR_COST) return `需要 ${PR_COST} 信用点`;
  return null;
}

/** International PR: money for infamy. */
export function publicRelations(s: GameState, fi: number): string | null {
  const why = prBlocker(s, fi);
  if (why) return why;
  const f = s.factions[fi];
  f.credits -= PR_COST;
  f.infamy = Math.max(0, f.infamy - PR_INFAMY);
  f.prReady = s.day + PR_COOLDOWN;
  emit(s, { faction: fi, kind: 'diplomacy', text: `国际公关：侵略度 −${PR_INFAMY}` });
  return null;
}

/** An ally under attack asks the player to honour the defensive pact. */
export function requestJoin(s: GameState, ally: number, player: number, attacker: number) {
  s.proposals.push({ id: s.nextProposalId++, from: ally, to: player, kind: 'join', day: s.day, target: attacker });
  emit(s, { faction: player, kind: 'diplomacy', text: `${fname(s, attacker)}进攻我们的盟友${fname(s, ally)}，对方请求我们参战` });
}

/** An AI at war with the player offers peace (GDD 12.1). */
export function offerPeace(s: GameState, from: number, to: number, terms: 'white' | 'cede') {
  if (s.proposals.some((p) => p.kind === 'peace' && p.from === from && p.to === to)) return;
  s.proposals.push({ id: s.nextProposalId++, from, to, kind: 'peace', day: s.day, terms });
  emit(s, { faction: to, kind: 'diplomacy', text: `${fname(s, from)}提出停战：${terms === 'white' ? '白色和平' : '按实际控制线停战'}` });
}

/** Turning down (or ignoring) a call to arms ends the alliance. */
function refuseJoin(s: GameState, p: Proposal, timedOut: boolean) {
  if (!hasPact(s, p.from, p.to, 'alliance')) return;
  setPact(s, p.from, p.to, 'alliance', false);
  setPact(s, p.from, p.to, 'access', false);
  addRelation(s, p.from, p.to, REFUSE_JOIN_RELATION);
  emit(s, { faction: p.to, kind: 'diplomacy', text: `我们没有响应${fname(s, p.from)}的参战请求，互助条约解除`, alert: timedOut });
}

/** The player answers an AI proposal. */
export function answerProposal(s: GameState, id: number, accept: boolean): string | null {
  const p = s.proposals.find((x) => x.id === id);
  if (!p) return '提议已经失效';
  s.proposals = s.proposals.filter((x) => x !== p);
  if (p.kind === 'peace') {
    if (!accept) {
      emit(s, { faction: p.to, kind: 'diplomacy', text: `我们拒绝了${fname(s, p.from)}的停战提议` });
      return null;
    }
    if (!atWar(s, p.from, p.to)) return '这场战争已经结束';
    makePeace(s, p.from, p.to, p.terms ?? 'white');
    return null;
  }
  if (p.kind === 'join') {
    const attacker = p.target ?? -1;
    if (!accept) {
      refuseJoin(s, p, false);
      return null;
    }
    if (attacker < 0 || !atWar(s, p.from, attacker)) return '盟友的战争已经结束';
    if (!atWar(s, p.to, attacker)) joinWar(s, p.to, attacker);
    return null;
  }
  if (!accept) {
    addRelation(s, p.from, p.to, -5);
    return null;
  }
  const why = pactBlocker(s, p.from, p.to, p.kind);
  if (why) return why;
  sign(s, p.from, p.to, p.kind);
  return null;
}

/** Provinces a peace offer would hand over: [to the player, from the player]. */
export function peacePreview(s: GameState, p: Proposal): { gain: number[]; lose: number[] } {
  if (p.kind !== 'peace' || p.terms !== 'cede') return { gain: [], lose: [] };
  return { gain: cededProvinces(s, p.to, p.from), lose: cededProvinces(s, p.from, p.to) };
}

/** Why `a` cannot cancel its `kind` pact with `b`, or null. */
export function cancelBlocker(s: GameState, a: number, b: number, kind: PactKind): string | null {
  if (!hasPact(s, a, b, kind)) return `没有${PACT_NAME[kind]}`;
  return null;
}

/** Cancel a pact: costs relations, breaking a non-aggression pact early also costs stability. */
export function cancelPact(s: GameState, a: number, b: number, kind: PactKind): string | null {
  const why = cancelBlocker(s, a, b, kind);
  if (why) return why;
  setPact(s, a, b, kind, false);
  if (kind === 'alliance') setPact(s, a, b, 'access', false);
  if (!hasPact(s, a, b, 'access')) {
    // troops standing in the other side's land go home
    for (const army of s.armies) {
      const other = army.owner === a ? b : army.owner === b ? a : -1;
      if (other < 0 || s.world.controller[army.province] !== other) continue;
      army.province = nearestControlled(s, army.owner, army.province);
      army.path = [];
      army.progress = 0;
    }
  }
  addRelation(s, a, b, kind === 'nap' ? -40 : kind === 'alliance' ? -25 : -10);
  if (kind === 'nap') s.factions[a].stability = Math.max(0, s.factions[a].stability - 5);
  const text = `${fname(s, a)}撕毁了与${fname(s, b)}的${PACT_NAME[kind]}`;
  emit(s, { faction: a, kind: 'diplomacy', text });
  emit(s, { faction: b, kind: 'diplomacy', text });
  return null;
}

/** Relation effects of a war declaration; pacts between the two end. */
export function onWarDeclared(s: GameState, a: number, b: number) {
  for (const k of ['alliance', 'nap', 'access'] as PactKind[]) setPact(s, a, b, k, false);
  addRelation(s, a, b, -50);
  const justified = claims(s, a, b) > 0;
  for (const f of s.factions) {
    if (!f.alive || f.index === a || f.index === b) continue;
    if (hasPact(s, f.index, b, 'alliance')) addRelation(s, a, f.index, -30);
    // an unprovoked attack alarms the victim's neighbours most
    else if (!justified) addRelation(s, a, f.index, neighbours(s, b).has(f.index) ? -10 : -3);
  }
}

/** infamy per province taken by force (twice for a capital); land that was ours at the start is free */
export const INFAMY_PER_PROVINCE = 2;
/** infamy at which neighbours start to see a faction as a threat */
export const INFAMY_THREAT = 10;
/** an AI with this much infamy starts no new war */
export const INFAMY_WAR_BLOCK = 12;

/** A province changed hands in a peace deal. */
export function onCession(s: GameState, winner: number, pid: number) {
  if (s.owner0[pid] === winner) return;
  const capital = s.world.capital.indexOf(pid) >= 0;
  s.factions[winner].infamy += INFAMY_PER_PROVINCE * (capital ? 2 : 1);
}

/** A defensive pact ran out: two AIs renew it if both still want it; the player is told. */
function lapseAlliance(s: GameState, a: number, b: number) {
  const ai = a !== s.player && b !== s.player;
  setPact(s, a, b, 'alliance', false);
  if (ai && evaluatePact(s, a, b, 'alliance').score > 0 && evaluatePact(s, b, a, 'alliance').score > 0) {
    setPact(s, a, b, 'alliance', true);
    return;
  }
  setPact(s, a, b, 'access', false);
  const text = `${fname(s, a)}与${fname(s, b)}的互助条约到期解除`;
  emit(s, { faction: a, kind: 'diplomacy', text, alert: a === s.player });
  emit(s, { faction: b, kind: 'diplomacy', text, alert: b === s.player });
}

/** Monthly: relations drift toward what the pacts and wars say, shared enemies draw together, pacts lapse. */
export function stepDiplomacy(s: GameState) {
  const n = nF(s);
  for (let a = 0; a < n; a++) {
    if (!s.factions[a].alive) continue;
    for (let b = a + 1; b < n; b++) {
      if (!s.factions[b].alive) continue;
      let base = 0;
      if (hasPact(s, a, b, 'alliance')) base += 40;
      // a conqueror next door is not trusted
      const nbA = neighbours(s, a);
      if (nbA.has(b)) base -= Math.min(40, (s.factions[a].infamy + s.factions[b].infamy) * 1.5);
      if (hasPact(s, a, b, 'nap')) base += 15;
      if (atWar(s, a, b)) base -= 60;
      let d = (base - relation(s, a, b)) * 0.08;
      const ea = enemiesOf(s, a);
      if (enemiesOf(s, b).some((e) => ea.includes(e))) d += 3;
      addRelation(s, a, b, d);
      if (hasPact(s, a, b, 'alliance')) {
        // saves from before alliances had a term
        if (s.allyUntil[a * n + b] === 0) s.allyUntil[a * n + b] = s.allyUntil[b * n + a] = s.day + ALLY_DAYS;
        else if (s.allyUntil[a * n + b] <= s.day) lapseAlliance(s, a, b);
      }
      if (hasPact(s, a, b, 'nap') && s.napUntil[a * n + b] <= s.day) {
        setPact(s, a, b, 'nap', false);
        const text = `${fname(s, a)}与${fname(s, b)}的互不侵犯条约到期`;
        emit(s, { faction: a, kind: 'diplomacy', text });
        emit(s, { faction: b, kind: 'diplomacy', text });
      }
    }
  }
  // a call to arms left unanswered counts as a refusal
  for (const p of s.proposals) if (p.kind === 'join' && s.day - p.day >= proposalDays(p)) refuseJoin(s, p, true);
  s.proposals = s.proposals.filter((p) => s.day - p.day < proposalDays(p) && s.factions[p.from].alive && (p.kind !== 'peace' || atWar(s, p.from, p.to)));
  for (const f of s.factions) f.infamy = Math.max(0, f.infamy * 0.98 - 0.15);
}
