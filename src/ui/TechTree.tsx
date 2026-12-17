import { BRANCHES, TECHS, describeEffect } from '../sim/defs';
import type { FactionView, PlayerView } from '../sim/protocol';
import { fmt, pct } from './format';

const TIERS = [1, 2, 3, 4];
const TIER_YEAR = ['', '2071', '2072', '2074', '2076'];

export function TechTree(props: {
  player: PlayerView;
  faction: FactionView;
  onResearch: (tech: number) => void;
  onCancel: (slot: number) => void;
  onClose: () => void;
}) {
  const { player, faction } = props;
  const perSlot = faction.stats.researchPerSlot;
  const eta = (t: number) => {
    const left = player.techCost[t] * (1 - player.techProgress[t]);
    return perSlot > 0 ? Math.ceil(left / perSlot) : Infinity;
  };
  const slotFree = player.research.includes(-1);
  return (
    <div className="overlay" onClick={props.onClose}>
      <div className="techtree panel" onClick={(e) => e.stopPropagation()}>
        <header className="tt-head">
          <h2>科技</h2>
          <span className="num">已研究 {faction.techCount}/{TECHS.length}</span>
          <div className="tt-slots">
            {player.research.map((t, i) => (
              <div key={i} className={`tt-slot ${t < 0 ? 'empty' : ''}`}>
                {t < 0 ? (
                  <span className="muted">空闲研究槽</span>
                ) : (
                  <>
                    <span className="tt-slot-name">{TECHS[t].name}</span>
                    <span className="num">{eta(t)} 天</span>
                    <button onClick={() => props.onCancel(i)} title="暂停研究（进度保留）">
                      ✕
                    </button>
                    <div className="q-bar">
                      <b style={{ width: pct(player.techProgress[t]) }} />
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
          <span className="num">算力 {fmt(faction.stats.compute)} · 每槽 {perSlot.toFixed(1)}/天</span>
          <button className="close" onClick={props.onClose}>
            ×
          </button>
        </header>
        <div className="tt-grid">
          <div />
          {BRANCHES.map((br) => (
            <h3 key={br.id} className={`tt-branch-name br-${br.id}`}>
              {br.name}
            </h3>
          ))}
          {TIERS.map((tier) => [
            <div key={`t${tier}`} className="tt-tier-label">
              <b>{['', 'I', 'II', 'III', 'IV'][tier]}</b>
              <span>{TIER_YEAR[tier]}</span>
            </div>,
            ...BRANCHES.map((br) => (
                <div key={`${br.id}${tier}`} className={`tt-cell br-${br.id}`}>
                  {TECHS.filter((t) => t.branch === br.id && t.tier === tier).map((t) => {
                    const done = player.techs[t.index] === 1;
                    const active = player.research.includes(t.index);
                    const why = player.techBlockers[t.index];
                    const state = done ? 'done' : active ? 'active' : why ? 'locked' : 'open';
                    return (
                      <button
                        key={t.id}
                        className={`tech ${state}`}
                        disabled={state !== 'open' || !slotFree}
                        title={`${t.desc}${why && !done && !active ? `\n${why}` : ''}`}
                        onClick={() => props.onResearch(t.index)}
                      >
                        <span className="tech-name">{t.name}</span>
                        <span className="tech-cost num">
                          {done ? '已完成' : active ? `${eta(t.index)} 天` : `${fmt(player.techCost[t.index])} 算力`}
                        </span>
                        {t.effects.map((e, i) => (
                          <span key={i} className="tech-eff">
                            {describeEffect(e)}
                          </span>
                        ))}
                        {state === 'locked' && <span className="tech-why">{why}</span>}
                        {!done && player.techProgress[t.index] > 0 && (
                          <span className="q-bar">
                            <b style={{ width: pct(player.techProgress[t.index]) }} />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
            )),
          ])}
        </div>
        <footer className="tt-foot">领先推荐年份研究，每提前一年成本 +50%。点击可研究的科技放进空闲研究槽；按 T 或 Esc 关闭。</footer>
      </div>
    </div>
  );
}
