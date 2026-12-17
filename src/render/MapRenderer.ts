import { Application, Assets, Container, Geometry, Graphics, Mesh, Shader, Text, Texture, type TextureSource } from 'pixi.js';
import type { Landmark, Terrain } from '../sim/types';
import type { World } from '../sim/world';
import { NO_CORP, NO_OWNER } from '../sim/world';
import { lonLatToPx } from '../sim/geo';
import { DEV_MAX } from '../sim/development';
import { UNITS } from '../sim/defs';
import { mapFragment, mapVertex } from './shaders';
import { DEV_COLORS, TERRAIN_COLORS } from './palette';
import type { ArmyView, FrontView } from '../sim/protocol';
import type { Battle } from '../sim/state';

export type MapMode = 'political' | 'terrain' | 'development' | 'admin1' | 'diplomacy';

export interface MapEvents {
  onHover?: (id: number | null) => void;
  onSelect?: (id: number | null) => void;
  onLandmarkHover?: (l: Landmark | null) => void;
  /** left click on an army counter; shift adds to the selection */
  onArmyClick?: (id: number, additive: boolean) => void;
  /** right click on a province (no drag) */
  onRightClick?: (id: number) => void;
  /** left drag: own armies inside the box; shift adds to the selection */
  onBoxSelect?: (ids: number[], additive: boolean) => void;
}

interface ArmySprite {
  id: number;
  c: Container;
  box: Graphics;
  text: Text;
  key: string;
  x: number;
  y: number;
  /** screen-pixel offset below the anchor, for stacking */
  dy: number;
}

const COUNTER_W = 60;
const COUNTER_H = 22;
/** vertical gap between stacked counters */
const COUNTER_STEP = 30;

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 10;
const DRAG_THRESHOLD = 4;
const PAL_W = 256;
const LANDMARK_HIT_PX = 11;

const TERRAIN_CODE: Record<Terrain, number> = { plains: 0, hills: 1, mountain: 2, forest: 3, desert: 4, urban: 5, flood: 6 };

/** Per-mode look: how dark the land is and how strong the lights layer is. */
const MODE_STYLE: Record<MapMode, { night: number; lights: number }> = {
  political: { night: 0.3, lights: 0.6 },
  terrain: { night: 0.1, lights: 0.4 },
  development: { night: 1.0, lights: 1.0 },
  admin1: { night: 0.3, lights: 0.5 },
  diplomacy: { night: 0.25, lights: 0.3 },
};

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

async function loadIdBuffer(url: string, w: number, h: number): Promise<Uint16Array> {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  const data = ctx.getImageData(0, 0, w, h).data;
  const ids = new Uint16Array(w * h);
  for (let i = 0, j = 0; i < ids.length; i++, j += 4) ids[i] = data[j] | (data[j + 1] << 8);
  return ids;
}

/** A small RGBA lookup texture backed by a canvas, indexed by province id. */
class Palette {
  readonly texture: Texture;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly img: ImageData;

  constructor(readonly rows: number) {
    const canvas = document.createElement('canvas');
    canvas.width = PAL_W;
    canvas.height = rows;
    this.ctx = canvas.getContext('2d')!;
    this.img = this.ctx.createImageData(PAL_W, rows);
    this.texture = Texture.from(canvas);
    this.texture.source.scaleMode = 'nearest';
  }

  set(id: number, r: number, g: number, b: number) {
    const o = id * 4;
    this.img.data[o] = r;
    this.img.data[o + 1] = g;
    this.img.data[o + 2] = b;
    this.img.data[o + 3] = 255;
  }

  commit() {
    this.ctx.putImageData(this.img, 0, 0);
    this.texture.source.update();
  }
}

interface LandmarkSprite {
  landmark: Landmark;
  x: number;
  y: number;
  g: Graphics;
}

export class MapRenderer {
  readonly app: Application;
  private readonly camera = new Container();
  private readonly labels = new Container();
  private readonly markers = new Container();
  private mesh!: Mesh<Geometry, Shader>;
  private ids!: Uint16Array;
  private colors!: Palette;
  private owners!: Palette;
  private info!: Palette;
  private corp!: Palette;
  private flags!: Palette;
  private ctrl!: Palette;
  private readonly paths = new Graphics();
  private readonly frontLayer = new Graphics();
  private readonly drawLayer = new Graphics();
  /** box-select rectangle, in screen space */
  private readonly boxLayer = new Graphics();
  private fronts: FrontView[] = [];
  private activeFront = -1;
  /** border pixels between two provinces, key = min * 65536 + max (flat x,y list) */
  private edgePts: Map<number, number[]> | null = null;
  private edgeStrokes = new Map<number, number[][]>();
  /** called with the provinces a drawn line crossed; null = not drawing */
  private drawCb: ((provinces: number[]) => void) | null = null;
  private drawing: { pts: number[]; provinces: number[]; sx: number; sy: number } | null = null;
  private readonly armyLayer = new Container();
  private readonly battleLayer = new Container();
  private armySprites = new Map<number, ArmySprite>();
  private battleSprites: { g: Graphics; x: number; y: number }[] = [];
  private armies: ArmyView[] = [];
  private selectedArmies = new Set<number>();
  private player = -1;
  private labelTexts: { text: Text; r: number }[] = [];
  private landmarkSprites: LandmarkSprite[] = [];
  private hover = -1;
  private hoverLandmark: Landmark | null = null;
  private selected = -1;
  private mode: MapMode = 'political';
  /** per faction color for the diplomacy mode, set by the UI */
  private dipColors: string[] = [];
  private destroyed = false;

  private constructor(
    private readonly host: HTMLElement,
    private readonly world: World,
    private readonly events: MapEvents,
  ) {
    this.app = new Application();
  }

