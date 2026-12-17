import { CONTRACTS } from '../sim/defs';
import type { Snapshot } from '../sim/protocol';
import type { World } from '../sim/world';

const LOBBY_AT = 50;
const COUP_AT = 80;

/** Megacorps: influence per corp, contracts on offer and in force, charter zones. */
export function CorpPanel(props: { world: World; snap: Snapshot; onSign: (contract: number) => void; onSelect: (province: number) => void; onClose: () => void }) {
  const { world, snap } = props;
  const pv = snap.player!;
  const c = pv.corps;
  const me = world.factions[pv.faction];
  const zones = world.map.provinces.filter((p) => world.owner[p.id] === pv.faction && world.charter[p.id] >= 0);

  return (
    <div className="overlay" onClick={props.onClose}>
      <div className="corps panel" onClick={(e) => e.stopPropagation()}>
        <div className="tt-head">
          <h2>企业</h2>
          <span className="num">
            影响力每月 −2 · 超过 {LOBBY_AT} 开始游说（税收 −5%） · 超过 {COUP_AT} 可能企业夺权 · 特许区产出 30% 归企业
          </span>
          <button className="close" onClick={props.onClose} aria-label="关闭">
            ×
          </button>
        </div>
        {me.corpBan && <div className="notice corp-ban">五大湖工团的章程禁止和企业签约。下面只能看，不能签。</div>}
        <div className="corp-grid">
          {world.corps.map((corp, ci) => {
            const inf = c.influence[ci];
            const offers = CONTRACTS.filter((k) => k.corp === corp.id);
            return (
              <section key={corp.id} className="corp" style={{ ['--accent' as string]: corp.color }}>
                <header>
                  <span className="corp-name">{corp.name}</span>
                  <span className="corp-en">{corp.name_en}</span>
                </header>
                <div className="corp-ind">{corp.industry}</div>
                <div className="corp-inf" title="影响力 0–100">
                  <span className="inf-bar">
                    <b style={{ width: `${inf}%` }} />
                    <i style={{ left: `${LOBBY_AT}%` }} />
                    <i className="coup" style={{ left: `${COUP_AT}%` }} />
                  </span>
                  <span className={`mono ${inf > COUP_AT ? 'bad' : inf > LOBBY_AT ? 'warn' : ''}`}>
                    {Math.round(inf)}
                    {inf > COUP_AT ? ' 夺权风险' : inf > LOBBY_AT ? ' 游说中' : ''}
                  </span>
                </div>
                <ul className="contracts">
                  {offers.map((k) => {
                    const active = c.contracts.find((a) => a.contract === k.index);
                    const why = c.blockers[k.index];
                    return (
                      <li key={k.id} className={active ? 'active' : ''}>
                        <div className="ct-head">
                          <b>{k.name}</b>
                          <span className="mono">影响力 +{k.influence}</span>
                        </div>
                        <div className="ct-desc">{k.desc}</div>
                        {active ? (
                          <div className="ct-state">
                            执行中{k.months > 0 ? `，还剩 ${active.monthsLeft} 个月` : '（长期）'}
                            {active.provinces.length > 0 && `，特许区：${active.provinces.map((p) => world.provinceById[p]!.name_zh).join('、')}`}
                          </div>
                        ) : (
                          <div className="ct-actions">
                            {why ? <span className="dip-why">{why}</span> : <button onClick={() => props.onSign(k.index)}>签约</button>}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
        {zones.length > 0 && (
          <div className="corp-zones">
            特许区：
            {zones.map((p) => (
              <button key={p.id} onClick={() => props.onSelect(p.id)} style={{ borderColor: world.corps[world.charter[p.id]].color }}>
                {p.name_zh} · {world.corps[world.charter[p.id]].name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
