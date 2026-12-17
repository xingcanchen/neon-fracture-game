import { CyberButton } from './Cyber';
import { ArtImg, showArt } from './Art';
import { TERRAIN_NAMES } from '../render/palette';
import { DEV_MAX, devTier } from '../sim/development';
import { BUILDINGS, NB } from '../sim/defs';
import type { Snapshot } from '../sim/protocol';
import type { World } from '../sim/world';
import { fmt } from './format';

const COUNTRY: Record<string, string> = { US: '旧美国', CA: '加拿大', MX: '墨西哥' };

function Meter({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="meter">
      <span className="meter-label">{label}</span>
      <span className="meter-bar">
        {Array.from({ length: DEV_MAX }, (_, i) => {
          const fill = Math.max(0, Math.min(1, value - i));
          return (
            <i key={i}>
              {fill > 0 && <b style={{ width: `${fill * 100}%`, background: color, boxShadow: `0 0 6px ${color}` }} />}
            </i>
          );
        })}
      </span>
      <span className="num">{value.toFixed(1)}</span>
    </div>
  );
}

function effectLine(b: (typeof BUILDINGS)[number]): string {
  const parts: string[] = [];
  if (b.power > 0) parts.push(`+${b.power} 电`);
  if (b.water > 0) parts.push(`+${b.water} 水`);
  if (b.build) parts.push(`+${b.build} 建造力`);
  if (b.credits) parts.push(`+${b.credits} 信用点`);
  if (b.prod) parts.push(`+${b.prod} 工业值`);
  if (b.compute) parts.push(`+${b.compute} 算力`);
  if (b.power < 0) parts.push(`${b.power} 电`);
  return parts.join(' · ');
}

