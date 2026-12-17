import { CYBER_OP } from '../sim/defs';
import type { Snapshot } from '../sim/protocol';

/** One cyber-op button: cost, success chance, and why it is unavailable. */
export function CyberButton(props: { snap: Snapshot; op: string; victim: number; onRun: () => void; needWar?: boolean }) {
  const { snap, victim } = props;
  const def = CYBER_OP[props.op];
  const pv = snap.player;
  if (!def || !pv || victim < 0 || victim === pv.faction) return null;
  const credits = snap.factions[pv.faction].credits;
  const wait = pv.cyber.ready[def.index];
  const atWar = pv.wars.some((w) => w.faction === victim);
  const why =
    (props.needWar ?? def.target !== 'faction') && !atWar
      ? '只能对交战国使用'
      : wait > 0
        ? `冷却 ${wait} 天`
        : credits < def.cost
          ? `需要 ${def.cost} 信用点`
          : null;
  const chance = Math.round(pv.cyber.chance[victim] * 100);
  return (
    <button className="cyber-btn" disabled={!!why} onClick={props.onRun} title={`${def.desc}。成功率 ＝ 70% + 己方网络攻击 − 对方网络防御 − 对方网络节点 × 3%。失败也会花掉点数。`}>
      <span className="cb-name">⌁ {def.name}</span>
      <span className="cb-meta mono">{why ?? `¤${def.cost} · 成功率 ${chance}%`}</span>
    </button>
  );
}
