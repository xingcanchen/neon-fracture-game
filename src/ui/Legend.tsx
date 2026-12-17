import type { MapMode } from '../render/MapRenderer';
import { DEV_COLORS, TERRAIN_COLORS, TERRAIN_NAMES } from '../render/palette';
import { DEV_TIERS } from '../sim/development';
import type { Terrain } from '../sim/types';
import type { World } from '../sim/world';

const DIP_DEFAULT: Record<string, string> = { ally: '#35e08a', nap: '#45c8ff', enemy: '#ff3b55', hostile: '#ff9a3c' };

export type DipKind = 'focus' | 'ally' | 'nap' | 'enemy' | 'hostile' | 'other' | 'dead';
export interface DipTint {
  kind: DipKind;
  color: string;
}
const DIP_ROWS: { kind: DipKind; label: string }[] = [
  { kind: 'ally', label: '盟友（互助条约）' },
  { kind: 'nap', label: '互不侵犯' },
  { kind: 'enemy', label: '交战中' },
  { kind: 'hostile', label: '敌人的盟友' },
];

export function Legend({
  world,
  mode,
  counts,
  dip,
  onFocus,
}: {
  world: World;
  mode: MapMode;
  counts: number[];
  dip?: { focus: number; tint: DipTint[]; player: number } | null;
  onFocus?: (i: number) => void;
}) {
  if (mode === 'diplomacy' && dip) {
    const f = world.factions[dip.focus];
    const of = (k: DipKind) => dip.tint.map((t, i) => (t.kind === k ? i : -1)).filter((i) => i >= 0);
    return (
      <aside className="legend panel wide">
        <h3>
          外交关系 · <span style={{ color: '#ffd24a' }}>{f?.name}</span>
        </h3>
        {DIP_ROWS.map((r) => {
          const list = of(r.kind);
          const color = list.length ? dip.tint[list[0]].color : DIP_DEFAULT[r.kind];
          return (
            <div key={r.kind} className="legend-row dip-row">
              <span className="chip" style={{ background: color }} />
              <span className="legend-name">{r.label}</span>
              <span className="dip-names">
                {list.length
                  ? list.map((i) => (
                      <button key={i} className="link" onClick={() => onFocus?.(i)}>
                        {world.factions[i].name}
                      </button>
                    ))
                  : '无'}
              </span>
            </div>
          );
        })}
        <div className="legend-note">
          点地图上的省份查看那个国家的同盟。{dip.focus === dip.player ? '其余国家按与你的关系着色：偏绿友好，偏红敌视。' : ''}
          {dip.player >= 0 && dip.focus !== dip.player && (
            <button className="link" onClick={() => onFocus?.(dip.player)}>
              回到我国
            </button>
          )}
        </div>
      </aside>
    );
  }
  if (mode === 'political') {
    return (
      <aside className="legend panel">
        <h3>势力</h3>
        {world.factions.map((f, i) => counts[i] > 0 && (
          <div key={f.id} className="legend-row">
            <span className="chip" style={{ background: f.color }} />
            <span className="legend-name">{f.name}</span>
            <span className="num">{counts[i]}</span>
          </div>
        ))}
      </aside>
    );
  }
  if (mode === 'terrain') {
    const tally = new Map<Terrain, number>();
    for (const p of world.map.provinces) tally.set(p.terrain, (tally.get(p.terrain) ?? 0) + 1);
    return (
      <aside className="legend panel">
        <h3>地形</h3>
        {(Object.keys(TERRAIN_NAMES) as Terrain[]).map((t) => (
          <div key={t} className="legend-row">
            <span className="chip" style={{ background: TERRAIN_COLORS[t] }} />
            <span className="legend-name">{TERRAIN_NAMES[t]}</span>
            <span className="num">{tally.get(t) ?? 0}</span>
          </div>
        ))}
      </aside>
    );
  }
  if (mode === 'development') {
    return (
      <aside className="legend panel wide">
        <h3>发展等级（夜景）</h3>
        {DEV_TIERS.map((t) => (
          <div key={t.min} className="legend-row tier">
            <span className="chip" style={{ background: DEV_COLORS[t.min] }} />
            <span className="tier-name">
              {t.min}+ {t.name}
            </span>
            <span className="tier-desc">{t.desc}</span>
          </div>
        ))}
        <div className="legend-note">建筑会叠加效果：工厂带来橙色烟雾，数据中心带来扫描网格，企业特许区显示企业色六边形。</div>
      </aside>
    );
  }
  return (
    <aside className="legend panel">
      <h3>行政区</h3>
      <div className="legend-note">旧时代的州与省界，仅供参考</div>
    </aside>
  );
}
