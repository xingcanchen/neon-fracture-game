import { TERRAIN_NAMES } from '../render/palette';
import type { Landmark, LandmarkType } from '../sim/types';
import type { World } from '../sim/world';

export function Tooltip({ world, id, x, y }: { world: World; id: number; x: number; y: number }) {
  const p = world.provinceById[id];
  if (!p) return null;
  const o = world.owner[id];
  const f = o >= 0 ? world.factions[o] : null;
  return (
    <div className="tooltip panel" style={{ left: x + 16, top: y + 14 }}>
      <div className="tt-name">{p.name_zh ?? p.name_en}</div>
      <div className="tt-sub">
        {f && <span className="chip small" style={{ background: f.color }} />}
        {f?.name ?? '无主'} · {TERRAIN_NAMES[p.terrain]}
      </div>
    </div>
  );
}

const LANDMARK_KIND: Record<LandmarkType, string> = {
  ghost: '幽灵机房',
  dam: '水利设施',
  drowned: '淹没区',
  grayout: '灰冬遗迹',
  hq: '企业总部',
};

export function LandmarkTooltip({ world, landmark, x, y }: { world: World; landmark: Landmark; x: number; y: number }) {
  const corp = landmark.corp ? world.corps[world.corpIndex.get(landmark.corp)!] : null;
  const left = Math.min(x + 16, window.innerWidth - 300);
  return (
    <div className={`tooltip panel landmark lm-${landmark.type}`} style={{ left, top: y + 14 }}>
      <div className="lm-kind">{corp ? `${LANDMARK_KIND[landmark.type]} · ${corp.industry}` : LANDMARK_KIND[landmark.type]}</div>
      <div className="tt-name" style={corp ? { color: corp.color } : undefined}>
        {landmark.name}
      </div>
      <div className="lm-desc">{landmark.desc}</div>
    </div>
  );
}
