import { useState } from 'react';
import { CyberButton } from './Cyber';
import type { Command } from '../sim/engine';
import { UNITS } from '../sim/defs';
import { GENERALS, STYLE_NAMES } from '../sim/meta';
import { ArtImg, showArt } from './Art';
import type { ArmyView, Snapshot } from '../sim/protocol';
import type { World } from '../sim/world';

function Bar({ value, color }: { value: number; color: string }) {
  return (
    <span className="a-bar">
      <b style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color }} />
    </span>
  );
}

function status(world: World, a: ArmyView): string {
  const name = (pid: number) => world.provinceById[pid]?.name_zh ?? '?';
  if (a.retreating) return `撤退中 → ${name(a.path[a.path.length - 1] ?? a.province)}`;
  if (a.battle) return a.engaged ? `正在${name(a.province)}交战` : `在${name(a.province)}排队，等待上场`;
  if (a.path.length) return `行军 → ${name(a.path[a.path.length - 1])} · ${Math.ceil(a.eta)} 天`;
  return `驻扎于${name(a.province)}`;
}

/** Units grouped by type: count and average strength. */
function composition(a: ArmyView) {
  const groups = new Map<number, { n: number; str: number }>();
  for (const u of a.units) {
    const g = groups.get(u.type) ?? { n: 0, str: 0 };
    g.n++;
    g.str += u.str / UNITS[u.type].strength;
    groups.set(u.type, g);
  }
  return [...groups.entries()].sort((x, y) => y[1].n - x[1].n);
}

