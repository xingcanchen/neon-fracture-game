import type { ProposalView, Snapshot } from '../sim/protocol';
import type { World } from '../sim/world';
import { proposalDays, REFUSE_JOIN_RELATION } from '../sim/diplomacy';
import { EVENTS } from '../sim/events';
import { EventChoice } from './FocusPanel';

/** Popup categories the player can switch off one by one. */
export type AlertCat = 'war' | 'peace' | 'diplomacy' | 'proposal' | 'event';
export const ALERT_CATS: { id: AlertCat; label: string }[] = [
  { id: 'war', label: '宣战' },
  { id: 'peace', label: '停战和投降' },
  { id: 'diplomacy', label: '条约变化' },
  { id: 'proposal', label: '提议和参战请求' },
  { id: 'event', label: '国内事件' },
];
export type AlertPrefs = Record<AlertCat, boolean>;
const PREFS_KEY = 'nf.popups.v1';
export const DEFAULT_PREFS: AlertPrefs = { war: true, peace: true, diplomacy: true, proposal: true, event: true };

export function loadAlertPrefs(): AlertPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : { ...DEFAULT_PREFS };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}
export function saveAlertPrefs(p: AlertPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* private mode: the choice lasts this session */
  }
}

/** One popup: an event to acknowledge, or a proposal to answer. */
export interface Alert {
  key: string;
  cat: AlertCat;
  title?: string;
  text?: string;
  province?: number;
  proposal?: number;
  /** pending event id (GDD 14.0) */
  event?: number;
}

const PACT: Record<string, { name: string; help: string }> = {
  alliance: { name: '互助条约', help: '对方被攻击时我们参战，我们被攻击时对方参战；附带互相通行。' },
  nap: { name: '互不侵犯条约', help: '720 天内双方不能宣战；提前撕毁：关系 −40、稳定度 −5。' },
  access: { name: '军事通行权', help: '双方军队可以穿过对方领土。' },
};

/** How a proposal reads, in the popup and in the diplomacy panel. */
export function describeProposal(world: World, snap: Snapshot, p: ProposalView) {
  const name = (i: number) => world.factions[i]?.name ?? '?';
  const pn = (ids: number[]) => ids.map((id) => world.provinceById[id]?.name_zh ?? '?');
  const left = proposalDays(p) - (snap.day - p.day);
  if (p.kind === 'peace') {
    const lines: string[] = [];
    if (p.terms === 'white') lines.push('白色和平：双方归还所有占领的省份，按原来的边界停战。');
    else {
      lines.push('按实际控制线停战：占领的省份归占领方（每方最多割让 35% 的省份）。');
      lines.push(p.gain.length ? `我们获得 ${p.gain.length} 个省份：${pn(p.gain).join('、')}` : '我们不获得省份。');
      lines.push(p.lose.length ? `我们失去 ${p.lose.length} 个省份：${pn(p.lose).join('、')}` : '我们不失去省份。');
    }
    const war = snap.player?.wars.find((w) => w.faction === p.from);
    if (war) lines.push(`当前战争分数 ${Math.round(war.score)}，已打 ${war.days} 天。`);
    lines.push(`${left} 天内答复，否则提议作废。`);
    return { title: `${name(p.from)}提出停战`, lines, yes: '接受停战', no: '继续战争' };
  }
  if (p.kind === 'join') {
    const t = p.target ?? -1;
    return {
      title: `${name(p.from)}请求参战`,
      lines: [
        `${name(t)}进攻了我们的盟友${name(p.from)}。按互助条约，我们应该对${name(t)}宣战。`,
        `拒绝，或 ${left} 天内不答复：互助条约解除，与${name(p.from)}关系 ${REFUSE_JOIN_RELATION}。`,
      ],
      yes: `对${name(t)}宣战`,
      no: '拒绝',
    };
  }
  const pact = PACT[p.kind];
  return { title: `${name(p.from)}提议签订${pact.name}`, lines: [pact.help, `${left} 天内答复。`], yes: '接受', no: '拒绝' };
}

export function AlertDialog(props: {
  world: World;
  snap: Snapshot;
  alert: Alert;
  more: number;
  prefs: AlertPrefs;
  onPrefs: (p: AlertPrefs) => void;
  onAnswer: (id: number, accept: boolean) => void;
  onChoose: (id: number, option: number) => void;
  onClose: () => void;
  onShow: (province: number) => void;
}) {
  const { world, snap, alert: a } = props;
  const p = a.proposal !== undefined ? snap.player?.diplomacy.proposals.find((x) => x.id === a.proposal) : undefined;
  const d = p ? describeProposal(world, snap, p) : null;
  const ev = a.event !== undefined ? snap.player?.events.find((x) => x.id === a.event) : undefined;
  const tone = p ? (p.kind === 'join' ? 'war' : p.kind === 'peace' ? 'peace' : 'diplomacy') : a.cat;
  if (ev) {
    return (
      <div className="overlay alert-overlay">
        <div className="alert-box panel tone-event" role="alertdialog" aria-labelledby="alert-title">
          <div className="alert-kicker mono">
            国内事件 · {snap.date} · 游戏已暂停{props.more > 0 ? ` · 还有 ${props.more} 条` : ''}
          </div>
          <h2 id="alert-title">{EVENTS[ev.event].title}</h2>
          <EventChoice world={world} event={ev.event} days={ev.days} onChoose={(o) => props.onChoose(ev.id, o)} />
          <label className="alert-mute">
            <input type="checkbox" checked={!props.prefs.event} onChange={(e) => props.onPrefs({ ...props.prefs, event: !e.target.checked })} />
            「国内事件」以后不弹窗、不暂停（在国策面板里选）
          </label>
        </div>
      </div>
    );
  }
  return (
    <div className="overlay alert-overlay">
      <div className={`alert-box panel tone-${tone}`} role="alertdialog" aria-labelledby="alert-title">
        <div className="alert-kicker mono">
          {ALERT_CATS.find((c) => c.id === a.cat)?.label} · {snap.date} · 游戏已暂停{props.more > 0 ? ` · 还有 ${props.more} 条` : ''}
        </div>
        <h2 id="alert-title">{d ? d.title : a.title}</h2>
        {d ? d.lines.map((l, i) => <p key={i}>{l}</p>) : <p>{a.text}</p>}
        <div className="alert-actions">
          {p && d ? (
            <>
              <button className="primary" onClick={() => props.onAnswer(p.id, true)}>
                {d.yes}
              </button>
              <button onClick={() => props.onAnswer(p.id, false)}>{d.no}</button>
              {p.kind !== 'join' && <button onClick={props.onClose}>稍后在外交面板答复</button>}
            </>
          ) : (
            <>
              <button className="primary" onClick={props.onClose}>
                知道了
              </button>
              {a.province !== undefined && (
                <button
                  onClick={() => {
                    props.onShow(a.province!);
                    props.onClose();
                  }}
                >
                  在地图上查看
                </button>
              )}
            </>
          )}
        </div>
        <label className="alert-mute">
          <input type="checkbox" checked={!props.prefs[a.cat]} onChange={(e) => props.onPrefs({ ...props.prefs, [a.cat]: !e.target.checked })} />
          「{ALERT_CATS.find((c) => c.id === a.cat)?.label}」以后只在右下角提示，不弹窗、不暂停
        </label>
      </div>
    </div>
  );
}
