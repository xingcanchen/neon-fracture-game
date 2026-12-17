import { describe, expect, it } from 'vitest';
import { newWorld, factions } from './load';
import { newGame } from '../src/sim/game';
import { refreshStats, stepDay } from '../src/sim/engine';
import { runAI } from '../src/sim/ai';
import { enemiesOf } from '../src/sim/military';
import { DIFFICULTY, applyDifficulty, type Difficulty } from '../src/sim/difficulty';

function start(player: number, d: Difficulty) {
  const s = newGame(newWorld(), { player });
  applyDifficulty(s, d);
  refreshStats(s);
  return s;
}

describe('difficulty', () => {
  it('only moves the AI factions (and gives the player credits on easy)', () => {
    const normal = start(0, 'normal');
    const easy = start(0, 'easy');
    const hard = start(0, 'hard');
    expect(easy.factions[0].credits).toBe(normal.factions[0].credits + DIFFICULTY.easy.playerCredits);
    expect(easy.factions[0].stats.industry).toBeCloseTo(normal.factions[0].stats.industry);
    expect(hard.factions[0].mods.combat ?? 0).toBe(normal.factions[0].mods.combat ?? 0);
    for (const i of [1, 5, 9]) {
      expect(easy.factions[i].stats.industry).toBeLessThan(normal.factions[i].stats.industry);
      expect(hard.factions[i].stats.industry).toBeGreaterThan(normal.factions[i].stats.industry);
      expect(easy.factions[i].stats.income).toBeLessThan(normal.factions[i].stats.income);
    }
    // observers always get normal rules
    const obs = newGame(newWorld(), { player: -1 });
    applyDifficulty(obs, 'easy');
    expect(obs.difficulty).toBe('normal');
    expect(obs.factions[1].mods.prod ?? 0).toBe(0);
  });

  it('on easy no AI turns on the player in the first year', () => {
    // a small, tempting target
    const gulf = factions.findIndex((f) => f.id === 'gulf');
    const s = start(gulf, 'easy');
    const before = enemiesOf(s, gulf).length;
    for (let d = 0; d < DIFFICULTY.easy.playerGrace - 5; d++) stepDay(s, runAI);
    expect(enemiesOf(s, gulf).length).toBeLessThanOrEqual(before);
  });
});

describe('every faction is playable', () => {
  it('each one starts and runs half a year with the AI around it', () => {
    expect(factions.every((f) => f.playable)).toBe(true);
    for (let i = 0; i < factions.length; i++) {
      const s = start(i, 'normal');
      for (let d = 0; d < 180; d++) stepDay(s, runAI);
      expect(s.factions[i].alive, factions[i].id).toBe(true);
    }
  });
});
