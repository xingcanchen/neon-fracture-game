import { useCallback, useEffect, useState } from 'react';
import type { FactionDef } from '../sim/types';
import type { SaveMeta } from '../sim/save';
import { DIFFICULTY } from '../sim/difficulty';
import { levelById } from '../sim/levels';
import { deleteSave, listSaves } from '../game/saves';
import { ArtImg } from './Art';

function savedAt(ms: number) {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Saves from IndexedDB; `version` bumps reload the list. */
export function useSaves(version = 0) {
  const [saves, setSaves] = useState<SaveMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    listSaves()
      .then((l) => {
        setSaves(l);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(reload, [reload, version]);
  return { saves, error, reload };
}

/** List of saves with load / overwrite / delete. Delete and overwrite ask once more inline. */
export function SaveList(props: {
  factions: FactionDef[];
  saves: SaveMeta[] | null;
  error: string | null;
  onLoad: (id: string) => void;
  onDeleted: () => void;
  /** in a match: overwrite this slot with the current game */
  onOverwrite?: (meta: SaveMeta) => void;
  empty?: string;
}) {
  const [confirm, setConfirm] = useState<{ id: string; what: 'delete' | 'overwrite' } | null>(null);
  if (props.error) return <div className="save-empty">存档读取失败：{props.error}</div>;
  if (!props.saves) return <div className="save-empty muted">正在读取存档…</div>;
  if (!props.saves.length) return <div className="save-empty muted">{props.empty ?? '还没有存档'}</div>;
  return (
    <ul className="save-list">
      {props.saves.map((m) => {
        const f = props.factions.find((x) => x.id === m.faction);
        const level = m.campaign ? levelById(m.campaign) : undefined;
        const asking = confirm?.id === m.id ? confirm.what : null;
        return (
          <li key={m.id} className="save-row" style={{ ['--accent' as string]: f?.color ?? '#888' }}>
            <ArtImg className="save-flag" group="flags" id={m.faction} />
            <div className="save-info">
              <div className="save-name">
                {m.name}
                {m.auto && <span className="tag">自动</span>}
                <span className={`tag diff-${m.difficulty}`}>{DIFFICULTY[m.difficulty]?.name ?? m.difficulty}</span>
              </div>
              <div className="save-sub muted mono">
                {f?.name ?? m.faction}
                {level ? ` · 战役：${level.name}` : ''} · {m.date} · 保存于 {savedAt(m.savedAt)}
              </div>
            </div>
            <div className="save-actions">
              {asking ? (
                <>
                  <span className="save-ask">{asking === 'delete' ? '确定删除？' : '覆盖这个存档？'}</span>
                  <button
                    className="danger"
                    onClick={async () => {
                      setConfirm(null);
                      if (asking === 'delete') {
                        await deleteSave(m.id);
                        props.onDeleted();
                      } else props.onOverwrite?.(m);
                    }}
                  >
                    确定
                  </button>
                  <button onClick={() => setConfirm(null)}>取消</button>
                </>
              ) : (
                <>
                  <button className="primary" onClick={() => props.onLoad(m.id)}>
                    读取
                  </button>
                  {props.onOverwrite && <button onClick={() => setConfirm({ id: m.id, what: 'overwrite' })}>覆盖</button>}
                  <button onClick={() => setConfirm({ id: m.id, what: 'delete' })}>删除</button>
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** In-game save panel: new save, overwrite, load, delete. */
export function SavePanel(props: {
  factions: FactionDef[];
  defaultName: string;
  onSave: (id: string | null, name: string) => Promise<void>;
  onLoad: (id: string) => void;
  onClose: () => void;
}) {
  const [version, setVersion] = useState(0);
  const { saves, error } = useSaves(version);
  const [name, setName] = useState(props.defaultName);
  const [busy, setBusy] = useState(false);
  const save = async (id: string | null, n: string) => {
    setBusy(true);
    try {
      await props.onSave(id, n);
    } finally {
      setBusy(false);
      setVersion((v) => v + 1);
    }
  };
  return (
    <div className="overlay save-overlay" onClick={props.onClose}>
      <div className="save-panel panel" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={props.onClose} aria-label="关闭">
          ×
        </button>
        <div className="save-title">存档</div>
        <div className="save-new">
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && save(null, name.trim())} />
          <button className="primary" disabled={busy || !name.trim()} onClick={() => save(null, name.trim())}>
            新建存档
          </button>
        </div>
        <div className="legend-note">F5 快速存档；每月 1 日自动存档。读取存档会结束当前这局。</div>
        <SaveList
          factions={props.factions}
          saves={saves}
          error={error}
          onLoad={props.onLoad}
          onDeleted={() => setVersion((v) => v + 1)}
          onOverwrite={(m) => save(m.id, m.name)}
        />
      </div>
    </div>
  );
}
