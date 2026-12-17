// Difficulty (GDD 15.4): bonuses or penalties for AI factions only, plus how
// eagerly the AI starts wars on the player. Observers always play on normal.
import type { GameState } from './state';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface DifficultyDef {
  id: Difficulty;
  name: string;
  desc: string;
  /** added to every AI faction's modifiers */
  aiMods: Record<string, number>;
  /** multiplier on the power edge an AI needs before it declares war on the player */
  warOnPlayer: number;
  /** no AI war on the player before this day */
  playerGrace: number;
  /** extra starting credits for the player */
  playerCredits: number;
}

export const DIFFICULTIES: DifficultyDef[] = [
  {
    id: 'easy', name: '简单', desc: 'AI 收入和工业值 −25%、战斗力 −10%，开局一年内不会对你宣战，你多拿 600 信用点',
    aiMods: { credits: -0.25, prod: -0.25, combat: -0.1 }, warOnPlayer: 1.4, playerGrace: 360, playerCredits: 600,
  },
  {
    id: 'normal', name: '普通', desc: 'AI 和你规则相同',
    aiMods: {}, warOnPlayer: 1, playerGrace: 120, playerCredits: 0,
  },
  {
    id: 'hard', name: '困难', desc: 'AI 收入和工业值 +15%、战斗力 +5%，更愿意对你开战',
    aiMods: { credits: 0.15, prod: 0.15, combat: 0.05 }, warOnPlayer: 0.9, playerGrace: 120, playerCredits: 0,
  },
];

export const DIFFICULTY = Object.fromEntries(DIFFICULTIES.map((d) => [d.id, d])) as Record<Difficulty, DifficultyDef>;

export const difficultyOf = (s: GameState): DifficultyDef => DIFFICULTY[s.difficulty] ?? DIFFICULTY.normal;

/** Start of a match, after the economy is seeded. Call refreshStats afterwards. */
export function applyDifficulty(s: GameState, d: Difficulty | undefined) {
  if (s.player < 0 || !d || !DIFFICULTY[d]) return;
  s.difficulty = d;
  const def = DIFFICULTY[d];
  for (const f of s.factions) {
    if (f.index === s.player) {
      f.credits += def.playerCredits;
      continue;
    }
    for (const [k, v] of Object.entries(def.aiMods)) f.mods[k] = (f.mods[k] ?? 0) + v;
  }
}
