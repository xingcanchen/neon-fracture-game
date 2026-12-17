import { describe, expect, it } from 'vitest';
import { newWorld } from './load';
import { newGame } from '../src/sim/game';
import { applyCommand, refreshStats, stepDay } from '../src/sim/engine';
import { runAI } from '../src/sim/ai';
import { applyDifficulty } from '../src/sim/difficulty';
import { restoreGame, saveBlocker, saveGame, type SaveData } from '../src/sim/save';
import type { GameState } from '../src/sim/state';
import { readFileSync } from 'node:fs';
import { applyCampaign, type CampaignDef } from '../src/sim/campaign';

const run = (s: GameState, days: number) => {
  for (let d = 0; d < days; d++) stepDay(s, runAI);
};

/** What should be identical between two runs. */
function fingerprint(s: GameState) {
  return {
    day: s.day,
    rng: s.rng,
    owner: Array.from(s.world.owner),
    controller: Array.from(s.world.controller),
    dev: Array.from(s.world.dev),
    credits: s.factions.map((f) => Math.round(f.credits * 1000)),
    armies: s.armies.map((a) => [a.id, a.owner, a.province, a.units.length, a.path.join(',')]),
    wars: Array.from(s.war),
    merit: s.merit,
    fronts: JSON.stringify(s.fronts),
  };
}

describe('save games', () => {
  it('a loaded game carries on exactly like the original', () => {
    const s = newGame(newWorld(), { player: 0 });
    applyDifficulty(s, 'hard');
    refreshStats(s);
    run(s, 120);
    // a front and a running production queue are part of the state
    const syn = s.world.factionIndex.get('syndicate')!;
    const mine = s.armies.filter((a) => a.owner === 0).map((a) => a.id);
    applyCommand(s, 0, { type: 'createFront', armies: mine.slice(0, 2), enemy: syn });

    const data: SaveData = structuredClone(saveGame(s, { id: 'test', name: '测试' }));
    expect(data.meta).toMatchObject({ day: 120, faction: 'directorate', difficulty: 'hard', auto: false });

    const loaded = restoreGame(data, newWorld());
    refreshStats(loaded);
    expect(loaded.difficulty).toBe('hard');
    expect(loaded.factions[0].unlocked).toBeInstanceOf(Set);
    run(s, 200);
    run(loaded, 200);
    expect(fingerprint(loaded)).toEqual(fingerprint(s));
  });

  it('a campaign level saves and carries on the same way', () => {
    const detroit = JSON.parse(readFileSync(new URL('../data/campaign/detroit.json', import.meta.url), 'utf-8')) as CampaignDef;
    const s = newGame(newWorld(), { player: 0, campaign: detroit });
    run(s, 40);
    const data = structuredClone(saveGame(s, { id: 'c', name: '战役' }));
    expect(data.meta.campaign).toBe(detroit.id);
    // the main thread rebuilds its world with applyCampaign; the save overrides the rest
    const w = newWorld();
    applyCampaign(w, detroit);
    const loaded = restoreGame(data, w);
    expect(loaded.campaign?.def.id).toBe(detroit.id);
    run(s, 60);
    run(loaded, 60);
    expect(fingerprint(loaded)).toEqual(fingerprint(s));
    expect(loaded.campaign?.outcome).toBe(s.campaign?.outcome);
  });

  it('fills fields a save does not have with new-game defaults, and refuses foreign saves', () => {
    const s = newGame(newWorld(), { player: 3 });
    run(s, 10);
    const data = structuredClone(saveGame(s, { id: 'old', name: '旧存档' }));
    // pretend the save predates fronts
    delete (data.state as Partial<GameState>).fronts;
    delete (data.state as Partial<GameState>).nextFrontId;
    const loaded = restoreGame(data, newWorld());
    expect(loaded.fronts).toEqual([]);
    expect(loaded.nextFrontId).toBe(1);
    expect(() => run(loaded, 5)).not.toThrow();

    expect(saveBlocker({ ...data, version: 99 }, newWorld())).toContain('更新');
    expect(saveBlocker({ ...data, world: { ...data.world, owner: new Int16Array(3) } }, newWorld())).toContain('地图');
  });
});