  static async create(host: HTMLElement, world: World, events: MapEvents = {}): Promise<MapRenderer> {
    const r = new MapRenderer(host, world, events);
    await r.init();
    return r;
  }

  private get uniforms() {
    return this.mesh.shader!.resources.mapUniforms.uniforms as Record<string, number | number[]>;
  }

  private async init() {
    const { width: W, height: H } = this.world.map;
    await this.app.init({
      resizeTo: this.host,
      background: '#04070d',
      antialias: true,
      preference: 'webgl',
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
    });
    if (this.destroyed) return;
    this.host.appendChild(this.app.canvas);

    const [idTex, relief, culture, ids] = await Promise.all([
      Assets.load<Texture>({ src: 'map/provinces.png', data: { scaleMode: 'nearest', autoGenerateMipmaps: false } }),
      Assets.load<Texture>({ src: 'map/relief.jpg', data: { scaleMode: 'linear', autoGenerateMipmaps: true } }),
      Assets.load<Texture>({ src: 'map/culture.png', data: { scaleMode: 'linear', autoGenerateMipmaps: true } }),
      loadIdBuffer('map/provinces.png', W, H),
    ]);
    this.ids = ids;
    idTex.source.scaleMode = 'nearest';

    const rows = Math.ceil((this.world.provinceById.length + 1) / PAL_W);
    this.colors = new Palette(rows);
    this.owners = new Palette(rows);
    this.info = new Palette(rows);
    this.corp = new Palette(rows);
    this.flags = new Palette(rows);
    this.ctrl = new Palette(rows);

    const geometry = new Geometry({
      attributes: {
        aPosition: [0, 0, W, 0, W, H, 0, H],
        aUV: [0, 0, 1, 0, 1, 1, 0, 1],
      },
      indexBuffer: [0, 1, 2, 0, 2, 3],
    });
    const shader = Shader.from({
      gl: { vertex: mapVertex, fragment: mapFragment },
      resources: {
        uIds: idTex.source as TextureSource,
        uRelief: relief.source as TextureSource,
        uCulture: culture.source as TextureSource,
        uColors: this.colors.texture.source,
        uOwners: this.owners.texture.source,
        uInfo: this.info.texture.source,
        uCorp: this.corp.texture.source,
        uFlags: this.flags.texture.source,
        uCtrl: this.ctrl.texture.source,
        mapUniforms: {
          uTexSize: { value: [W, H], type: 'vec2<f32>' },
          uZoom: { value: 1, type: 'f32' },
          uHover: { value: -1, type: 'f32' },
          uSelected: { value: -1, type: 'f32' },
          uTime: { value: 0, type: 'f32' },
          uPalRows: { value: rows, type: 'f32' },
          uDevBoost: { value: 0, type: 'f32' },
          uNight: { value: 0.3, type: 'f32' },
          uLights: { value: 0.75, type: 'f32' },
        },
      },
    });
    this.mesh = new Mesh({ geometry, shader });
    this.paths.eventMode = 'none';
    this.frontLayer.eventMode = 'none';
    this.drawLayer.eventMode = 'none';
    this.armyLayer.eventMode = 'none';
    this.battleLayer.eventMode = 'none';
    this.camera.addChild(this.mesh, this.labels, this.markers, this.frontLayer, this.paths, this.battleLayer, this.armyLayer, this.drawLayer);
    this.app.stage.addChild(this.camera);
    this.app.stage.addChild(this.boxLayer);

    this.buildLabels();
    this.buildLandmarks();
    this.refreshOwners();
    this.refreshControl();
    this.refreshDevelopment();
    this.refreshStatic();
    this.setMode(this.mode);
    this.fit();
    this.bindInput();

    this.app.ticker.add((t) => {
      const time = (this.uniforms.uTime as number) + t.deltaMS / 1000;
      this.uniforms.uTime = time;
      this.animateLandmarks(time);
      for (const b of this.battleSprites) b.g.alpha = 0.6 + 0.4 * Math.abs(Math.sin(time * 4 + b.x));
    });
  }

  destroy() {
    this.destroyed = true;
    try {
      this.app.destroy(true, { children: true });
    } catch {
      /* init may not have finished */
    }
  }

  // ------------------------------------------------------------ palettes

  refreshOwners() {
    for (const p of this.world.map.provinces) {
      const o = this.world.owner[p.id];
      const [r, g, b] = o === NO_OWNER ? [90, 90, 90] : hexToRgb(this.world.factions[o].color);
      this.owners.set(p.id, r, g, b);
    }
    this.owners.commit();
  }

  /** Occupation stripes: provinces held by someone other than their owner. */
  refreshControl() {
    const w = this.world;
    for (const p of w.map.provinces) {
      const c = w.controller[p.id];
      const [r, g, b] = c >= 0 && c !== w.owner[p.id] ? hexToRgb(w.factions[c].color) : [0, 0, 0];
      this.ctrl.set(p.id, r, g, b);
    }
    this.ctrl.commit();
  }

  /** Push development / industry / data levels to the GPU. Call after the simulation changes them. */
  refreshDevelopment() {
    const w = this.world;
    for (const p of w.map.provinces) this.info.set(p.id, w.dev[p.id] * 25, w.industry[p.id] * 25, w.data[p.id] * 25);
    this.info.commit();
    if (this.mode === 'development') this.setMode('development');
  }

  /** Charters, terrain, grayout. */
  refreshStatic() {
    const w = this.world;
    for (const p of w.map.provinces) {
      const c = w.charter[p.id];
      const [r, g, b] = c === NO_CORP ? [0, 0, 0] : hexToRgb(w.corps[c].color);
      this.corp.set(p.id, r, g, b);
      this.flags.set(p.id, TERRAIN_CODE[p.terrain] * 30, w.grayout[p.id] ? 255 : 0, 0);
    }
    this.corp.commit();
    this.flags.commit();
  }

