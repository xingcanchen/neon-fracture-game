import { describe, expect, it } from 'vitest';
import { newWorld } from './load';
import { newGame } from '../src/sim/game';
import { applyCommand, stepDay } from '../src/sim/engine';
import { atWar, declareWar, makePeace, setWar } from '../src/sim/military';
import { hasPact, offerPeace, peacePreview, proposePact, relation, setPact } from '../src/sim/diplomacy';
import { runPeaceAI } from '../src/sim/aiMilitary';

const F = { directorate: 0, syndicate: 1, cascadia: 2, charter: 3, lonestar: 4, compact: 5, mexico: 6, canada: 7, quebec: 8, plains: 9, gulf: 10, coral: 11 };

/** Cascadia (player) allied with Plains; Mexico is free to attack Plains. */
function allied() {
  const s = newGame(newWorld(), { player: F.cascadia });
  for (const f of s.factions) for (const g of s.factions) if (f.index < g.index && atWar(s, f.index, g.index)) makePeace(s, f.index, g.index, 'white');
  setPact(s, F.cascadia, F.plains, 'alliance', true);
  s.truce.fill(0);
  return s;
}

describe('diplomatic popups', () => {
  it('an attack on the player’s ally asks the player instead of dragging it in', () => {
    const s = allied();
    expect(declareWar(s, F.mexico, F.plains)).toBeNull();
    expect(atWar(s, F.mexico, F.cascadia)).toBe(false);
    const p = s.proposals.find((x) => x.kind === 'join' && x.to === F.cascadia)!;
    expect(p).toMatchObject({ from: F.plains, target: F.mexico });
    // the defender sees the declaration as an alert
    expect(s.events.some((e) => e.faction === F.plains && e.kind === 'war' && e.alert)).toBe(true);
    expect(applyCommand(s, F.cascadia, { type: 'answerProposal', id: p.id, accept: true })).toBeNull();
    expect(atWar(s, F.mexico, F.cascadia)).toBe(true);
    expect(hasPact(s, F.cascadia, F.plains, 'alliance')).toBe(true);
  });

  it('refusing the call to arms, or ignoring it, ends the alliance', () => {
    for (const ignore of [false, true]) {
      const s = allied();
      declareWar(s, F.mexico, F.plains);
      const p = s.proposals.find((x) => x.kind === 'join')!;
      const before = relation(s, F.cascadia, F.plains);
      if (ignore) for (let d = 0; d < 70; d++) stepDay(s);
      else applyCommand(s, F.cascadia, { type: 'answerProposal', id: p.id, accept: false });
      expect(hasPact(s, F.cascadia, F.plains, 'alliance')).toBe(false);
      expect(atWar(s, F.mexico, F.cascadia)).toBe(false);
      expect(relation(s, F.cascadia, F.plains)).toBeLessThan(before);
      expect(s.proposals.some((x) => x.id === p.id)).toBe(false);
      // only an ignored request pops up afterwards; a refusal the player clicked does not
      const ended = s.events.find((e) => e.faction === F.cascadia && /互助条约解除/.test(e.text))!;
      expect(!!ended.alert).toBe(ignore);
    }
  });

  it('the AI does not offer its ally (the player) a non-aggression pact', () => {
    const s = allied();
    expect(proposePact(s, F.plains, F.cascadia, 'nap')).toMatch(/已经结盟/);
    expect(proposePact(s, F.plains, F.cascadia, 'access')).toBeNull();
    expect(s.proposals.map((p) => p.kind)).toEqual(['access']);
  });

  it('a losing AI offers the player the control line; accepting hands the land over', () => {
    const s = allied();
    setWar(s, F.cascadia, F.charter, true);
    const n = s.factions.length;
    s.warStart[F.cascadia * n + F.charter] = s.warStart[F.charter * n + F.cascadia] = s.day - 400;
    const taken = s.world.map.provinces.filter((p) => s.world.owner[p.id] === F.charter).slice(0, 4).map((p) => p.id);
    for (const pid of taken) s.world.controller[pid] = F.cascadia;
    for (let i = 0; i < 40 && !s.proposals.some((p) => p.kind === 'peace'); i++) runPeaceAI(s);
    const p = s.proposals.find((x) => x.kind === 'peace')!;
    expect(p).toMatchObject({ from: F.charter, to: F.cascadia, terms: 'cede' });
    expect(peacePreview(s, p).gain.length).toBeGreaterThan(0);
    expect(applyCommand(s, F.cascadia, { type: 'answerProposal', id: p.id, accept: true })).toBeNull();
    expect(atWar(s, F.cascadia, F.charter)).toBe(false);
    expect(taken.filter((pid) => s.world.owner[pid] === F.cascadia).length).toBeGreaterThan(0);
    // the treaty text names what changed hands
    expect(s.events.some((e) => e.kind === 'peace' && /获得 \d+ 个省份/.test(e.text))).toBe(true);
  });

  it('a declined peace offer keeps the war going; an offer lapses when the war ends', () => {
    const s = allied();
    setWar(s, F.cascadia, F.charter, true);
    offerPeace(s, F.charter, F.cascadia, 'white');
    offerPeace(s, F.charter, F.cascadia, 'white');
    expect(s.proposals.filter((p) => p.kind === 'peace').length).toBe(1);
    const p = s.proposals.find((x) => x.kind === 'peace')!;
    applyCommand(s, F.cascadia, { type: 'answerProposal', id: p.id, accept: false });
    expect(atWar(s, F.cascadia, F.charter)).toBe(true);
    offerPeace(s, F.charter, F.cascadia, 'white');
    makePeace(s, F.cascadia, F.charter, 'white');
    for (let d = 0; d < 35; d++) stepDay(s);
    expect(s.proposals.some((x) => x.kind === 'peace')).toBe(false);
  });
});
