import { useState } from 'react';
import type { PeaceTerms } from '../sim/military';
import type { OfferView, Snapshot } from '../sim/protocol';
import type { PactKind } from '../sim/state';
import type { World } from '../sim/world';
import { CyberButton } from './Cyber';
import { describeProposal, ALERT_CATS, type AlertPrefs } from './Alerts';

const PACT_LABEL: Record<PactKind, string> = { alliance: '互助条约', nap: '互不侵犯', access: '通行权' };
const PACT_HELP: Record<PactKind, string> = {
  alliance: '对方被攻击时我们参战，我们被攻击时对方参战；附带互相通行',
  nap: '720 天内双方不能宣战；提前撕毁：关系 −40、稳定度 −5',
  access: '双方军队可以穿过对方领土',
};

function ScoreBar({ score }: { score: number }) {
  const v = Math.max(-100, Math.min(100, score));
  return (
    <span className="score-bar" title="战争分数：占领对方的发展度减去被对方占领的">
      <b className={v >= 0 ? 'pos' : 'neg'} style={v >= 0 ? { left: '50%', width: `${v / 2}%` } : { right: '50%', width: `${-v / 2}%` }} />
      <i />
    </span>
  );
}

function Relation({ value }: { value: number }) {
  const v = Math.round(value);
  const cls = v >= 30 ? 'good' : v <= -30 ? 'bad' : '';
  return (
    <span className={`rel ${cls}`} title="关系值 −100 到 +100：结盟、条约和共同的敌人会拉近，战争会拉远">
      关系 {v > 0 ? '+' : ''}
      {v}
    </span>
  );
}

/** Offer button with the AI's answer in advance: score and reasons in the tooltip. */
function Offer({ kind, offer, onClick, label, help }: { kind: PactKind; offer: OfferView; onClick: () => void; label?: string; help?: string }) {
  if (offer.blocker) return null;
  const v = offer.verdict!;
  const yes = v.score > 0;
  const lines = v.reasons.map((r) => `${r.value > 0 ? '+' : ''}${r.value}  ${r.text}`).join('\n');
  return (
    <button
      className={`offer ${yes ? 'yes' : 'no'}`}
      onClick={onClick}
      title={`${help ?? PACT_HELP[kind]}\n\n对方的考虑（合计 ${v.score > 0 ? '+' : ''}${v.score}，大于 0 才会接受）：\n${lines}`}
    >
      {label ?? `提议${PACT_LABEL[kind]}`}
      <em>{yes ? '会接受' : '会拒绝'}</em>
    </button>
  );
}