  setMode(mode: MapMode) {
    this.mode = mode;
    const { world } = this;
    const boost = this.uniforms.uDevBoost as number;
    const admin1Colors = new Map<string, [number, number, number]>();
    for (const p of world.map.provinces) {
      let c: [number, number, number];
      if (mode === 'political') {
        const o = world.owner[p.id];
        c = o === NO_OWNER ? [90, 90, 90] : hexToRgb(world.factions[o].color);
      } else if (mode === 'terrain') {
        c = hexToRgb(TERRAIN_COLORS[p.terrain]);
      } else if (mode === 'development') {
        const d = Math.min(DEV_MAX, Math.round(world.dev[p.id] + boost));
        c = hexToRgb(DEV_COLORS[d]);
      } else if (mode === 'diplomacy') {
        const o = world.owner[p.id];
        c = o === NO_OWNER || !this.dipColors[o] ? [60, 60, 60] : hexToRgb(this.dipColors[o]);
      } else {
        if (!admin1Colors.has(p.admin1)) {
          const h = (admin1Colors.size * 137.508) % 360;
          admin1Colors.set(p.admin1, hslToRgb(h, 0.45, 0.55));
        }
        c = admin1Colors.get(p.admin1)!;
      }
      this.colors.set(p.id, c[0], c[1], c[2]);
    }
    this.colors.commit();
    this.uniforms.uNight = MODE_STYLE[mode].night;
    this.uniforms.uLights = MODE_STYLE[mode].lights;
  }

  /** Diplomacy mode: one color per faction (focus, allies, enemies...). */
  setFactionTint(colors: string[]) {
    this.dipColors = colors;
    if (this.mode === 'diplomacy') this.setMode('diplomacy');
  }

  /** Debug: preview what the map looks like N development levels from now. */
  setDevBoost(levels: number) {
    this.uniforms.uDevBoost = levels;
    if (this.mode === 'development') this.setMode('development');
  }

  setSelected(id: number | null) {
    this.selected = id ?? -1;
    this.uniforms.uSelected = this.selected;
  }

  focusProvince(id: number) {
    const p = this.world.provinceById[id];
    if (!p) return;
    const z = Math.max(this.camera.scale.x, 0.9);
    this.camera.scale.set(z);
    this.camera.position.set(this.app.screen.width / 2 - p.label[0] * z, this.app.screen.height / 2 - p.label[1] * z);
    this.onCameraChanged();
  }

  // ------------------------------------------------------------ armies

  private anchor(pid: number): [number, number] {
    const p = this.world.provinceById[pid];
    return p ? [p.label[0], p.label[1]] : [0, 0];
  }

  private armyPos(a: ArmyView): [number, number] {
    const [x0, y0] = this.anchor(a.province);
    if (!a.path.length || a.t <= 0) return [x0, y0];
    const [x1, y1] = this.anchor(a.path[0]);
    return [x0 + (x1 - x0) * a.t, y0 + (y1 - y0) * a.t];
  }

  /** Update army counters, march routes and battle markers from a snapshot. */
  setArmies(armies: ArmyView[], battles: Battle[], player: number, enemies: Set<number>, selected: Set<number>) {
    this.armies = armies;
    this.player = player;
    this.selectedArmies = selected;
    const z = this.camera.scale.x;
    const seen = new Set<number>();
    const stacks = new Map<string, number>();
    // own armies first, so they sit right under the label
    const order = [...armies].sort((a, b) => Number(b.owner === player) - Number(a.owner === player) || a.id - b.id);
    for (const a of order) {
      seen.add(a.id);
      const [x, y] = this.armyPos(a);
      const moving = a.path.length > 0 && a.t > 0.04;
      const sk = moving ? `${a.province}>${a.path[0]}` : `${a.province}`;
      const idx = stacks.get(sk) ?? 0;
      stacks.set(sk, idx + 1);
      let sp = this.armySprites.get(a.id);
      if (!sp) {
        const c = new Container();
        const box = new Graphics();
        const text = new Text({
          text: '',
          style: { fontFamily: 'Consolas, "Cascadia Mono", monospace', fontSize: 14, fontWeight: '700', fill: '#e9f3ff' },
          resolution: Math.max(2, window.devicePixelRatio || 1),
          anchor: 0.5,
        });
        c.addChild(box, text);
        this.armyLayer.addChild(c);
        sp = { id: a.id, c, box, text, key: '', x, y, dy: 0 };
        this.armySprites.set(a.id, sp);
      }
      sp.x = x;
      sp.y = y;
      sp.dy = 17 + idx * COUNTER_STEP;
      sp.c.position.set(x, y);
      sp.c.scale.set(1 / z);
      sp.box.y = sp.dy;
      sp.text.position.set(12, sp.dy);
      sp.c.alpha = a.retreating ? 0.55 : 1;
      const sel = selected.has(a.id);
      const enemy = enemies.has(a.owner);
      const key = `${mainType(a)}|${a.owner}|${a.units.length}|${Math.round(a.str * 20)}|${sel}|${enemy}|${a.battle}`;
      if (key !== sp.key) {
        sp.key = key;
        sp.text.text = String(a.units.length);
        drawCounter(sp.box, a, parseInt(this.world.factions[a.owner].color.slice(1), 16), sel, enemy, a.owner === player);
      }
    }
    for (const [id, sp] of this.armySprites) {
      if (seen.has(id)) continue;
      sp.c.destroy({ children: true });
      this.armySprites.delete(id);
    }
    for (const id of selected) {
      const sp = this.armySprites.get(id);
      if (sp) this.armyLayer.setChildIndex(sp.c, this.armyLayer.children.length - 1);
    }

    for (const b of this.battleSprites) b.g.destroy();
    this.battleSprites = [];
    for (const b of battles) {
      const [x, y] = this.anchor(b.province);
      const g = new Graphics();
      g.circle(0, 0, 9).fill({ color: 0x1a0306, alpha: 0.85 }).stroke({ width: 1.5, color: 0xff3b4e });
      g.moveTo(-5, -5).lineTo(5, 5).moveTo(5, -5).lineTo(-5, 5).stroke({ width: 2, color: 0xffd0d5 });
      g.position.set(x, y);
      g.pivot.set(0, 16);
      g.scale.set(1 / z);
      this.battleLayer.addChild(g);
      this.battleSprites.push({ g, x, y });
    }
    this.drawPaths();
  }

