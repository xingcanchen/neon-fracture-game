import { useMemo } from 'react';
import type { ArmyView, Snapshot } from '../sim/protocol';
import type { World } from '../sim/world';

type Filter = 'all' | 'idle' | 'battle' | 'moving';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'idle', label: '待命' },
  { id: 'moving', label: '行军' },
  { id: 'battle', label: '交战' },
];

function state(a: ArmyView): Filter {
  if (a.battle) return 'battle';
  if (a.path.length) return 'moving';
  return 'idle';
}
const STATE_LABEL: Record<Filter, string> = { all: '', idle: '待命', moving: '行军', battle: '交战' };

/** Sidebar with every army the player has: click to select, Ctrl/Shift-click or the box to add. */
export function ArmyList(props: {
  world: World;
  snap: Snapshot;
  player: number;
  selected: number[];
  filter: Filter;
  onFilter: (f: Filter) => void;
  onSelect: (ids: number[]) => void;
  onFocus: (province: number) => void;
  onClose: () => void;
}) {
  const { world, snap, player, selected } = props;
  const frontOf = useMemo(() => {
    const m = new Map<number, string>();
    for (const f of snap.player?.fronts ?? []) for (const id of f.armies) m.set(id, `${world.factions[f.enemy]?.name ?? ''}前线`);
    return m;
  }, [snap.player?.fronts, world]);
  const mine = snap.armies.filter((a) => a.owner === player).sort((a, b) => a.id - b.id);
  const shown = mine.filter((a) => props.filter === 'all' || state(a) === props.filter);
  const sel = new Set(selected);
  const toggle = (id: number) => props.onSelect(sel.has(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const allShown = shown.length > 0 && shown.every((a) => sel.has(a.id));
  const counts = (f: Filter) => (f === 'all' ? mine.length : mine.filter((a) => state(a) === f).length);

  return (
    <aside className="army-list panel">
      <h3>
        军团 <span className="num">{mine.length} 支 · 选中 {selected.filter((id) => mine.some((a) => a.id === id)).length}</span>
        <button className="close" onClick={props.onClose} aria-label="关闭">
          ×
        </button>
      </h3>
      <div className="al-filters">
        {FILTERS.map((f) => (
          <button key={f.id} className={props.filter === f.id ? 'active' : ''} onClick={() => props.onFilter(f.id)}>
            {f.label} {counts(f.id)}
          </button>
        ))}
      </div>
      <div className="al-actions">
        <button onClick={() => props.onSelect(allShown ? selected.filter((id) => !shown.some((a) => a.id === id)) : [...new Set([...selected, ...shown.map((a) => a.id)])])}>
          {allShown ? '取消全选' : '全选'}
        </button>
        <button onClick={() => props.onSelect([])} disabled={!selected.length}>
          清除选择
        </button>
      </div>
      <ul className="al-rows">
        {shown.map((a) => {
          const st = state(a);
          const name = world.provinceById[a.province]?.name_zh ?? '?';
          const dest = a.path.length ? world.provinceById[a.path[a.path.length - 1]]?.name_zh : null;
          return (
            <li
              key={a.id}
              className={sel.has(a.id) ? 'on' : ''}
              onClick={(e) => {
                if (e.ctrlKey || e.shiftKey || e.metaKey) toggle(a.id);
                else {
                  props.onSelect([a.id]);
                  props.onFocus(a.province);
                }
              }}
            >
              <input type="checkbox" checked={sel.has(a.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(a.id)} aria-label={`选择${a.name}`} />
              <span className="al-main">
                <span className="al-name">{a.name}</span>
                <span className="al-where">
                  {dest ? `${name} → ${dest}` : name}
                  {frontOf.has(a.id) && <span className="tag">{frontOf.get(a.id)}</span>}
                </span>
              </span>
              <span className="al-side">
                <span className={`al-state ${st}`}>{a.retreating ? '撤退' : STATE_LABEL[st]}</span>
                <span className="mono">{a.units.length} 单位</span>
                <span className="a-bar">
                  <b style={{ width: `${Math.max(0, Math.min(1, a.str)) * 100}%`, background: '#5be37a' }} />
                </span>
              </span>
            </li>
          );
        })}
        {!shown.length && <li className="al-empty">没有符合条件的军团</li>}
      </ul>
      <p className="al-hint">地图上左键拖框选中多支军团，Shift 追加；右键下达移动；右键或中键拖动地图。</p>
    </aside>
  );
}

export type { Filter as ArmyFilter };