export function ArmyPanel(props: {
  world: World;
  snap: Snapshot;
  player: number;
  ids: number[];
  onClose: () => void;
  onSelectOnly: (id: number) => void;
  onFocus: (province: number) => void;
  onMerge: (ids: number[]) => void;
  onSplit: (id: number) => void;
  onStop: (id: number) => void;
  onCyber: (op: string, target: number) => void;
  onAssign: (army: number, general: number) => void;
  onCommand: (c: Command) => void;
  /** start or cancel drawing an offensive line for a front */
  onDraw: (front: number) => void;
  /** front whose line is being drawn, or null */
  drawing: number | null;
}) {
  const { world, snap, player } = props;
  const armies = props.ids.map((id) => snap.armies.find((a) => a.id === id)).filter((a): a is ArmyView => !!a);
  if (!armies.length) return null;
  const owner = armies[0].owner;
  const f = world.factions[owner];
  const mine = owner === player;
  const sameProvince = armies.every((a) => a.province === armies[0].province);
  const totalUnits = armies.reduce((n, a) => n + a.units.length, 0);
  const totalPower = armies.reduce((n, a) => n + a.power, 0);

  return (
    <aside className="army-panel panel" style={{ ['--accent' as string]: f.color }}>
      <button className="close" onClick={props.onClose} aria-label="关闭">
        ×
      </button>
      <div className="prov-head">
        <div className="prov-name">{armies.length === 1 ? armies[0].name : `${armies.length} 支军团`}</div>
        <div className="prov-owner">
          <span className="chip" style={{ background: f.color }} />
          {f.name}
          {mine && <span className="tag">本国</span>}
        </div>
      </div>
      <div className="a-sum mono">
        {totalUnits} 个单位 · 战力 {Math.round(totalPower)}
      </div>

      {mine && (
        <div className="a-actions">
          <button disabled={armies.length < 2 || !sameProvince} onClick={() => props.onMerge(armies.map((a) => a.id))} title="合并同一省份里的军团">
            合并
          </button>
          <button disabled={armies.length !== 1 || armies[0].units.length < 2} onClick={() => props.onSplit(armies[0].id)} title="把一半单位拆成新军团">
            拆分
          </button>
          <button disabled={!armies.some((a) => a.path.length && !a.retreating && !a.battle)} onClick={() => armies.forEach((a) => props.onStop(a.id))}>
            停止
          </button>
        </div>
      )}
      {mine && <div className="legend-note">右键点击省份下达行军命令，Shift+点击可多选军团。交战中右键相邻的己方省份可以撤出战斗。兵力归零的单位阵亡，不会回补。</div>}
      {!mine && armies.length === 1 && player >= 0 && (
        <div className="a-actions">
          <CyberButton snap={snap} op="intrusion" victim={owner} onRun={() => props.onCyber('intrusion', armies[0].id)} />
        </div>
      )}

      {mine && <FrontBox world={world} snap={snap} armies={armies} onCommand={props.onCommand} onDraw={props.onDraw} drawing={props.drawing} />}

      {mine && armies.length === 1 && <GeneralSlot army={armies[0]} snap={snap} onAssign={props.onAssign} />}

      <ul className="a-list">
        {armies.map((a) => (
          <li key={a.id} className={a.battle ? 'battle' : a.retreating ? 'retreat' : ''}>
            <div className="a-head" onClick={() => (armies.length > 1 ? props.onSelectOnly(a.id) : props.onFocus(a.province))}>
              <span className="a-name">
                {a.name}
                {snap.player?.fronts.some((f) => f.armies.includes(a.id)) && <span className="tag front-tag">前线</span>}
              </span>
              <span className="a-width mono" title="战斗宽度（上限 24）">
                宽 {a.width}
              </span>
            </div>
            <div className="a-status">{status(world, a)}</div>
            <div className="a-meters">
              <span>兵力</span>
              <Bar value={a.str} color="#5be37a" />
              <span className="mono">{Math.round(a.str * 100)}%</span>
            </div>
            <div className="a-units">
              {composition(a).map(([type, g]) => (
                <span
                  key={type}
                  className="bld-chip unit-chip"
                  title={`${UNITS[type].desc}（点击查看）`}
                  onClick={() => showArt({ group: 'units', id: UNITS[type].id, title: UNITS[type].name, text: UNITS[type].desc, accent: f.color })}
                >
                  <ArtImg className="unit-thumb" group="units" id={UNITS[type].id} />
                  {UNITS[type].name}
                  <b>×{g.n}</b>
                  {g.str / g.n < 0.95 && <em>{Math.round((g.str / g.n) * 100)}%</em>}
                </span>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </aside>
  );
}

function GeneralSlot(props: { army: ArmyView; snap: Snapshot; onAssign: (army: number, general: number) => void }) {
  const gens = props.snap.player?.generals ?? [];
  if (!gens.length) return null;
  const cur = gens.find((g) => g.army === props.army.id);
  const def = cur ? GENERALS[cur.general] : null;
  const name = (pid: number) => props.snap.armies.find((a) => a.id === pid)?.name;
  return (
    <div className="g-slot">
      <div
        className="g-portrait"
        onClick={() => def && showArt({ group: 'generals', id: def.id, title: def.name, subtitle: `${def.name_en} · ${STYLE_NAMES[def.style]}型 · ${cur!.level} 级`, text: def.bio })}
      >
        {def ? <ArtImg group="generals" id={def.id} /> : <span className="muted">无</span>}
      </div>
      <div className="g-info">
        <div className="g-name">
          {def ? def.name : '没有指挥官'}
          {cur && <span className="mono g-stars">{'★'.repeat(cur.level)}</span>}
        </div>
        {cur ? (
          <div className="mono g-bonus">
            攻击 +{Math.round(cur.atk * 100)}% · 承伤 -{Math.round((1 - 1 / (1 + cur.def)) * 100)}%
          </div>
        ) : (
          <div className="muted g-bonus">指派将领后，军团获得攻防加成</div>
        )}
        <select
          value={cur?.general ?? -1}
          onChange={(e) => props.onAssign(props.army.id, Number(e.target.value))}
        >
          <option value={-1}>— 不指派 —</option>
          {gens.map((g) => {
            const d = GENERALS[g.general];
            const where = g.army >= 0 && g.army !== props.army.id ? `（在${name(g.army) ?? '其他军团'}）` : '';
            return (
              <option key={g.general} value={g.general} disabled={g.wounded > 0}>
                {d.name} · {STYLE_NAMES[d.style]} {g.level} 级{g.wounded > 0 ? `（负伤 ${g.wounded} 天）` : where}
              </option>
            );
          })}
        </select>
      </div>
    </div>
  );
}

function FrontBox(props: {
  world: World;
  snap: Snapshot;
  armies: ArmyView[];
  onCommand: (c: Command) => void;
  onDraw: (front: number) => void;
  drawing: number | null;
}) {
  const { world, snap, armies } = props;
  const pv = snap.player;
  if (!pv) return null;
  const ids = armies.map((a) => a.id);
  const front = pv.fronts.find((f) => ids.some((id) => f.armies.includes(id)));
  if (!front) return <FrontCreate world={world} snap={snap} ids={ids} onCommand={props.onCommand} />;
  const name = (pid: number) => world.provinceById[pid]?.name_zh ?? world.provinceById[pid]?.name_en ?? '?';
  const atWar = pv.wars.some((w) => w.faction === front.enemy);
  const enemy = world.factions[front.enemy];
  const drawing = props.drawing === front.id;
  const outside = ids.filter((id) => !front.armies.includes(id));
  return (
    <div className={`front-box ${front.attacking ? 'attacking' : ''}`}>
      <div className="front-head">
        <span className="chip" style={{ background: enemy.color }} />
        前线 · 对{enemy.name}
        <span className="muted mono">
          {front.armies.length} 支军团 · {front.border.length} 个边境省
        </span>
      </div>
      <div className="front-state">
        {front.attacking
          ? `进攻中 → ${front.next >= 0 ? name(front.next) : '…'}`
          : front.targets.length
            ? `进攻线 ${front.targets.length} 个省份，${atWar ? '等待命令' : '和平时期只驻守'}`
            : '驻守边境'}
      </div>
      <div className="a-actions">
        <button className={drawing ? 'active' : ''} onClick={() => props.onDraw(front.id)} title="按住左键从己方边境拖进敌方，松开完成，Esc 取消">
          {drawing ? '取消画线' : front.targets.length ? '重画进攻线' : '画进攻线'}
        </button>
        <button
          disabled={!front.targets.length || (!front.attacking && !atWar)}
          title={atWar ? '' : '和对方不在战争状态'}
          onClick={() => props.onCommand({ type: 'setFrontAttack', front: front.id, on: !front.attacking })}
        >
          {front.attacking ? '停止进攻' : '开始进攻'}
        </button>
        <button disabled={!front.targets.length} onClick={() => props.onCommand({ type: 'setFrontTargets', front: front.id, targets: [] })}>
          清除进攻线
        </button>
      </div>
      <div className="a-actions">
        {outside.length > 0 && (
          <button onClick={() => props.onCommand({ type: 'createFront', armies: outside, enemy: front.enemy })}>编入此前线</button>
        )}
        <button onClick={() => props.onCommand({ type: 'leaveFront', armies: ids })}>退出前线</button>
        <button onClick={() => props.onCommand({ type: 'deleteFront', front: front.id })}>解散前线</button>
      </div>
      <div className="legend-note">前线军团自动分到边境各省驻守。画好进攻线后点「开始进攻」，最强的 3 支军团逐省推进，其余继续驻守。右键给军团下令会让它退出前线。</div>
    </div>
  );
}

function FrontCreate(props: { world: World; snap: Snapshot; ids: number[]; onCommand: (c: Command) => void }) {
  const { world, snap } = props;
  const me = snap.player!.faction;
  const wars = new Set(snap.player!.wars.map((w) => w.faction));
  const near = new Set<number>();
  for (const p of world.map.provinces) {
    if (world.controller[p.id] !== me) continue;
    for (const [q] of p.neighbors) {
      const c = world.controller[q];
      if (c >= 0 && c !== me) near.add(c);
    }
  }
  const opts = [...near].sort((a, b) => Number(wars.has(b)) - Number(wars.has(a)) || a - b);
  const [pick, setPick] = useState<number>(-1);
  if (!opts.length) return null;
  const enemy = opts.includes(pick) ? pick : opts[0];
  return (
    <div className="front-box">
      <div className="front-head">划线指挥</div>
      <div className="a-actions front-create">
        <select value={enemy} onChange={(e) => setPick(Number(e.target.value))}>
          {opts.map((f) => (
            <option key={f} value={f}>
              对{world.factions[f].name}
              {wars.has(f) ? '（交战）' : ''}
            </option>
          ))}
        </select>
        <button onClick={() => props.onCommand({ type: 'createFront', armies: props.ids, enemy })}>建立前线</button>
      </div>
    </div>
  );
}