  private drawPaths() {
    const g = this.paths;
    g.clear();
    const z = this.camera.scale.x;
    for (const a of this.armies) {
      if (!a.path.length || a.owner !== this.player) continue;
      const sel = this.selectedArmies.has(a.id);
      const color = a.retreating ? 0xff6a6a : 0x7cf0ff;
      let [x, y] = this.armyPos(a);
      g.moveTo(x, y);
      for (const pid of a.path) {
        [x, y] = this.anchor(pid);
        g.lineTo(x, y);
      }
      g.stroke({ width: (sel ? 2.4 : 1.4) / z, color, alpha: sel ? 0.95 : 0.35 });
      if (!sel) continue;
      for (const pid of a.path) {
        const [px, py] = this.anchor(pid);
        g.circle(px, py, 3 / z).fill({ color, alpha: 0.9 });
      }
      const n = a.path.length;
      const [ex, ey] = this.anchor(a.path[n - 1]);
      const [sx, sy] = n > 1 ? this.anchor(a.path[n - 2]) : this.armyPos(a);
      const ang = Math.atan2(ey - sy, ex - sx);
      const L = 10 / z;
      g.poly([
        ex, ey,
        ex - Math.cos(ang - 0.45) * L, ey - Math.sin(ang - 0.45) * L,
        ex - Math.cos(ang + 0.45) * L, ey - Math.sin(ang + 0.45) * L,
      ]).fill({ color, alpha: 0.95 });
    }
  }

  // ------------------------------------------------------------ fronts

  /** Player fronts and the one to highlight (front of the selected army). */
  setFronts(fronts: FrontView[], active: number) {
    this.fronts = fronts;
    this.activeFront = active;
    this.drawFronts();
  }

  /** Left-drag draws a line instead of panning; the callback gets the provinces crossed, in order. */
  setDrawMode(cb: ((provinces: number[]) => void) | null) {
    this.drawCb = cb;
    this.drawing = null;
    this.drawLayer.clear();
    this.app.canvas.style.cursor = cb ? 'crosshair' : '';
  }

  private buildEdges() {
    const { width: W, height: H } = this.world.map;
    const ids = this.ids;
    const m = new Map<number, number[]>();
    const add = (a: number, b: number, x: number, y: number) => {
      if (a < 2 || b < 2 || a === b) return;
      const key = a < b ? a * 65536 + b : b * 65536 + a;
      let l = m.get(key);
      if (!l) m.set(key, (l = []));
      l.push(x, y);
    };
    for (let y = 0; y < H - 1; y++) {
      for (let x = 0; x < W - 1; x++) {
        const i = y * W + x;
        const a = ids[i];
        if (ids[i + 1] !== a) add(a, ids[i + 1], x + 1, y + 0.5);
        if (ids[i + W] !== a) add(a, ids[i + W], x + 0.5, y + 1);
      }
    }
    this.edgePts = m;
  }

  /** The shared border of two provinces as polylines in map pixels. */
  private borderStrokes(a: number, b: number): number[][] {
    if (!this.edgePts) this.buildEdges();
    const key = a < b ? a * 65536 + b : b * 65536 + a;
    const cached = this.edgeStrokes.get(key);
    if (cached) return cached;
    const strokes = chainPoints(this.edgePts!.get(key) ?? []);
    this.edgeStrokes.set(key, strokes);
    return strokes;
  }

  private traceFront(g: Graphics, f: FrontView): boolean {
    const w = this.world;
    let any = false;
    for (const p of f.border) {
      for (const [q] of w.provinceById[p]!.neighbors) {
        if (w.controller[q] !== f.enemy) continue;
        for (const st of this.borderStrokes(p, q)) {
          g.moveTo(st[0], st[1]);
          for (let i = 2; i < st.length; i += 2) g.lineTo(st[i], st[i + 1]);
          any = true;
        }
      }
    }
    return any;
  }

  private drawFronts() {
    const g = this.frontLayer;
    g.clear();
    const z = this.camera.scale.x;
    for (const f of this.fronts) {
      const active = f.id === this.activeFront;
      const color = f.attacking ? 0xff9a3c : 0x38e8ff;
      if (this.traceFront(g, f)) {
        g.stroke({ width: (active ? 7 : 5) / z, color: 0x02050a, alpha: 0.7, cap: 'round', join: 'round' });
        this.traceFront(g, f);
        g.stroke({ width: (active ? 4 : 2.6) / z, color, alpha: active ? 1 : 0.8, cap: 'round', join: 'round' });
      }
      if (f.targets.length) this.drawOffensive(g, f, active);
    }
  }

