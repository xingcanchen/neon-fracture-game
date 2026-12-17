import { BUILDINGS } from '../sim/defs';
import type { FactionView, PlayerView } from '../sim/protocol';
import type { World } from '../sim/world';

/** The national construction queue: the first N items are staffed, the rest wait. */
export function QueuePanel(props: {
  world: World;
  player: PlayerView;
  faction: FactionView;
  onCancel: (uid: number) => void;
  onMove: (uid: number, to: number) => void;
  onSelect: (province: number) => void;
}) {
  const { world, player, faction } = props;
  const st = faction.stats;
  const q = player.queue;
  return (
    <aside className="queue panel">
      <h3>
        建造队列
        <span className="num">
          {q.length} 项 · 民用工厂 {Math.round(st.buildUsed)}/{st.civ} · {st.parallel} 条产线
        </span>
      </h3>
      {q.length === 0 && <div className="legend-note">点击本国省份，在右侧面板里选择要建的建筑。</div>}
      <ol className="queue-list">
        {q.map((item, i) => {
          const b = BUILDINGS[item.building];
          const active = i < st.parallel;
          const p = world.provinceById[item.province];
          return (
            <li key={item.uid} className={active ? 'active' : 'waiting'}>
              <div className="q-main" onClick={() => props.onSelect(item.province)}>
                <span className="q-name">{b.name}</span>
                <span className="q-prov">{p?.name_zh}</span>
                <span className="q-days mono">{active ? `${Math.round(item.progress)}/${b.days}天` : '等待产线'}</span>
              </div>
              <div className="q-bar">
                <b style={{ width: `${(item.progress / b.days) * 100}%` }} />
              </div>
              <div className="q-tools">
                <button disabled={i === 0} onClick={() => props.onMove(item.uid, i - 1)} title="提前">
                  ▲
                </button>
                <button disabled={i === q.length - 1} onClick={() => props.onMove(item.uid, i + 1)} title="推后">
                  ▼
                </button>
                <button onClick={() => props.onCancel(item.uid)} title="取消（已花的信用点不退）">
                  ✕
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
