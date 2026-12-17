import { useState } from 'react';
import { UNITS } from '../sim/defs';
import type { FactionView, PlayerView } from '../sim/protocol';
import type { World } from '../sim/world';

const TRAIT: Record<string, string> = {
  garrison: '守备：在本国控制的省份防守时攻击 +25%',
  urban: '城市战：在城市或发达省份攻击 +20%',
  plains: '装甲：在平原和沙漠攻击 +15%',
  artillery: '炮兵：在后排开火，前排没人时才会挨打',
  drone: '无人机：不受地形和河流影响；遇到电子战和网络战小组会被削弱',
  cyber: '网络战：己方伤害 +15%，压制敌方无人机',
  gunship: '炮艇：无视河流惩罚；遇到电子战设施会被削弱',
};

const COUNTS = [1, 2, 4, 8];

/** Where an order's units appear: automatic, or one of the depots. */
function DeploySelect(props: { world: World; player: PlayerView; value: number; onChange: (v: number) => void; compact?: boolean }) {
  const { world, player } = props;
  const name = (pid: number) => world.provinceById[pid]?.name_zh ?? '?';
  const auto = player.autoDepot >= 0 ? `自动（${name(player.autoDepot)}）` : '自动（没有可用的军工厂）';
  // an order may point at a depot that was lost since: keep showing it
  const options = props.value >= 0 && !player.depots.includes(props.value) ? [...player.depots, props.value] : player.depots;
  return (
    <select className={`deploy-select ${props.compact ? 'compact' : ''}`} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))} title="造好的单位在哪里出现">
      <option value={-1}>{auto}</option>
      {options.map((pid) => (
        <option key={pid} value={pid} disabled={!player.depots.includes(pid)}>
          {name(pid)}
          {!player.depots.includes(pid) ? '（不可用，改为自动）' : ''}
        </option>
      ))}
    </select>
  );
}

export function ProductionPanel(props: {
  world: World;
  player: PlayerView;
  faction: FactionView;
  onProduce: (unit: number, count: number, deploy: number) => void;
  onDeploy: (uid: number, province: number) => void;
  onCancel: (uid: number) => void;
  onMove: (uid: number, to: number) => void;
  onClose: () => void;
}) {
  const { player, faction } = props;
  const st = faction.stats;
  const [count, setCount] = useState(2);
  const [deploy, setDeploy] = useState(-1);
  const where = deploy >= 0 && player.depots.includes(deploy) ? deploy : -1;
  const perDay = Math.max(0.01, st.industry);
  const q = player.production;

  return (
    <div className="overlay" onClick={props.onClose}>
      <div className="production panel" onClick={(e) => e.stopPropagation()}>
        <div className="tt-head">
          <h2>军事生产</h2>
          <span className="num">
            工业值 {st.industry.toFixed(1)}/天（{st.mil} 座军工厂）· 部队维护 −{st.armyUpkeep.toFixed(1)}/天
            {player.capitalLost && <b className="warn-text"> · 首都被占，工业值减半</b>}
          </span>
          <button className="close" onClick={props.onClose} aria-label="关闭">
            ×
          </button>
        </div>
        <div className="prod-body">
          <div className="prod-catalog">
            <div className="prod-count">
              每次下单
              {COUNTS.map((n) => (
                <button key={n} className={n === count ? 'active' : ''} onClick={() => setCount(n)}>
                  ×{n}
                </button>
              ))}
            </div>
            <div className="prod-count">
              出兵地点
              <DeploySelect world={props.world} player={player} value={where} onChange={setDeploy} />
            </div>
            {!player.depots.length && <div className="notice battle">没有可用的军工厂（全部被占或有敌军）：造好的单位会停在生产线上，直到收复一座军工厂。</div>}
            <div className="unit-grid">
              {UNITS.map((u) => {
                const why = player.unitBlockers[u.index];
                return (
                  <button key={u.id} className="unit-card" disabled={!!why} onClick={() => props.onProduce(u.index, count, where)} title={u.desc}>
                    <span className="uc-name">
                      {u.name}
                      <i className="tag">宽 {u.width}</i>
                    </span>
                    <span className="uc-stats mono">
                      软攻 {u.soft} · 硬攻 {u.hard} · 防御 {u.defense} · 兵力 {u.strength}
 · 速度 {u.speed}
                    </span>
                    <span className="uc-cost mono">
                      ¤{u.credits} · 工业 {u.industry}（约 {Math.ceil(u.industry / perDay)} 天）
                    </span>
                    <span className="uc-trait">{why ?? (u.trait ? TRAIT[u.trait] ?? '' : u.desc)}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="prod-queue">
            <h3>
              生产队列 <span className="num">{q.length} 项</span>
            </h3>
            {q.length === 0 && <div className="legend-note">选择左边的兵种下单。工业值按顺序投入，排在前面的先出厂。造好的单位出现在选定的军工厂省份，自动时选离前线最近的一座；受损的单位不会回补，只能造新的。</div>}
            <ol className="queue-list">
              {q.map((item, i) => {
                const u = UNITS[item.unit];
                const active = i === 0 || item.paid || item.progress > 0;
                return (
                  <li key={item.uid} className={active ? 'active' : 'waiting'}>
                    <div className="q-main">
                      <span className="q-name">{u.name}</span>
                      <span className="q-prov">×{item.count}</span>
                      <span className="q-days mono">
                        {!active ? '排队' : item.paid ? `${Math.floor(item.progress)}/${u.industry}` : '等待资金'}
                      </span>
                    </div>
                    <div className="q-bar">
                      <b style={{ width: `${(item.progress / u.industry) * 100}%` }} />
                    </div>
                    <div className="q-deploy">
                      出兵 <DeploySelect world={props.world} player={player} value={item.deploy} onChange={(v) => props.onDeploy(item.uid, v)} compact />
                    </div>
                    <div className="q-tools">
                      <button disabled={i === 0} onClick={() => props.onMove(item.uid, i - 1)} title="提前">
                        ▲
                      </button>
                      <button disabled={i === q.length - 1} onClick={() => props.onMove(item.uid, i + 1)} title="推后">
                        ▼
                      </button>
                      <button onClick={() => props.onCancel(item.uid)} title="取消（已付的费用不退）">
                        ✕
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