  /** Offensive arrow from the nearest border province through the targets. */
  private drawOffensive(g: Graphics, f: FrontView, active: boolean) {
    const z = this.camera.scale.x;
    const w = this.world;
    const pts: [number, number][] = [];
    const [fx, fy] = this.anchor(f.targets[0]);
    let start = -1, best = Infinity;
    for (const p of f.border) {
      const [x, y] = this.anchor(p);
      const d = Math.hypot(x - fx, y - fy);
      if (d < best) (best = d), (start = p);
    }
    if (start >= 0 && start !== f.targets[0]) pts.push(this.anchor(start));
    for (const t of f.targets) pts.push(this.anchor(t));
    if (pts.length < 2) pts.unshift([fx - 20, fy]);
    // red-orange with a dark outline, so it reads over any faction colour
    const color = f.attacking ? 0xff4d2e : 0xff8a3c;
    const alpha = active ? 1 : 0.65;
    const [ex, ey] = pts[pts.length - 1];
    const [px, py] = pts[pts.length - 2];
    const ang = Math.atan2(ey - py, ex - px);
    const L = 18 / z;
    const shaft = () => {
      g.moveTo(pts[0][0], pts[0][1]);
      for (const [x, y] of pts.slice(1, -1)) g.lineTo(x, y);
      // stop the shaft short of the head
      g.lineTo(ex - Math.cos(ang) * L * 0.8, ey - Math.sin(ang) * L * 0.8);
    };
    const head = [
      ex + Math.cos(ang) * L * 0.2, ey + Math.sin(ang) * L * 0.2,
      ex - Math.cos(ang - 0.5) * L, ey - Math.sin(ang - 0.5) * L,
      ex - Math.cos(ang + 0.5) * L, ey - Math.sin(ang + 0.5) * L,
    ];
    shaft();
    g.stroke({ width: 10 / z, color: 0x02050a, alpha: alpha * 0.8, cap: 'round', join: 'round' });
    shaft();
    g.stroke({ width: 5.5 / z, color, alpha, cap: 'round', join: 'round' });
    g.poly(head).fill({ color, alpha }).stroke({ width: 2 / z, color: 0x02050a, alpha: alpha * 0.8 });
    for (const t of f.targets) {
      const [x, y] = this.anchor(t);
      const taken = w.controller[t] === this.player;
      if (t === f.next) g.circle(x, y, 7 / z).stroke({ width: 2.5 / z, color: 0xffffff, alpha: 0.95 });
      g.circle(x, y, 3.5 / z).fill({ color: taken ? 0x5be37a : color, alpha: taken ? 0.6 : alpha });
    }
  }

  private drawStroke(sx: number, sy: number) {
    const d = this.drawing!;
    const steps = Math.max(1, Math.ceil(Math.hypot(sx - d.sx, sy - d.sy) / 3));
    for (let i = 1; i <= steps; i++) {
      const x = d.sx + ((sx - d.sx) * i) / steps;
      const y = d.sy + ((sy - d.sy) * i) / steps;
      const id = this.pick(x, y);
      if (id >= 0 && d.provinces[d.provinces.length - 1] !== id) d.provinces.push(id);
    }
    if (!d.provinces.length) {
      const id = this.pick(sx, sy);
      if (id >= 0) d.provinces.push(id);
    }
    d.sx = sx;
    d.sy = sy;
    const z = this.camera.scale.x;
    d.pts.push((sx - this.camera.x) / z, (sy - this.camera.y) / z);
    const g = this.drawLayer;
    g.clear();
    g.moveTo(d.pts[0], d.pts[1]);
    for (let i = 2; i < d.pts.length; i += 2) g.lineTo(d.pts[i], d.pts[i + 1]);
    g.stroke({ width: 4 / z, color: 0xff9a3c, alpha: 0.9, cap: 'round', join: 'round' });
    for (const p of d.provinces) {
      const [x, y] = this.anchor(p);
      g.circle(x, y, 4 / z).fill({ color: 0xffffff, alpha: 0.85 });
    }
  }

  /** Army counter under a screen point; own armies win ties. */
  pickArmy(sx: number, sy: number): number | null {
    const z = this.camera.scale.x;
    const owner = new Map(this.armies.map((a) => [a.id, a.owner]));
    const list = [...this.armySprites.values()].reverse();
    for (const own of [true, false]) {
      for (const sp of list) {
        if ((owner.get(sp.id) === this.player) !== own) continue;
        const x = this.camera.x + sp.x * z;
        const y = this.camera.y + sp.y * z + sp.dy;
        if (Math.abs(sx - x) <= COUNTER_W / 2 + 2 && sy >= y - COUNTER_H / 2 - 2 && sy <= y + COUNTER_H / 2 + 6) return sp.id;
      }
    }
    return null;
  }

  /** Own army counters whose centre lies inside a screen rectangle. */
  private armiesInBox(x0: number, y0: number, x1: number, y1: number): number[] {
    const z = this.camera.scale.x;
    const [l, r] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [t, b] = [Math.min(y0, y1), Math.max(y0, y1)];
    const mine = new Set(this.armies.filter((a) => a.owner === this.player).map((a) => a.id));
    const out: number[] = [];
    for (const sp of this.armySprites.values()) {
      if (!mine.has(sp.id)) continue;
      const x = this.camera.x + sp.x * z;
      const y = this.camera.y + sp.y * z + sp.dy;
      if (x >= l - COUNTER_W / 2 && x <= r + COUNTER_W / 2 && y >= t - COUNTER_H / 2 && y <= b + COUNTER_H / 2) out.push(sp.id);
    }
    return out;
  }

  // ------------------------------------------------------------ labels & landmarks

  private buildLabels() {
    for (const p of this.world.map.provinces) {
      const text = new Text({
        text: p.name_zh ?? p.name_en,
        style: {
          fontFamily: '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif',
          fontSize: 13,
          fontWeight: '600',
          fill: '#dfe9f5',
          letterSpacing: 1,
          stroke: { color: '#02050a', width: 3, join: 'round' },
        },
        resolution: Math.max(2, window.devicePixelRatio || 1),
        anchor: 0.5,
      });
      text.position.set(p.label[0], p.label[1]);
      text.eventMode = 'none';
      this.labels.addChild(text);
      this.labelTexts.push({ text, r: p.label_r });
    }
  }

