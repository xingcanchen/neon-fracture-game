// Generated art: unit portraits, faction flags, general portraits and region pictures.
// Any panel can open the viewer with showArt(); <ArtHost/> renders it.
import { useEffect, useState, type CSSProperties } from 'react';

export type ArtGroup = 'flags' | 'units' | 'generals' | 'regions';

export const artUrl = (group: ArtGroup, id: string) => `art/${group}/${id}.jpg`;

export interface ArtItem {
  group: ArtGroup;
  id: string;
  title: string;
  subtitle?: string;
  text?: string;
  /** a small flag shown next to the title */
  flag?: string;
  accent?: string;
}

let setter: ((a: ArtItem | null) => void) | null = null;
export function showArt(a: ArtItem) {
  setter?.(a);
}

/** An image that hides itself when the file is missing. */
export function ArtImg(props: { group: ArtGroup; id: string; className?: string; style?: CSSProperties; onClick?: () => void; title?: string }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [props.group, props.id]);
  if (bad) return null;
  return (
    <img
      className={props.className}
      style={props.style}
      src={artUrl(props.group, props.id)}
      alt=""
      title={props.title}
      draggable={false}
      onError={() => setBad(true)}
      onClick={props.onClick}
    />
  );
}

export function ArtHost() {
  const [item, setItem] = useState<ArtItem | null>(null);
  useEffect(() => {
    setter = setItem;
    return () => {
      setter = null;
    };
  }, []);
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.stopPropagation();
        setItem(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [item]);
  if (!item) return null;
  return (
    <div className="overlay art-overlay" onClick={() => setItem(null)}>
      <div className={`art-view panel art-${item.group}`} style={{ ['--accent' as string]: item.accent }} onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={() => setItem(null)} aria-label="关闭">
          ×
        </button>
        <div className="art-frame">
          <ArtImg group={item.group} id={item.id} />
        </div>
        <div className="art-caption">
          <div className="art-title">
            {item.flag && <ArtImg className="art-flag" group="flags" id={item.flag} />}
            {item.title}
          </div>
          {item.subtitle && <div className="art-sub">{item.subtitle}</div>}
          {item.text && <p>{item.text}</p>}
        </div>
      </div>
    </div>
  );
}
