import { FOCUSES, type FocusDef } from '../sim/focus';
import { EVENTS } from '../sim/events';
import { describeFx, type Fx } from '../sim/effects';
import { describeEffect } from '../sim/defs';
import type { PlayerView } from '../sim/protocol';
import type { World } from '../sim/world';
import { pct } from './format';

const COL = 156;
const ROW = 118;
const NODE = 144;

const TAG_NAME: Record<string, string> = { economy: '经济', industry: '工业', military: '军事', politics: '政治' };

export const factionNamer = (world: World) => (id: string) => world.factions.find((f) => f.id === id)?.name ?? id;

export function FxList({ world, fx, className = 'tech-eff' }: { world: World; fx: Fx[]; className?: string }) {
  const name = factionNamer(world);
  return (
    <>
      {fx.map((e, i) => (
        <span key={i} className={className}>
          {describeFx(e, name)}
        </span>
      ))}
    </>
  );
}

/** An event waiting for the player: text and one button per option. */
export function EventChoice(props: { world: World; event: number; days: number; onChoose: (option: number) => void }) {
  const e = EVENTS[props.event];
  return (
    <div className="event-choice">
      <p>{e.text}</p>
      <div className="event-options">
        {e.options.map((o, i) => (
          <button key={i} className={i === 0 ? 'primary' : ''} onClick={() => props.onChoose(i)}>
            <b>{o.text}</b>
            {o.effects.length ? <FxList world={props.world} fx={o.effects} className="event-eff" /> : <span className="event-eff">没有影响</span>}
          </button>
        ))}
      </div>
      <p className="event-note">{props.days} 天内不选，按第一个选项处理。</p>
    </div>
  );
}

function Tree(props: { world: World; player: PlayerView; nodes: FocusDef[]; onStart: (i: number) => void }) {
  const { player, nodes } = props;
  const cols = Math.max(...nodes.map((d) => d.x)) + 1;
  const rows = Math.max(...nodes.map((d) => d.y)) + 1;
  const pos = (d: FocusDef) => ({ x: d.x * COL, y: d.y * ROW });
  const byId = new Map(nodes.map((d) => [d.id, d]));
  return (
    <div className="ft-tree" style={{ width: (cols - 1) * COL + NODE, height: rows * ROW - 14 }}>
      <svg className="ft-links" width={(cols - 1) * COL + NODE} height={rows * ROW}>
        {nodes.flatMap((d) =>
          d.requires.flatMap((r) =>
            r.split('|').map((id) => {
              const p = byId.get(id);
              if (!p) return null;
              const a = pos(p), b = pos(d);
              const done = player.focusDone.includes(p.index);
              return (
                <line
                  key={`${p.id}-${d.id}`}
                  x1={a.x + NODE / 2}
                  y1={a.y + ROW - 22}
                  x2={b.x + NODE / 2}
                  y2={b.y}
                  className={done ? 'done' : ''}
                  strokeDasharray={r.includes('|') ? '4 3' : undefined}
                />
              );
            }),
          ),
        )}
      </svg>
      {nodes.map((d) => {
        const done = player.focusDone.includes(d.index);
        const active = player.focus?.focus === d.index;
        const why = player.focusBlockers[d.index];
        const state = done ? 'done' : active ? 'active' : why ? 'locked' : 'open';
        const { x, y } = pos(d);
        return (
          <button
            key={d.id}
            className={`tech ft-node tag-${d.tag} ${state}`}
            style={{ left: x, top: y, width: NODE }}
            disabled={state !== 'open'}
            title={`${d.desc}${why && !done && !active ? `\n${why}` : ''}`}
            onClick={() => props.onStart(d.index)}
          >
            <span className="tech-name">{d.name}</span>
            <span className="tech-cost num">
              {done ? '已完成' : active ? `还有 ${d.days - player.focus!.days} 天` : `${TAG_NAME[d.tag]} · ${d.days} 天`}
            </span>
            <FxList world={props.world} fx={d.effects} />
            {d.exclusive.length > 0 && state === 'open' && <span className="tech-why">⇄ 二选一</span>}
            {state === 'locked' && <span className="tech-why">{why}</span>}
            {active && (
              <span className="q-bar">
                <b style={{ width: pct(player.focus!.days / d.days) }} />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function FocusPanel(props: {
  world: World;
  player: PlayerView;
  factionId: string;
  onStart: (focus: number) => void;
  onCancel: () => void;
  onChoose: (id: number, option: number) => void;
  onClose: () => void;
}) {
  const { world, player } = props;
  const cur = player.focus ? FOCUSES[player.focus.focus] : null;
  const own = FOCUSES.filter((d) => d.faction === props.factionId);
  const generic = FOCUSES.filter((d) => !d.faction);
  return (
    <div className="overlay" onClick={props.onClose}>
      <div className="techtree focuspanel panel" onClick={(e) => e.stopPropagation()}>
        <header className="tt-head">
          <h2>国策</h2>
          <span className="num">
            已完成 {player.focusDone.length}/{own.length + generic.length}
          </span>
          <div className={`tt-slot ${cur ? '' : 'empty'}`}>
            {cur ? (
              <>
                <span className="tt-slot-name">{cur.name}</span>
                <span className="num">{cur.days - player.focus!.days} 天</span>
                <button onClick={props.onCancel} title="放弃这个国策（已投入的天数作废）">
                  ✕
                </button>
                <div className="q-bar">
                  <b style={{ width: pct(player.focus!.days / cur.days) }} />
                </div>
              </>
            ) : (
              <span className="muted">没有进行中的国策：点一个可选的国策开始</span>
            )}
          </div>
          {player.timed.length > 0 && (
            <span className="ft-timed">
              {player.timed.map((t, i) => (
                <span key={i}>
                  {describeEffect({ key: t.key, value: t.value })} · {t.days} 天
                </span>
              ))}
            </span>
          )}
          <button className="close" onClick={props.onClose}>
            ×
          </button>
        </header>
        {player.events.length > 0 && (
          <section className="ft-events">
            {player.events.map((p) => (
              <div key={p.id} className="ft-event">
                <h3>{EVENTS[p.event].title}</h3>
                <EventChoice world={world} event={p.event} days={p.days} onChoose={(o) => props.onChoose(p.id, o)} />
              </div>
            ))}
          </section>
        )}
        <div className="ft-body">
          <section>
            <h3 className="ft-title">{world.factions.find((f) => f.id === props.factionId)?.name} · 独有国策</h3>
            <Tree world={world} player={player} nodes={own} onStart={props.onStart} />
          </section>
          <section>
            <h3 className="ft-title">通用国策</h3>
            <Tree world={world} player={player} nodes={generic} onStart={props.onStart} />
          </section>
        </div>
        <footer className="tt-foot">同一时间推进一个国策，完成后效果永久生效。换国策会丢掉已投入的天数。虚线表示任选其一即可。按 N 或 Esc 关闭。</footer>
      </div>
    </div>
  );
}