  private buildLandmarks() {
    const proj = this.world.map.projection;
    for (const l of this.world.landmarks) {
      const [x, y] = lonLatToPx(proj, l.lon, l.lat);
      const g = new Graphics();
      drawLandmarkIcon(g, l, l.corp ? this.world.corps[this.world.corpIndex.get(l.corp)!]?.color : undefined);
      g.position.set(x, y);
      g.eventMode = 'none';
      this.markers.addChild(g);
      this.landmarkSprites.push({ landmark: l, x, y, g });
    }
  }

  private animateLandmarks(t: number) {
    for (const s of this.landmarkSprites) {
      const hovered = s.landmark === this.hoverLandmark;
      if (s.landmark.type === 'ghost') {
        // glitchy flicker
        const k = Math.floor(t * 9 + s.x) % 23;
        s.g.alpha = k === 0 || k === 7 ? 0.25 : 1;
        s.g.rotation = k === 3 ? 0.18 : 0;
      } else if (s.landmark.type === 'grayout') {
        s.g.alpha = 0.55 + 0.45 * Math.abs(Math.sin(t * 1.7 + s.x));
      } else {
        s.g.alpha = 0.85 + 0.15 * Math.sin(t * 2 + s.y);
      }
      const base = 1 / this.camera.scale.x;
      s.g.scale.set(base * (hovered ? 1.35 : 1));
    }
  }

  private updateLabels() {
    const z = this.camera.scale.x;
    for (const { text, r } of this.labelTexts) {
      text.scale.set(1 / z);
      const room = r * 2 * z;
      const need = text.width * z;
      text.visible = z > 0.35 && room > need * 0.85;
      text.alpha = Math.min(1, (room / need - 0.85) * 3);
    }
    for (const s of this.landmarkSprites) s.g.scale.set(1 / z);
    for (const s of this.armySprites.values()) s.c.scale.set(1 / z);
    for (const b of this.battleSprites) b.g.scale.set(1 / z);
    this.drawPaths();
    this.drawFronts();
  }

  // ------------------------------------------------------------ camera & input

  fit() {
    const { width: W, height: H } = this.world.map;
    const sw = this.app.screen.width;
    const sh = this.app.screen.height;
    const z = Math.min(sw / W, sh / H) * 1.25;
    this.camera.scale.set(z);
    this.camera.position.set(sw / 2 - W * 0.5 * z, sh / 2 - H * 0.52 * z);
    this.onCameraChanged();
  }

  private onCameraChanged() {
    const z = this.camera.scale.x;
    const { width: W, height: H } = this.world.map;
    const sw = this.app.screen.width;
    const sh = this.app.screen.height;
    const minX = sw * 0.25 - W * z;
    const maxX = sw * 0.75;
    const minY = sh * 0.25 - H * z;
    const maxY = sh * 0.75;
    this.camera.x = Math.min(maxX, Math.max(minX, this.camera.x));
    this.camera.y = Math.min(maxY, Math.max(minY, this.camera.y));
    this.uniforms.uZoom = z * this.app.renderer.resolution;
    this.updateLabels();
  }

