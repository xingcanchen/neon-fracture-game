import type { CampaignDef } from '../sim/campaign';
import type { CampaignView } from '../sim/protocol';

/** Left-hand card: objectives with live status, next enemy wave, current tutorial step. */
export function CampaignPanel({ level, view, onSkipTutorial }: { level: CampaignDef; view: CampaignView; onSkipTutorial: () => void }) {
  const step = level.tutorial[view.tutorial];
  const left = Math.max(0, view.timeLimit - view.day);
  return (
    <div className="campaign panel">
      <div className="cp-head">
        <span className="cp-name">{level.name}</span>
        <span className="cp-day mono">
          第 {view.day} / {view.timeLimit} 天
        </span>
      </div>
      <i className="cp-bar">
        <b style={{ width: `${Math.min(100, (view.day / view.timeLimit) * 100)}%` }} />
      </i>
      <ul className="cp-goals">
        {view.objectives.map((o, i) => (
          <li key={i} className={`g-${o.kind} ${o.done ? 'done' : ''}`}>
            <span className="cp-mark">{o.kind === 'victory' ? (o.done ? '✓' : '◎') : '✕'}</span>
            <span className="cp-text">
              {o.kind === 'defeat' ? `失败条件：${o.text}` : o.text}
              <small>{o.detail}</small>
            </span>
          </li>
        ))}
      </ul>
      {view.nextWave !== null && !view.outcome && (
        <div className="cp-wave">
          执政府下一波攻势：<b className="mono">{view.nextWave === 0 ? '今天' : `${view.nextWave} 天后`}</b>
        </div>
      )}
      {left <= 30 && !view.outcome && <div className="cp-wave">再坚持 {left} 天</div>}
      {step && !view.outcome && (
        <div className="cp-tut">
          <div className="cp-tut-head">
            <span>
              教学 {view.tutorial + 1}/{level.tutorial.length} · {step.title}
            </span>
            <button onClick={onSkipTutorial}>跳过教学</button>
          </div>
          <p>{step.text}</p>
        </div>
      )}
    </div>
  );
}

/** Shown once when the level opens, while the clock is paused. */
export function Briefing({ level, onStart }: { level: CampaignDef; onStart: () => void }) {
  return (
    <div className="overlay">
      <div className="briefing panel">
        <div className="br-kicker">战役 · 第 {level.order} 关</div>
        <h2>
          {level.name} <span className="br-en">{level.name_en}</span>
        </h2>
        {level.briefing.split('\n\n').map((p, i) => (
          <p key={i}>{p}</p>
        ))}
        <ul className="br-goals">
          {level.victory.map((o, i) => (
            <li key={i}>◎ {o.text}</li>
          ))}
          {level.defeat.map((o, i) => (
            <li key={i} className="bad">
              ✕ 失败条件：{o.text}
            </li>
          ))}
          <li className="muted">时限 {level.timeLimit} 天。空格暂停，1–5 调速度。</li>
        </ul>
        <div className="defeat-actions">
          <button onClick={onStart}>开始作战</button>
        </div>
      </div>
    </div>
  );
}

export function CampaignResult(props: { level: CampaignDef; view: CampaignView; onRetry: () => void; onExit: () => void; onClose: () => void }) {
  const win = props.view.outcome === 'victory';
  return (
    <div className="overlay">
      <div className={`defeat result panel ${win ? 'win' : ''}`}>
        <h2>{win ? '防线守住了' : '防线崩溃'}</h2>
        <p>{props.view.outcomeText}</p>
        <p className="muted">
          {win
            ? `你在第 ${props.view.day} 天完成了「${props.level.name}」。后面的关卡还在制作中。`
            : '调整部署再试一次：先多建军工厂提高工业值、加快造兵，把兵力集中在底特律方向，别让一个省同时面对两路敌军。'}
        </p>
        <div className="defeat-actions">
          {win ? <button onClick={props.onExit}>回到开始界面</button> : <button onClick={props.onRetry}>重新开始本关</button>}
          {win ? <button onClick={props.onRetry}>再玩一次</button> : <button onClick={props.onExit}>回到开始界面</button>}
          <button onClick={props.onClose}>留在地图上</button>
        </div>
      </div>
    </div>
  );
}
