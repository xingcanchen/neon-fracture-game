// Deterministic RNG. The state is a single uint32 stored in GameState so a
// match replays identically from the same seed and commands.

export function mulberry32Seed(seed: number): number {
  return seed >>> 0;
}

/** Advance the state held in `holder.rng` and return a float in [0, 1). */
export function rand(holder: { rng: number }): number {
  let t = (holder.rng = (holder.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
