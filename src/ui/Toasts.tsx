import type { GameEventKind } from '../sim/state';

export interface Toast {
  id: number;
  kind: GameEventKind | 'error';
  text: string;
  date: string;
  province?: number;
}

const ICON: Record<Toast['kind'], string> = {
  built: '▲', researched: '◎', shortage: '!', info: 'i', error: '✕', war: '⚔', battle: '✦', occupied: '⚑', unit: '♟', peace: '◇', defeat: '☠', campaign: '★', diplomacy: '✉', corp: '¤', cyber: '⌁', focus: '◆', event: '❖',
};

export function Toasts({ toasts, onClick }: { toasts: Toast[]; onClick: (t: Toast) => void }) {
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast panel t-${t.kind}`} onClick={() => onClick(t)}>
          <span className="t-icon">{ICON[t.kind]}</span>
          <span className="t-text">{t.text}</span>
          <span className="t-date mono">{t.date.slice(5)}</span>
        </div>
      ))}
    </div>
  );
}