  private zoomAt(sx: number, sy: number, factor: number) {
    const z0 = this.camera.scale.x;
    const z1 = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z0 * factor));
    const mx = (sx - this.camera.x) / z0;
    const my = (sy - this.camera.y) / z0;
    this.camera.scale.set(z1);
    this.camera.position.set(sx - mx * z1, sy - my * z1);
    this.onCameraChanged();
  }

  /** Province id under a screen point, or -1. */
  pick(sx: number, sy: number): number {
    const z = this.camera.scale.x;
    const x = Math.floor((sx - this.camera.x) / z);
    const y = Math.floor((sy - this.camera.y) / z);
    const { width: W, height: H } = this.world.map;
    if (x < 0 || y < 0 || x >= W || y >= H) return -1;
    const id = this.ids[y * W + x];
    return id >= 2 ? id : -1;
  }

  private pickLandmark(sx: number, sy: number): Landmark | null {
    const z = this.camera.scale.x;
    let best: Landmark | null = null;
    let bestD = LANDMARK_HIT_PX;
    for (const s of this.landmarkSprites) {
      const d = Math.hypot(this.camera.x + s.x * z - sx, this.camera.y + s.y * z - sy);
      if (d < bestD) {
        bestD = d;
        best = s.landmark;
      }
    }
    return best;
  }

  private bindInput() {
    const el = this.app.canvas;
    let down: { x: number; y: number; cx: number; cy: number; button: number } | null = null;
    let dragging = false;
    /** left drag draws a selection box; right or middle drag pans */
    let boxing = false;
    const drawBox = (x: number, y: number) => {
      const g = this.boxLayer;
      g.clear();
      if (!down) return;
      g.rect(Math.min(down.x, x), Math.min(down.y, y), Math.abs(x - down.x), Math.abs(y - down.y))
        .fill({ color: 0x38d6ff, alpha: 0.08 })
        .stroke({ width: 1, color: 0x7cf0ff, alpha: 0.9 });
    };

    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // middle drag pans: keep the browser's autoscroll out of it
    el.addEventListener('mousedown', (e) => e.button === 1 && e.preventDefault());
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0016));
      },
      { passive: false },
    );
    el.addEventListener('pointerdown', (e) => {
      const r = el.getBoundingClientRect();
      down = { x: e.clientX - r.left, y: e.clientY - r.top, cx: this.camera.x, cy: this.camera.y, button: e.button };
      dragging = false;
      boxing = false;
      if (e.button === 1) e.preventDefault();
      if (this.drawCb && e.button === 0) {
        this.drawing = { pts: [], provinces: [], sx: down.x, sy: down.y };
        this.drawStroke(down.x, down.y);
      }
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      if (this.drawing) {
        this.drawStroke(x, y);
        return;
      }
      if (down) {
        if (!dragging && Math.hypot(x - down.x, y - down.y) > DRAG_THRESHOLD) {
          dragging = true;
          boxing = down.button === 0;
        }
        if (boxing) {
          drawBox(x, y);
          return;
        }
        if (dragging) {
          this.camera.position.set(down.cx + x - down.x, down.cy + y - down.y);
          this.onCameraChanged();
          return;
        }
      }
      el.style.cursor = this.drawCb ? 'crosshair' : this.pickArmy(x, y) !== null ? 'pointer' : '';
      const lm = this.pickLandmark(x, y);
      if (lm !== this.hoverLandmark) {
        this.hoverLandmark = lm;
        this.events.onLandmarkHover?.(lm);
      }
      const id = lm ? -1 : this.pick(x, y);
      if (id !== this.hover) {
        this.hover = id;
        this.uniforms.uHover = id;
        this.events.onHover?.(id >= 0 ? id : null);
      }
    });
    el.addEventListener('pointerup', (e) => {
      if (this.drawing) {
        const { provinces } = this.drawing;
        const cb = this.drawCb;
        this.setDrawMode(null);
        down = null;
        el.releasePointerCapture(e.pointerId);
        cb?.(provinces);
        return;
      }
      if (down && boxing) {
        const r = el.getBoundingClientRect();
        const ids = this.armiesInBox(down.x, down.y, e.clientX - r.left, e.clientY - r.top);
        this.boxLayer.clear();
        this.events.onBoxSelect?.(ids, e.shiftKey);
      } else if (down && !dragging && down.button === 0) {
        const army = this.pickArmy(down.x, down.y);
        if (army !== null) this.events.onArmyClick?.(army, e.shiftKey);
        else {
          const id = this.pick(down.x, down.y);
          this.setSelected(id >= 0 ? id : null);
          this.events.onSelect?.(id >= 0 ? id : null);
        }
      } else if (down && !dragging && down.button === 2) {
        const id = this.pick(down.x, down.y);
        if (id >= 0) this.events.onRightClick?.(id);
      }
      down = null;
      dragging = false;
      boxing = false;
      el.releasePointerCapture(e.pointerId);
    });
    el.addEventListener('pointerleave', () => {
      if (this.hover !== -1) {
        this.hover = -1;
        this.uniforms.uHover = -1;
        this.events.onHover?.(null);
      }
      if (this.hoverLandmark) {
        this.hoverLandmark = null;
        this.events.onLandmarkHover?.(null);
      }
    });
    this.app.renderer.on('resize', () => this.onCameraChanged());
  }
}

/** Order loose border pixels into polylines: snap to a 3px grid, walk to the nearest point, break on gaps. */
function chainPoints(flat: number[]): number[][] {
  const cells = new Map<number, [number, number]>();
  for (let i = 0; i < flat.length; i += 2) {
    const k = Math.floor(flat[i] / 3) * 100000 + Math.floor(flat[i + 1] / 3);
    if (!cells.has(k)) cells.set(k, [flat[i], flat[i + 1]]);
  }
  const pts = [...cells.values()];
  const used = new Uint8Array(pts.length);
  const strokes: number[][] = [];
  const near = (from: number, mask: Uint8Array) => {
    let nxt = -1, best = 9;
    for (let i = 0; i < pts.length; i++) {
      if (mask[i]) continue;
      const d = Math.hypot(pts[i][0] - pts[from][0], pts[i][1] - pts[from][1]);
      if (d < best) (best = d), (nxt = i);
    }
    return nxt;
  };
  for (;;) {
    const seed = used.indexOf(0);
    if (seed < 0) break;
    // first walk (on a scratch mask) finds one end of this piece
    const scratch = used.slice();
    scratch[seed] = 1;
    let cur = seed;
    for (let nx = near(cur, scratch); nx >= 0; nx = near(cur, scratch)) (scratch[nx] = 1), (cur = nx);
    // second walk from that end collects the piece in order
    used[cur] = 1;
    const stroke = [pts[cur][0], pts[cur][1]];
    for (let nx = near(cur, used); nx >= 0; nx = near(cur, used)) {
      used[nx] = 1;
      cur = nx;
      stroke.push(pts[cur][0], pts[cur][1]);
    }
    used[seed] = 1;
    strokes.push(stroke);
  }
  return strokes.filter((st) => st.length >= 4);
}

/** Counter: faction block with an infantry cross, unit count, strength (green) and organisation (amber) bars. */
function drawCounter(g: Graphics, a: ArmyView, color: number, selected: boolean, enemy: boolean, mine: boolean) {
  const W = COUNTER_W, H = COUNTER_H;
  g.clear();
  const border = selected ? 0xffffff : enemy ? 0xff4a5a : mine ? 0x8fdfff : 0x0a1220;
  g.roundRect(-W / 2, -H / 2, W, H, 2).fill({ color: 0x060b14, alpha: 0.92 }).stroke({ width: selected ? 2 : 1.2, color: border });
  const bw = 24, bh = H - 4;
  g.rect(-W / 2 + 2, -H / 2 + 2, bw, bh).fill(color);
  drawUnitSymbol(g, UNITS[mainType(a)]?.id ?? 'infantry', -W / 2 + 2 + bw / 2, 0, bw, bh);
  const bar = (y: number, v: number, c: number) => {
    g.rect(-W / 2, y, W, 3).fill({ color: 0x02050a, alpha: 0.9 });
    g.rect(-W / 2, y, W * Math.max(0, Math.min(1, v)), 3).fill(c);
  };
  bar(H / 2 + 1.5, a.str, 0x5be37a);
  if (a.battle) g.circle(W / 2, -H / 2, 4).fill(0xff3b4e);
}