export function DiplomacyPanel(props: {
  world: World;
  snap: Snapshot;
  player: number;
  onDeclare: (target: number) => void;
  onPeace: (target: number, terms: PeaceTerms) => void;
  onPact: (target: number, kind: PactKind, temp?: boolean) => void;
  onGift: (target: number) => void;
  onPR: () => void;
  onCancelPact: (target: number, kind: PactKind) => void;
  onAnswer: (id: number, accept: boolean) => void;
  alertPrefs: AlertPrefs;
  onAlertPrefs: (p: AlertPrefs) => void;
  onCyber: (op: string, target: number) => void;
  onClose: () => void;
}) {
  const { world, snap, player } = props;
  const [confirm, setConfirm] = useState<number | null>(null);
  const held = new Array(world.factions.length).fill(0);
  for (const p of world.map.provinces) if (world.controller[p.id] >= 0) held[world.controller[p.id]]++;
  const power = new Array(world.factions.length).fill(0);
  for (const a of snap.armies) power[a.owner] += a.power;
  const pv = snap.player!;
  const wars = pv.wars;
  const blockers = pv.declareBlockers;
  const d = pv.diplomacy;
  const fname = (i: number) => world.factions[i]?.name ?? '?';
  const alliesOf = (i: number) => snap.alliances.filter(([a, b]) => a === i || b === i).map(([a, b]) => (a === i ? b : a));
  const infamy = snap.factions[player].infamy;

  return (
    <div className="overlay" onClick={props.onClose}>
      <div className="diplomacy panel" onClick={(e) => e.stopPropagation()}>
        <div className="tt-head">
          <h2>外交</h2>
          <span className="num">
            稳定度 {Math.round(snap.factions[player].stability)}% · 收复失地不扣稳定度，其他宣战稳定度 −10
          </span>
          <span
            className={`num ${infamy >= 10 ? 'bad' : ''}`}
            title="侵略度：用武力夺取别国省份会增加，每月慢慢消退。≥10 时邻国会提防你；离你越远的国家越不在乎（接壤 ×1，隔一国 ×0.6，更远 ×0.3）"
          >
            侵略度 {infamy.toFixed(1)}
          </span>
          <button className="dip-pr" disabled={!!d.pr.blocker} onClick={props.onPR} title={d.pr.blocker ?? `花 ${d.pr.cost} 信用点，侵略度 −5，90 天一次`}>
            国际公关 {d.pr.cost}
          </button>
          <button className="close" onClick={props.onClose} aria-label="关闭">
            ×
          </button>
        </div>
        <div className="dip-popups">
          弹窗并暂停：
          {ALERT_CATS.map((c) => (
            <label key={c.id}>
              <input type="checkbox" checked={props.alertPrefs[c.id]} onChange={(e) => props.onAlertPrefs({ ...props.alertPrefs, [c.id]: e.target.checked })} />
              {c.label}
            </label>
          ))}
        </div>
        {d.proposals.length > 0 && (
          <ul className="dip-proposals">
            {d.proposals.map((p) => {
              const desc = describeProposal(world, snap, p);
              return (
                <li key={p.id} className={p.kind === 'join' ? 'urgent' : ''}>
                  <span>
                    <b style={{ color: world.factions[p.from].color }}>{desc.title}</b>
                    <small>{desc.lines.join(' ')}</small>
                  </span>
                  <button onClick={() => props.onAnswer(p.id, true)}>{desc.yes}</button>
                  <button onClick={() => props.onAnswer(p.id, false)}>{desc.no}</button>
                </li>
              );
            })}
          </ul>
        )}
        <ul className="dip-list">
          {world.factions.map((f, i) => {
            if (i === player) return null;
            const fv = snap.factions[i];
            if (!fv.alive) return null;
            const war = wars.find((w) => w.faction === i);
            const pact = d.pacts[i];
            const theirWars = snap.wars.filter(([a, b]) => a === i || b === i).map(([a, b]) => (a === i ? b : a)).filter((e) => e !== player);
            return (
              <li key={f.id} className={war ? 'at-war' : ''} style={{ ['--accent' as string]: f.color }}>
                <div className="dip-name">
                  <span className="chip" style={{ background: f.color }} />
                  {f.name}
                  <Relation value={d.relations[i]} />
                  {war && <span className="tag war">交战中</span>}
                  {pact.alliance && (
                    <span className="tag good" title="到期后双方重新决定是否续约">
                      互助条约 · 剩 {d.allyDays[i]} 天
                    </span>
                  )}
                  {pact.nap > 0 && <span className="tag">互不侵犯 {pact.nap} 天</span>}
                  {pact.access && !pact.alliance && <span className="tag">通行权</span>}
                  {d.claims[i] > 0 && (
                    <span className="tag claim" title="开局时属于我们、现在归对方的省份。为收复失地宣战不扣稳定度">
                      失地 {d.claims[i]} 省
                    </span>
                  )}
                </div>
                <div className="dip-stats mono">
                  控制 {held[i]} 省 · 军力 {Math.round(power[i])} · {fv.stats.units} 个单位 · 稳定度 {Math.round(fv.stability)}%
                </div>
                {theirWars.length > 0 && <div className="dip-other">正与{theirWars.map(fname).join('、')}交战</div>}
                {alliesOf(i).filter((x) => x !== player).length > 0 && (
                  <div className="dip-allies">
                    盟友：
                    {alliesOf(i)
                      .filter((x) => x !== player)
                      .map((x) => (
                        <span key={x} style={{ color: world.factions[x].color }}>
                          {fname(x)}
                        </span>
                      ))}
                  </div>
                )}
                {war && (
                  <div className="dip-war">
                    <ScoreBar score={war.score} />
                    <span className="mono">
                      {war.score >= 0 ? '+' : ''}
                      {Math.round(war.score)} · 第 {war.days} 天
                    </span>
                  </div>
                )}
                <div className="dip-actions">
                  {!war &&
                    (['nap', 'alliance', 'access'] as PactKind[]).map((k) => (
                      <Offer key={k} kind={k} offer={d.offers[i][k]} onClick={() => props.onPact(i, k)} />
                    ))}
                  {!war && (
                    <Offer
                      kind="alliance"
                      offer={d.temp[i]}
                      label={`临时同盟（资助 ${d.subsidy[i]}）`}
                      help={`为期 1 年的互助条约，签约时付给对方 ${d.subsidy[i]} 信用点。远方国家不太在乎你的侵略度，适合拉来一起打共同的敌人`}
                      onClick={() => props.onPact(i, 'alliance', true)}
                    />
                  )}
                  {!war && (
                    <button disabled={!!d.gift[i].blocker} onClick={() => props.onGift(i)} title={d.gift[i].blocker ?? `关系 +15，同一个国家 60 天一次`}>
                      送礼 {d.gift[i].cost}
                    </button>
                  )}
                  {pact.alliance && <button onClick={() => props.onCancelPact(i, 'alliance')} title="关系 −25">退出互助条约</button>}
                  {pact.nap > 0 && <button onClick={() => props.onCancelPact(i, 'nap')} title="关系 −40，稳定度 −5">撕毁互不侵犯条约</button>}
                  {pact.access && !pact.alliance && <button onClick={() => props.onCancelPact(i, 'access')} title="关系 −10">收回通行权</button>}
                  <CyberButton snap={snap} op="propaganda" victim={i} onRun={() => props.onCyber('propaganda', i)} />
                  {!war && blockers[i] && <span className="dip-why">{blockers[i]}</span>}
                  {!war && !blockers[i] &&
                    (confirm === i ? (
                      <>
                        <button className="danger" onClick={() => (props.onDeclare(i), setConfirm(null))}>
                          确认宣战
                        </button>
                        <button onClick={() => setConfirm(null)}>取消</button>
                        <span className={`dip-joiners ${d.joiners[i].length ? 'warn' : ''}`}>
                          {d.joiners[i].length
                            ? `会一起对我们宣战：${d.joiners[i].map(fname).join('、')}（${f.name}的盟友）`
                            : `${f.name}没有盟友，不会有别的国家参战`}
                        </span>
                      </>
                    ) : (
                      <button className="war-btn" onClick={() => setConfirm(i)}>
                        宣战
                      </button>
                    ))}
                  {war && (
                    <>
                      <button onClick={() => props.onPeace(i, 'white')} title="双方归还占领的省份">
                        白色和平
                      </button>
                      <button onClick={() => props.onPeace(i, 'cede')} title="按实际控制线停战：占领的省份归占领方，但一份和约最多割让对方 35% 的领土（优先边境和发达省份），其余归还">
                        按控制线停战
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