function Buildings(props: { snap: Snapshot; id: number; isMine: boolean; onBuild: (b: number) => void }) {
  const { snap, id, isMine } = props;
  const watched = snap.watched?.province === id ? snap.watched : null;
  const have = BUILDINGS.map((b) => snap.buildings[id * NB + b.index]);
  const queued = BUILDINGS.map((b) => snap.player?.queue.filter((q) => q.province === id && q.building === b.index).length ?? 0);
  return (
    <div className="bld-block">
      <h4>
        建筑
        {watched && (
          <span className="slots">
            槽位 {watched.used}/{watched.slots}
          </span>
        )}
      </h4>
      <div className="bld-have">
        {BUILDINGS.map((b, i) =>
          have[i] || queued[i] ? (
            <span key={b.id} className="bld-chip" title={b.desc}>
              {b.name}
              <b>×{have[i]}</b>
              {queued[i] > 0 && <em>+{queued[i]}</em>}
            </span>
          ) : null,
        )}
        {have.every((n) => !n) && <span className="muted">没有建筑</span>}
      </div>
      {watched && (
        <dl className="stats compact">
          <dt>人口</dt>
          <dd className="mono">{fmt(watched.pop * 1000)}</dd>
          <dt>旧电网</dt>
          <dd className="mono">{watched.grid > 0 ? `${watched.grid.toFixed(0)} 电` : '断电'}</dd>
          {watched.hydro > 0 && (
            <>
              <dt>水电</dt>
              <dd className="mono">{watched.hydro} 电</dd>
            </>
          )}
          <dt>天然水源</dt>
          <dd className="mono">{watched.water.toFixed(1)}</dd>
        </dl>
      )}
      {isMine && watched && (
        <div className="build-list">
          {BUILDINGS.map((b) => {
            const why = watched.blockers[b.index];
            return (
              <button
                key={b.id}
                className="build-btn"
                disabled={!!why}
                title={why ?? b.desc}
                onClick={() => props.onBuild(b.index)}
              >
                <span className="bb-name">
                  {b.name}
                  {!b.slot && <i className="tag">不占槽</i>}
                </span>
                <span className="bb-cost mono">
                  ¤{b.cost} · {b.days}天
                </span>
                <span className="bb-eff">{why ?? effectLine(b)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Military(props: {
  world: World;
  snap: Snapshot;
  id: number;
  player: number;
  onSelectArmy: (id: number) => void;
  onCyber: (op: string, target: number) => void;
}) {
  const { world, snap, id } = props;
  const watched = snap.watched?.province === id ? snap.watched : null;
  const ctrl0 = world.controller[id];
  const hostile = snap.player?.wars.some((w) => w.faction === ctrl0) && world.owner[id] !== props.player;
  const cyber = (
    <>
      {watched?.sabotage && (
        <div className="notice cyber">
          <b>设施瘫痪</b>
          <span>
            {BUILDINGS[watched.sabotage.building]?.name}停工，还有 {watched.sabotage.days} 天
          </span>
        </div>
      )}
      {watched && watched.jam > 0 && (
        <div className="notice cyber">
          <b>交通干扰</b>
          <span>控制方军团进出本省行军速度 −50%，还有 {watched.jam} 天</span>
        </div>
      )}
      {hostile && (
        <div className="a-actions">
          <CyberButton snap={snap} op="sabotage" victim={ctrl0} onRun={() => props.onCyber('sabotage', id)} />
          <CyberButton snap={snap} op="jam" victim={ctrl0} onRun={() => props.onCyber('jam', id)} />
        </div>
      )}
    </>
  );
  const armies = snap.armies.filter((a) => a.province === id);
  const battle = snap.battles.find((b) => b.province === id);
  const ctrl = world.controller[id];
  const owner = world.owner[id];
  const fname = (i: number) => world.factions[i]?.name ?? '?';
  if (!armies.length && !battle && ctrl === owner && !(watched && watched.occupation > 0)) {
    return watched ? (
      <div className="mil-block">
        <h4>军事</h4>
        <span className="muted">没有部队驻扎</span>
        {cyber}
      </div>
    ) : null;
  }
  return (
    <div className="mil-block">
      <h4>军事</h4>
      {ctrl !== owner && ctrl >= 0 && (
        <div className="notice occupied" style={{ borderColor: world.factions[ctrl].color }}>
          <b style={{ color: world.factions[ctrl].color }}>被{fname(ctrl)}占领</b>
          <span>占领期间这个省份不产出任何东西，也不能建造。和约决定它的归属。</span>
        </div>
      )}
      {watched && watched.occupation > 0 && watched.occupier >= 0 && (
        <div className="occ-progress">
          <span>
            {fname(watched.occupier)}
            {watched.occupier === owner ? '正在收复' : '正在占领'}
          </span>
          <span className="q-bar">
            <b style={{ width: `${Math.min(1, watched.occupation / watched.occupationDays) * 100}%`, background: world.factions[watched.occupier].color }} />
          </span>
          <span className="mono">
            {Math.floor(watched.occupation)}/{Math.round(watched.occupationDays)} 天
          </span>
        </div>
      )}
      {battle && (
        <div className="notice battle">
          <b>
            战斗：{fname(battle.attacker)} 进攻 {fname(battle.defender)}
          </b>
          <span className="mono">
            第 {snap.day - battle.start + 1} 天 · 进攻方损失 {Math.round(battle.lossA)} · 防守方损失 {Math.round(battle.lossD)}
          </span>
        </div>
      )}
      {cyber}
      <ul className="mil-armies">
        {armies.map((a) => (
          <li key={a.id} onClick={() => props.onSelectArmy(a.id)}>
            <span className="chip small" style={{ background: world.factions[a.owner].color }} />
            <span className="ma-name">{a.name}</span>
            <span className="mono">
              {a.units.length} 单位 · 兵力 {Math.round(a.str * 100)}%{a.battle && !a.engaged ? ' · 排队等待上场' : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ProvincePanel(props: {
  world: World;
  snap: Snapshot | null;
  player: number;
  id: number;
  boost: number;
  onClose: () => void;
  onSelect: (id: number) => void;
  onBuild: (building: number) => void;
  onSelectArmy: (id: number) => void;
  onCyber: (op: string, target: number) => void;
}) {
  const { world, id, boost, snap } = props;
  const p = world.provinceById[id];
  if (!p) return null;
  const o = world.owner[id];
  const f = o >= 0 ? world.factions[o] : null;
  const isCapital = o >= 0 && world.capital[o] === id;
  const clamp = (v: number) => Math.max(0, Math.min(DEV_MAX, v));
  const dev = clamp(world.dev[id] + boost);
  const ind = clamp(world.industry[id] + boost * 0.7);
  const dat = clamp(world.data[id] + boost * 0.8);
  const tier = devTier(dev);
  const corp = world.charter[id] >= 0 ? world.corps[world.charter[id]] : null;

  return (
    <aside className="province panel" style={{ ['--accent' as string]: f?.color ?? '#888' }}>
      <button className="close" onClick={props.onClose} aria-label="关闭">
        ×
      </button>
      <div className="prov-head">
        <div className="prov-name">
          {p.name_zh ?? p.name_en}
          {isCapital && <span className="tag capital">首都</span>}
        </div>
        <div className="prov-en">{p.name_en.toUpperCase()}</div>
      </div>
      {f && (
        <ArtImg
          className="prov-art"
          group="regions"
          id={f.id}
          title="查看大图"
          onClick={() => showArt({ group: 'regions', id: f.id, title: p.name_zh ?? p.name_en, subtitle: `${f.name} · ${f.name_en}`, text: f.desc, flag: f.id, accent: f.color })}
        />
      )}
      <div className="prov-owner">
        {f ? <ArtImg className="owner-flag" group="flags" id={f.id} /> : null}
        <span className="chip" style={{ background: f?.color }} />
        {f?.name ?? '无主之地'}
        {o === props.player && <span className="tag">本国</span>}
      </div>

      <div className="dev-block">
        <div className="dev-tier">
          <span className="dev-tier-name">{tier.name}</span>
          <span className="dev-tier-desc">{tier.desc}</span>
        </div>
        <Meter label="发展" value={dev} color="#38d6ff" />
        <Meter label="工业" value={ind} color="#ff8a3d" />
        <Meter label="数据" value={dat} color="#b98cff" />
      </div>

      {corp && (
        <div className="notice" style={{ borderColor: corp.color }}>
          <b style={{ color: corp.color }}>{corp.name}特许区</b>
          <span>{corp.industry}。产出的 30% 归企业，企业负责维护和驻军。</span>
        </div>
      )}
      {world.grayout[id] === 1 && (
        <div className="notice grayout">
          <b>灰冬断电带</b>
          <span>2039 年太阳风暴烧毁的电网尚未修复，没有旧电网供电，发展度 −3。研究「电网加固」可以修复。</span>
        </div>
      )}

      {snap && <Military world={world} snap={snap} id={id} player={props.player} onSelectArmy={props.onSelectArmy} onCyber={props.onCyber} />}
      {snap && <Buildings snap={snap} id={id} isMine={o === props.player} onBuild={props.onBuild} />}

      <dl className="stats">
        <dt>地形</dt>
        <dd>{TERRAIN_NAMES[p.terrain]}</dd>
        <dt>旧行政区</dt>
        <dd>
          {p.admin1_zh ?? p.admin1_en} · {COUNTRY[p.country]}
        </dd>
        <dt>面积</dt>
        <dd className="mono">{p.area_km2.toLocaleString()} km²</dd>
        <dt>沿海</dt>
        <dd>{p.ocean ? '海岸' : p.coastal ? '湖岸' : '内陆'}</dd>
        <dt>编号</dt>
        <dd className="mono">{p.key}</dd>
      </dl>
      <h4>相邻省份（{p.neighbors.length}）</h4>
      <ul className="neighbors">
        {p.neighbors.map(([nb, , river]) => {
          const q = world.provinceById[nb]!;
          const qo = world.owner[nb];
          const qf = qo >= 0 ? world.factions[qo] : null;
          return (
            <li key={nb} onClick={() => props.onSelect(nb)}>
              <span className="chip small" style={{ background: qf?.color }} />
              {q.name_zh ?? q.name_en}
              {river && <span className="river" title="边界为河流，进攻方 −20%">河</span>}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