/** The unit type that takes up most of the army's width: it picks the counter symbol. */
function mainType(a: ArmyView): number {
  const w = new Map<number, number>();
  for (const u of a.units) w.set(u.type, (w.get(u.type) ?? 0) + UNITS[u.type].width);
  let best = a.units[0]?.type ?? 0, bw = -1;
  for (const [t, v] of w) if (v > bw) (bw = v), (best = t);
  return best;
}

/** Military-map style symbol for a unit type, drawn in the coloured box centred at (cx, cy). */
function drawUnitSymbol(g: Graphics, id: string, cx: number, cy: number, w: number, h: number) {
  const ink = { width: 1.6, color: 0x02050a, alpha: 0.85 };
  const l = cx - w / 2 + 2.5, r = cx + w / 2 - 2.5, t = cy - h / 2 + 2.5, b = cy + h / 2 - 2.5;
  const cross = () => g.moveTo(l, t).lineTo(r, b).moveTo(r, t).lineTo(l, b).stroke(ink);
  const oval = (rx: number, ry: number) => g.ellipse(cx, cy, rx, ry).stroke(ink);
  switch (id) {
    case 'militia': // infantry cross, lighter: one diagonal plus a bar
      g.moveTo(l, b).lineTo(r, t).stroke(ink);
      g.moveTo(l, cy).lineTo(r, cy).stroke({ ...ink, width: 1 });
      break;
    case 'commando': // infantry cross under a raid wing
      cross();
      g.moveTo(cx - 5, t + 1).quadraticCurveTo(cx, t - 3, cx + 5, t + 1).stroke(ink);
      break;
    case 'armor': // track oval
      oval(w / 2 - 4, h / 2 - 4.5);
      break;
    case 'mech': // track oval with the infantry cross
      oval(w / 2 - 3.5, h / 2 - 3.5);
      g.moveTo(cx - 5, cy - 3).lineTo(cx + 5, cy + 3).moveTo(cx + 5, cy - 3).lineTo(cx - 5, cy + 3).stroke({ ...ink, width: 1.2 });
      break;
    case 'artillery': // gun dot with a launch rail
      g.circle(cx, cy + 1, 3).fill({ color: 0x02050a, alpha: 0.85 });
      g.moveTo(l + 2, b).lineTo(r - 2, t).stroke({ ...ink, width: 1.2 });
      break;
    case 'drones': // UAV wing
      g.moveTo(l, t + 2).lineTo(cx, b - 1).lineTo(r, t + 2).stroke(ink);
      break;
    case 'gunship': // rotary-wing bow tie
      g.poly([l, t + 1, cx, cy, l, b - 1]).fill({ color: 0x02050a, alpha: 0.85 });
      g.poly([r, t + 1, cx, cy, r, b - 1]).fill({ color: 0x02050a, alpha: 0.85 });
      break;
    case 'cyber': // signal bolt
      g.moveTo(cx + 3, t).lineTo(cx - 3, cy + 1).lineTo(cx + 3, cy - 1).lineTo(cx - 3, b).stroke(ink);
      break;
    default: // infantry
      cross();
  }
}

/** Icons are drawn around (0,0) in screen pixels; the sprite is counter-scaled by zoom. */
function drawLandmarkIcon(g: Graphics, l: Landmark, corpColor?: string) {
  const dark = 0x02050a;
  switch (l.type) {
    case 'ghost': {
      // hollow diamond with a glitch offset copy
      g.poly([0, -8, 8, 0, 0, 8, -8, 0]).fill({ color: dark, alpha: 0.8 }).stroke({ width: 2, color: 0xff3fb4 });
      g.poly([2, -6, 8, 0, 2, 6]).stroke({ width: 1, color: 0x38d6ff, alpha: 0.8 });
      g.circle(0, 0, 2).fill(0xff3fb4);
      break;
    }
    case 'dam': {
      g.rect(-8, -6, 16, 12).fill({ color: dark, alpha: 0.85 }).stroke({ width: 2, color: 0x4fb3ff });
      g.moveTo(-5, 1).lineTo(-2, -2).lineTo(1, 1).lineTo(4, -2).stroke({ width: 1.5, color: 0x9fdcff });
      break;
    }
    case 'drowned': {
      g.circle(0, 0, 8).fill({ color: dark, alpha: 0.7 }).stroke({ width: 1.5, color: 0x38d6ff });
      g.circle(0, 0, 4).stroke({ width: 1, color: 0x38d6ff, alpha: 0.6 });
      g.moveTo(-6, 3).lineTo(6, 3).stroke({ width: 1, color: 0x38d6ff, alpha: 0.8 });
      break;
    }
    case 'grayout': {
      g.circle(0, 0, 8).fill({ color: dark, alpha: 0.8 }).stroke({ width: 1.5, color: 0xffd23f });
      g.poly([1, -6, -4, 1, 0, 1, -1, 6, 4, -1, 0, -1]).fill(0xffd23f);
      break;
    }
    case 'hq': {
      const c = corpColor ? parseInt(corpColor.slice(1), 16) : 0xffffff;
      const pts: number[] = [];
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i + Math.PI / 6;
        pts.push(Math.cos(a) * 8, Math.sin(a) * 8);
      }
      g.poly(pts).fill({ color: dark, alpha: 0.85 }).stroke({ width: 2, color: c });
      g.rect(-2.5, -2.5, 5, 5).fill(c);
      break;
    }
  }
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}
