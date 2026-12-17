// Headless AI-vs-AI economy run that prints a balance report.
// Run with: npm run balance   (YEARS=10 SEED=7 to change the run)
import { it } from 'vitest';
import { newWorld } from '../../test/load';
import { newGame } from '../../src/sim/game';
import { warScore, enemiesOf, armyPower } from '../../src/sim/military';
import { dateString, stepDay } from '../../src/sim/engine';
import { runAI } from '../../src/sim/ai';
import { BUILDINGS, CONTRACTS, NB } from '../../src/sim/defs';
import { hasPact } from '../../src/sim/diplomacy';
import { influence } from '../../src/sim/corps';

const years = Number(process.env.YEARS ?? 5);
const seed = Number(process.env.SEED ?? 2071);

function report(s: ReturnType<typeof newGame>, label: string) {
  const rows = s.factions.map((f) => {
    const st = f.stats;
    let nb = 0;
    const counts: Record<string, number> = {};
    for (const p of s.world.map.provinces) {
      if (s.world.owner[p.id] !== f.index) continue;
      for (const b of BUILDINGS) {
        const n = s.buildings[p.id * NB + b.index];
        nb += n;
        if (n) counts[b.id] = (counts[b.id] ?? 0) + n;
      }
    }
    const devAvg = s.world.map.provinces.filter((p) => s.world.owner[p.id] === f.index).reduce((a, p) => a + s.world.dev[p.id], 0) / Math.max(1, st.provinces);
    return {
      faction: f.id,
      prov: st.provinces,
      popM: +(st.pop / 1000).toFixed(1),
      credits: Math.round(f.credits),
      income: +st.income.toFixed(1),
      civ: st.civ,
      mil: st.mil,
      pwr: `${Math.round(st.powerProd)}/${Math.round(st.powerUse)}`,
      compute: Math.round(st.compute),
      techs: f.techs.reduce((a, b) => a + b, 0),
      bld: nb,
      chips: Math.round(f.chips),
      stab: Math.round(f.stability),
      dev: +devAvg.toFixed(2),
      units: st.units,
      power: Math.round(s.armies.filter((a) => a.owner === f.index).reduce((p, a) => p + armyPower(a), 0)),
      mp: Math.round(f.manpower),
      mob: f.mobilization,
      held: s.world.map.provinces.filter((p) => s.world.controller[p.id] === f.index).length,
      cyber: Math.round(f.cyberPoints),
      pacts: s.factions.filter((g) => hasPact(s, f.index, g.index, 'alliance')).map((g) => 'A' + g.index)
        .concat(s.factions.filter((g) => hasPact(s, f.index, g.index, 'nap')).map((g) => 'N' + g.index)).join(' '),
      corp: Math.round(Math.max(0, ...s.world.corps.map((_, ci) => influence(s, f.index, ci)))),
      deals: f.contracts.map((c) => CONTRACTS[c.contract].id.slice(0, 6)).join(' '),
      wars: enemiesOf(s, f.index).map((e) => `${s.factions[e].id}:${Math.round(warScore(s, f.index, e))}`).join(' '),
    };
  });
  console.log(`\n=== ${label} ===`);
  console.table(rows);
}

it.skipIf(!process.env.BALANCE)(`economy balance over ${years} years`, () => {
  const s = newGame(newWorld(), { seed });
  stepDay(s, runAI);
  report(s, dateString(s.day));
  for (let y = 1; y <= years; y++) {
    for (let q = 0; q < 4; q++) {
      for (let d = 0; d < 91; d++) stepDay(s, runAI);
      if (process.env.QUARTERS) report(s, dateString(s.day));
    }
    stepDay(s, runAI);
    report(s, dateString(s.day));
    const from = s.day - 365;
    const seen = new Set<string>();
    const log = s.events.filter((e) => e.day >= from && ['war', 'peace', 'diplomacy', 'corp', 'defeat'].includes(e.kind) && !seen.has(e.text) && seen.add(e.text));
    console.log(log.map((e) => `${dateString(e.day)} [${e.kind}] ${e.text}`).join(String.fromCharCode(10)));
    const cyber = s.events.filter((e) => e.day >= from && e.kind === 'cyber' && /成功|失败/.test(e.text));
    console.log(`cyber ops this year: ${cyber.length}, succeeded ${cyber.filter((e) => e.text.includes('成功')).length}`);
  }
}, 600_000);
