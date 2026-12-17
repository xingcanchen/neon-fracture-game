import type { ReactNode } from 'react';
import type { FactionDef } from '../sim/types';
import type { FactionView, Snapshot } from '../sim/protocol';
import { fmt, formatDate, pct, signed } from './format';

const SPEED_LABELS = ['1', '2', '3', '4', '5'];

function Res(props: { icon: string; label: string; value: ReactNode; delta?: ReactNode; warn?: boolean; children: ReactNode }) {
  return (
    <div className={`res ${props.warn ? 'warn' : ''}`}>
      <span className="res-icon">{props.icon}</span>
      <span className="res-value">{props.value}</span>
      {props.delta !== undefined && <span className="res-delta">{props.delta}</span>}
      <div className="res-pop panel">
        <div className="res-pop-title">{props.label}</div>
        {props.children}
      </div>
    </div>
  );
}

const Row = ({ k, v }: { k: string; v: ReactNode }) => (
  <div className="res-row">
    <span>{k}</span>
    <span className="mono">{v}</span>
  </div>
);

function Resources({ f }: { f: FactionView }) {
  const st = f.stats;
  const powerNet = st.powerProd - st.powerUse;
  const waterNet = st.waterProd - st.waterUse;
  return (
    <div className="resources">
      <Res icon="¤" label="信用点" value={fmt(f.credits)} delta={signed(st.income)} warn={f.credits < 0}>
        <Row k="税收" v={signed(st.tax)} />
        <Row k="民用工厂" v={signed(st.civIncome)} />
        <Row k="建筑维护" v={signed(-st.upkeep)} />
        <Row k="每日合计" v={signed(st.income)} />
        <div className="res-note">建造按进度扣款；稳定度越高税收越多。</div>
      </Res>
      <Res icon="ϟ" label="电力" value={pct(st.powerEff)} delta={signed(powerNet, 0)} warn={st.powerEff < 1}>
        <Row k="发电" v={fmt(st.powerProd)} />
        <Row k="用电" v={fmt(st.powerUse)} />
        <div className="res-note">电力不足时，所有建筑效率 × 发电 ÷ 用电。</div>
      </Res>
      <Res icon="≈" label="水" value={pct(st.waterEff)} delta={signed(waterNet, 0)} warn={st.waterEff < 1}>
        <Row k="供水" v={fmt(st.waterProd, 1)} />
        <Row k="用水" v={fmt(st.waterUse, 1)} />
        <div className="res-note">缺水会降低稳定度，人口开始减少。</div>
      </Res>
      <Res icon="▣" label="工业" value={`${fmt(st.industry, 1)}/天`}>
        <Row k="军工厂" v={st.mil} />
        <Row k="整体效率" v={pct(st.efficiency)} />
        <div className="res-note">每座军工厂每天 1 工业值，按生产队列顺序投入。造兵花信用点 + 工业值。</div>
      </Res>
      <Res icon="◎" label="算力" value={fmt(st.compute)}>
        <Row k="每个研究槽" v={`${st.researchPerSlot.toFixed(1)}/天`} />
        <Row k="人口" v={`${(st.pop / 1000).toFixed(1)}M`} />
      </Res>
      <Res icon="◉" label="稳定度" value={Math.round(f.stability)} warn={f.stability < 40}>
        <Row k="目标值" v={Math.round(st.stabilityTarget)} />
        <Row k="整体效率" v={pct(st.efficiency)} />
        <div className="res-note">每月向目标值靠拢。低于 40 时生产效率下降。</div>
      </Res>
    </div>
  );
}

export function TopBar(props: {
  snap: Snapshot | null;
  faction: FactionDef | null;
  onPause: () => void;
  onSpeed: (s: number) => void;
}) {
  const { snap, faction } = props;
  const fv = snap && faction ? snap.factions.find((f) => f.id === faction.id) : null;
  return (
    <header className="topbar panel">
      <div className="brand">
        <span className="brand-zh">霓虹裂土</span>
      </div>
      <div className="divider" />
      {faction ? (
        <div className="me" style={{ color: faction.color }}>
          <span className="chip" style={{ background: faction.color }} />
          {faction.name}
        </div>
      ) : (
        <div className="me observer">观战模式</div>
      )}
      <div className="divider" />
      {fv ? <Resources f={fv} /> : <div className="spacer" />}
      <div className="spacer" />
      <div className="clock">
        <button className={`pause ${snap?.paused ? 'on' : ''}`} onClick={props.onPause} title="暂停 / 继续（空格）">
          {snap?.paused ? '▶' : '❚❚'}
        </button>
        <div className="speeds">
          {SPEED_LABELS.map((l, i) => (
            <button
              key={l}
              className={i <= (snap?.speed ?? 0) ? 'lit' : ''}
              onClick={() => props.onSpeed(i)}
              title={`速度 ${l}（数字键 ${l}）`}
            />
          ))}
        </div>
        <span className="date">{snap ? formatDate(snap.date) : '—'}</span>
        {snap?.paused && <span className="paused">已暂停</span>}
      </div>
    </header>
  );
}
