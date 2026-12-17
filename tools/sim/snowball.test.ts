// Multi-seed balance summary: how far the biggest faction grows and how many survive.
// Run with: SNOWBALL=1 npx vitest run --config tools/sim/vitest.config.ts tools/sim/snowball.test.ts
import { it } from 'vitest';
import { newWorld } from '../../test/load';
import { newGame } from '../../src/sim/game';
import { stepDay } from '../../src/sim/engine';
import { runAI } from '../../src/sim/ai';

const years = Number(process.env.YEARS ?? 6);
const seeds = (process.env.SEEDS ?? '1,2,3,4,5').split(',').map(Number);

it.skipIf(!process.env.SNOWBALL)('snowball across seeds', () => {
  const rows = [];
  for (const seed of seeds) {
    const s = newGame(newWorld(), { seed });
    const start = s.factions.map((f) => s.world.owner.filter((o) => o === f.index).length);
    let wars = 0, peaces = 0, quiet = 0, quietMax = 0;
    for (let d = 0; d < 365 * years; d++) {
      const before = s.war.reduce((a, b) => a + b, 0);
      stepDay(s, runAI);
      const after = s.war.reduce((a, b) => a + b, 0);
      if (after > before) wars += (after - before) / 2;
      if (after < before) peaces += (before - after) / 2;
      // longest stretch with no war anywhere (the alliance web can freeze the map)
      quiet = after ? 0 : quiet + 1;
      quietMax = Math.max(quietMax, quiet);
    }
    const prov = s.factions.map((f) => s.world.owner.filter((o) => o === f.index).length);
    const order = s.factions.map((f) => f.index).sort((a, b) => prov[b] - prov[a]);
    rows.push({
      seed,
      alive: s.factions.filter((f) => f.alive).length,
      top1: `${s.factions[order[0]].id} ${start[order[0]]}→${prov[order[0]]}`,
      top2: `${s.factions[order[1]].id} ${start[order[1]]}→${prov[order[1]]}`,
      top3: `${s.factions[order[2]].id} ${start[order[2]]}→${prov[order[2]]}`,
      wars,
      peaces,
      allies: s.pact.filter((p) => p & 1).length / 2,
      quietMonths: Math.round(quietMax / 30),
      share: +(prov[order[0]] / prov.reduce((a, b) => a + b, 0)).toFixed(2),
    });
  }
  console.table(rows);
}, 1_800_000);
