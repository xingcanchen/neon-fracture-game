import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import factionsData from '../../data/factions.json';
import corpsData from '../../data/corps.json';
import scenarioData from '../../data/scenarios/2071.json';
import type { CorpDef, FactionDef, Landmark, MapMeta, ScenarioDef } from '../sim/types';
import { createWorld, type World } from '../sim/world';
import type { Snapshot } from '../sim/protocol';
import { SPEEDS } from '../sim/protocol';
import { MapRenderer, type MapMode } from '../render/MapRenderer';
import type { DipTint } from './Legend';
import { GameClient } from '../game/client';
import { TopBar } from './TopBar';
import { Legend } from './Legend';
import { ProvincePanel } from './ProvincePanel';
import { LandmarkTooltip, Tooltip } from './Tooltip';
import { DevPreview } from './DevPreview';
import { StartScreen } from './StartScreen';
import { QueuePanel } from './QueuePanel';
import { TechTree } from './TechTree';
import { FocusPanel } from './FocusPanel';
import { Toasts, type Toast } from './Toasts';
import { ArmyPanel } from './ArmyPanel';
import { ArmyList, type ArmyFilter } from './ArmyList';
import { AlertDialog, loadAlertPrefs, saveAlertPrefs, type Alert, type AlertCat, type AlertPrefs } from './Alerts';
import { ProductionPanel } from './ProductionPanel';
import { DiplomacyPanel } from './DiplomacyPanel';
import { dateString } from '../sim/engine';
import { applyCampaign } from '../sim/campaign';
import { levelById } from '../sim/levels';
import { Briefing, CampaignPanel, CampaignResult } from './CampaignPanel';
import { CorpPanel } from './CorpPanel';
import { CYBER_OP } from '../sim/defs';
import { MERIT, earn, loadoutOf, type Loadout, type Profile } from '../sim/meta';
import { loadProfile, saveProfile } from './profile';
import { ArtHost } from './Art';
import { DIFFICULTY, type Difficulty } from '../sim/difficulty';
import type { SaveData } from '../sim/save';
import { newSaveId, readSave, writeSave } from '../game/saves';
import { SavePanel } from './Saves';

const DIFF_KEY = 'nf.difficulty.v1';
function loadDifficulty(): Difficulty {
  try {
    const d = localStorage.getItem(DIFF_KEY) as Difficulty | null;
    return d && DIFFICULTY[d] ? d : 'normal';
  } catch {
    return 'normal';
  }
}

const factions = factionsData as FactionDef[];
const corps = corpsData as CorpDef[];
const scenario = scenarioData as ScenarioDef;

const MODES: { id: MapMode; label: string; key: string }[] = [
  { id: 'political', label: '政治', key: 'Q' },
  { id: 'terrain', label: '地形', key: 'W' },
  { id: 'admin1', label: '行政区', key: 'E' },
  { id: 'development', label: '发展', key: 'R' },
  { id: 'diplomacy', label: '外交', key: 'F' },
];

/** Diplomacy map colors around `focus`: itself, allies, NAPs, enemies, the enemies' allies, everyone else. */
export function diplomacyTint(s: Snapshot, focus: number, player: number, n: number): DipTint[] {
  const has = (list: [number, number][], a: number, b: number) => list.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const enemies = new Set(s.wars.flatMap(([a, b]) => (a === focus ? [b] : b === focus ? [a] : [])));
  const hostile = new Set<number>();
  for (const e of enemies) for (const [a, b] of s.alliances) if (a === e || b === e) hostile.add(a === e ? b : a);
  hostile.delete(focus);
  const out: DipTint[] = [];
  for (let i = 0; i < n; i++) {
    const alive = s.factions[i]?.alive;
    let t: DipTint;
    if (!alive) t = { kind: 'dead', color: '#3c3c3c' };
    else if (i === focus) t = { kind: 'focus', color: '#ffd24a' };
    else if (enemies.has(i)) t = { kind: 'enemy', color: '#ff3b55' };
    else if (has(s.alliances, focus, i)) t = { kind: 'ally', color: '#35e08a' };
    else if (hostile.has(i)) t = { kind: 'hostile', color: '#ff9a3c' };
    else if (has(s.naps, focus, i)) t = { kind: 'nap', color: '#45c8ff' };
    else {
      // the player's own view: tint the rest by relations
      const r = focus === player ? (s.player?.diplomacy.relations[i] ?? 0) : 0;
      const k = Math.max(-1, Math.min(1, r / 100));
      const c = k >= 0 ? [110 - 20 * k, 110 + 40 * k, 120 - 10 * k] : [110 + 50 * -k, 110 - 30 * -k, 120 - 30 * -k];
      t = { kind: 'other', color: '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('') };
    }
    out.push(t);
  }
  return out;
}

export function App() {
  const [map, setMap] = useState<MapMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  // what to play: a conquest faction or a campaign level; run bumps to restart the same thing
  const [start, setStart] = useState<{ player: number; campaign?: string; run: number; save?: SaveData } | null>(null);
  /** open a save: resolves with an error message, or null once the match starts */
  const loadSave = useCallback(async (id: string): Promise<string | null> => {
    let d: SaveData | null = null;
    try {
      d = await readSave(id);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    if (!d) return '存档不存在';
    if (d.meta.campaign && !levelById(d.meta.campaign)) return '存档里的战役关卡已不存在';
    setStart({ player: d.meta.player, campaign: d.meta.campaign, run: Date.now(), save: d });
    return null;
  }, []);
  const [profile, setProfileState] = useState<Profile>(loadProfile);
  const [difficulty, setDifficultyState] = useState<Difficulty>(loadDifficulty);
  const setDifficulty = useCallback((d: Difficulty) => {
    setDifficultyState(d);
    try {
      localStorage.setItem(DIFF_KEY, d);
    } catch {
      /* storage may be blocked */
    }
  }, []);
  const setProfile = useCallback((f: (p: Profile) => Profile) => {
    setProfileState((p) => {
      const next = f(p);
      saveProfile(next);
      return next;
    });
  }, []);
  const onMerit = useCallback((n: number) => setProfile((p) => earn(p, n)), [setProfile]);
  const onCampaignWin = useCallback(
    (id: string) =>
      setProfile((p) => {
        const first = !p.cleared.includes(id);
        const next = earn(p, first ? MERIT.campaignFirst : MERIT.campaignRepeat);
        return first ? { ...next, cleared: [...next.cleared, id] } : next;
      }),
    [setProfile],
  );

  useEffect(() => {
    fetch('map/provinces.json')
      .then((r) => r.json() as Promise<MapMeta>)
      .then(setMap)
      .catch((e) => setError(String(e)));
  }, []);

  if (error) return <div className="boot">地图数据加载失败：{error}</div>;
  if (!map) return <div className="boot">正在载入北美战区…</div>;
  if (start === null)
    return (
      <>
        <StartScreen
          factions={factions}
          onStart={(player) => setStart({ player, run: 0 })}
          onCampaign={(id) => setStart({ player: factions.findIndex((f) => f.id === levelById(id)!.player), campaign: id, run: 0 })}
          profile={profile}
          onProfile={(p) => setProfile(() => p)}
          difficulty={difficulty}
          onDifficulty={setDifficulty}
          onLoad={loadSave}
        />
        <ArtHost />
      </>
    );
  return (
    <>
      <Game
        key={`${start.player}-${start.campaign ?? ''}-${start.run}`}
        save={start.save}
        onLoad={loadSave}
        map={map}
        player={start.player}
        campaign={start.campaign}
        loadout={loadoutOf(profile)}
        difficulty={difficulty}
        onMerit={onMerit}
        onCampaignWin={onCampaignWin}
        onExit={() => setStart(null)}
        // restarting a loaded match starts the faction or level afresh
        onRestart={() => setStart({ player: start.player, campaign: start.campaign, run: start.run + 1 })}
      />
      <ArtHost />
    </>
  );
}

type NumArray = Float32Array | Uint8Array | Int16Array | Int32Array;

function copyInto(dst: NumArray, src: NumArray): boolean {
  let changed = false;
  for (let i = 0; i < src.length; i++) {
    if (dst[i] !== src[i]) {
      dst[i] = src[i];
      changed = true;
    }
  }
  return changed;
}

function drawArmies(r: MapRenderer, s: Snapshot, sel: number[]) {
  const player = s.player?.faction ?? -1;
  const enemies = new Set((s.player?.wars ?? []).map((w) => w.faction));
  r.setArmies(s.armies, s.battles, player, enemies, new Set(sel));
  const fronts = s.player?.fronts ?? [];
  r.setFronts(fronts, fronts.find((f) => sel.some((id) => f.armies.includes(id)))?.id ?? -1);
}

function Game(props: {
  map: MapMeta;
  player: number;
  campaign?: string;
  loadout: Loadout;
  difficulty: Difficulty;
  /** continue from this save instead of a new match */
  save?: SaveData;
  onLoad: (id: string) => Promise<string | null>;
  onMerit: (n: number) => void;
  onCampaignWin: (level: string) => void;
  onExit: () => void;
  onRestart: () => void;
}) {
  const { map, player, onExit } = props;
  // the loadout is fixed when the match starts
  const loadoutRef = useRef(props.loadout);
  const difficultyRef = useRef(props.difficulty);
  const saveRef = useRef(props.save);
  const meritRef = useRef({ seen: 0, won: false, onMerit: props.onMerit, onWin: props.onCampaignWin });
  meritRef.current.onMerit = props.onMerit;
  meritRef.current.onWin = props.onCampaignWin;
  const level = props.campaign ? levelById(props.campaign) : undefined;
  // the main thread keeps its own World for rendering; snapshots update its live arrays
  const world = useMemo<World>(() => {
    const w = createWorld(map, factions, corps, scenario);
    if (level) applyCampaign(w, level);
    return w;
  }, [map, level]);
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<MapRenderer | null>(null);
  const clientRef = useRef<GameClient | null>(null);
  const [ready, setReady] = useState(false);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [mode, setMode] = useState<MapMode>('political');
  /** diplomacy map mode: whose alliances are shown */
  const [dipFocus, setDipFocus] = useState(Math.max(player, 0));
  const [hover, setHover] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [mouse, setMouse] = useState<[number, number]>([0, 0]);
  const [landmark, setLandmark] = useState<Landmark | null>(null);
  const [boost, setBoost] = useState(0);
  const [debug, setDebug] = useState(false);
  const [techOpen, setTechOpen] = useState(false);
  const [prodOpen, setProdOpen] = useState(false);
  const [dipOpen, setDipOpen] = useState(false);
  const [corpOpen, setCorpOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [armySel, setArmySel] = useState<number[]>([]);
  const [saveOpen, setSaveOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  // diplomatic popups: a queue, the game pauses while any is open (GDD 12.1)
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [alertPrefs, setAlertPrefsState] = useState<AlertPrefs>(loadAlertPrefs);
  const alertPrefsRef = useRef(alertPrefs);
  alertPrefsRef.current = alertPrefs;
  const setAlertPrefs = useCallback((p: AlertPrefs) => {
    setAlertPrefsState(p);
    saveAlertPrefs(p);
  }, []);
  const seenProposals = useRef<Set<number> | null>(null);
  const seenEvents = useRef<Set<number> | null>(null);
  /** we paused for a popup: resume once the queue is empty */
  const resumeAfterAlerts = useRef(false);
  const [listFilter, setListFilter] = useState<ArmyFilter>('all');
  const [drawFront, setDrawFront] = useState<number | null>(null);
  const [defeat, setDefeat] = useState<string | null>(null);
  const [briefing, setBriefing] = useState(!!level);
  const [resultOpen, setResultOpen] = useState(false);
  const armySelRef = useRef(armySel);
  armySelRef.current = armySel;
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(1);
  const viewRef = useRef({ mode, selected, boost });
  viewRef.current = { mode, selected, boost };
  const me = player >= 0 ? factions[player] : null;

  const toast = useCallback((t: Omit<Toast, 'id'>) => {
    const id = toastId.current++;
    setToasts((ts) => [...ts.slice(-5), { ...t, id }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), t.kind === 'error' ? 3500 : 6000);
  }, []);

  // renderer
  useEffect(() => {
    let alive = true;
    let created: MapRenderer | null = null;
    const events = {
      onHover: setHover,
      onSelect: (id: number | null) => {
        setSelected(id);
        setArmySel([]);
        if (id !== null && viewRef.current.mode === 'diplomacy' && world.owner[id] >= 0) setDipFocus(world.owner[id]);
      },
      onLandmarkHover: setLandmark,
      onArmyClick: (id: number, additive: boolean) => armyClickRef.current(id, additive),
      onRightClick: (id: number) => rightClickRef.current(id),
      onBoxSelect: (ids: number[], additive: boolean) => boxSelectRef.current(ids, additive),
    };
    MapRenderer.create(hostRef.current!, world, events).then((r) => {
      created = r;
      if (!alive) return r.destroy();
      rendererRef.current = r;
      r.setDevBoost(viewRef.current.boost);
      r.setMode(viewRef.current.mode);
      r.setSelected(viewRef.current.selected);
      setReady(true);
    });
    return () => {
      alive = false;
      created?.destroy();
      rendererRef.current = null;
    };
  }, [world]);

  // simulation
  useEffect(() => {
    const client = new GameClient(map, player, {
      campaign: level?.id,
      loadout: loadoutRef.current,
      difficulty: difficultyRef.current,
      save: saveRef.current,
    });
    // merit in a loaded match was already paid into the profile
    meritRef.current.seen = saveRef.current?.state.merit ?? 0;
    meritRef.current.won = saveRef.current?.state.campaign?.outcome === 'victory';
    client.onAutosave = (d) => {
      writeSave(d).catch((e) => toast({ kind: 'error', text: `自动存档失败：${e instanceof Error ? e.message : e}`, date: d.meta.date }));
    };
    client.onError = (e) => {
      toast({ kind: 'error', text: `无法读取存档：${e}`, date: '' });
      setTimeout(onExit, 2500);
    };
    clientRef.current = client;
    if (import.meta.env.DEV) (window as unknown as { __client: GameClient }).__client = client;
    const unsub = client.subscribe((s) => {
      const r = rendererRef.current;
      const levels = [copyInto(world.dev, s.dev), copyInto(world.industry, s.industry), copyInto(world.data, s.data)].some(Boolean);
      const gray = copyInto(world.grayout, s.grayout);
      const owners = copyInto(world.owner, s.owner);
      const ctrl = copyInto(world.controller, s.controller);
      copyInto(world.capital, s.capital);
      copyInto(world.charter, s.charter);
      world.date = s.date;
      if (import.meta.env.DEV) (window as unknown as { __snap: Snapshot }).__snap = s;
      if (r) {
        if (levels) r.refreshDevelopment();
        if (gray) r.refreshStatic();
        if (owners) {
          r.refreshOwners();
          r.setMode(viewRef.current.mode);
        }
        if (owners || ctrl) r.refreshControl();
        drawArmies(r, s, armySelRef.current);
      }
      // merit earned in the match goes to the profile as it comes
      const mr = meritRef.current;
      if (s.player && s.player.merit > mr.seen) {
        mr.onMerit(s.player.merit - mr.seen);
        mr.seen = s.player.merit;
      }
      if (level && s.campaign?.outcome === 'victory' && !mr.won) {
        mr.won = true;
        mr.onWin(level.id);
      }
      const fresh: Alert[] = [];
      const prefs = alertPrefsRef.current;
      // proposals already pending when the match (or save) opened do not pop up
      const props_ = s.player?.diplomacy.proposals ?? [];
      if (!seenProposals.current) seenProposals.current = new Set(props_.map((p) => p.id));
      for (const p of props_) {
        if (seenProposals.current.has(p.id)) continue;
        seenProposals.current.add(p.id);
        if (prefs.proposal) fresh.push({ key: `p${p.id}`, cat: 'proposal', proposal: p.id });
      }
      const evs = s.player?.events ?? [];
      if (!seenEvents.current) seenEvents.current = new Set(evs.map((p) => p.id));
      for (const p of evs) {
        if (seenEvents.current.has(p.id)) continue;
        seenEvents.current.add(p.id);
        if (prefs.event) fresh.push({ key: `v${p.id}`, cat: 'event', event: p.id });
      }
      for (const e of s.events) {
        if (e.faction !== player) continue;
        if (e.alert) {
          const cat: AlertCat = e.kind === 'war' ? 'war' : e.kind === 'peace' ? 'peace' : 'diplomacy';
          const title = cat === 'war' ? '宣战' : cat === 'peace' ? '停战' : '外交';
          if (prefs[cat]) fresh.push({ key: `e${e.seq}`, cat, title, text: e.text, province: e.province });
        }
        if (e.kind === 'campaign' && s.campaign?.outcome) setResultOpen(true);
        if (e.kind === 'defeat' && !s.campaign) {
          setDefeat(e.text);
          clientRef.current?.setPaused(true);
        }
        toast({ kind: e.kind, text: e.text, date: dateString(e.day), province: e.province });
      }
      if (fresh.length && player >= 0) {
        setAlerts((cur) => [...cur, ...fresh]);
        if (!s.paused) {
          resumeAfterAlerts.current = true;
          clientRef.current?.setPaused(true);
        }
      }
      setSnap(s);
    });
    return () => {
      unsub();
      client.destroy();
      clientRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, player, world, toast, level]);

  // campaign: open on the player's capital
  useEffect(() => {
    if (ready && level) rendererRef.current?.focusProvince(world.capital[player]);
  }, [ready, level, world, player]);

  useEffect(() => {
    const r = rendererRef.current;
    const s = clientRef.current?.latest;
    if (r && s) drawArmies(r, s, armySel);
  }, [armySel, ready]);

  // armies that were merged away or destroyed drop out of the selection
  useEffect(() => {
    if (!snap || !armySel.length) return;
    const alive = armySel.filter((id) => snap.armies.some((a) => a.id === id));
    if (alive.length !== armySel.length) setArmySel(alive);
  }, [snap, armySel]);

  useEffect(() => rendererRef.current?.setMode(mode), [mode, ready]);
  // diplomacy mode: color factions by where they stand with the focus faction
  const dipKey = snap ? `${dipFocus}|${snap.alliances.join(';')}|${snap.naps.join(';')}|${snap.wars.join(';')}` : '';
  const dipTint = useMemo(
    () => (snap ? diplomacyTint(snap, dipFocus, player, factions.length) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dipKey, player, snap?.player?.diplomacy.relations.map((r) => Math.round(r / 25)).join()],
  );
  useEffect(() => {
    if (dipTint) rendererRef.current?.setFactionTint(dipTint.map((t) => t.color));
  }, [dipTint, ready]);
  useEffect(() => rendererRef.current?.setDevBoost(boost), [boost, ready]);
  useEffect(() => clientRef.current?.watch(selected), [selected]);

  const select = useCallback((id: number | null) => {
    setSelected(id);
    rendererRef.current?.setSelected(id);
    if (id !== null) rendererRef.current?.focusProvince(id);
  }, []);

  const command = useCallback(
    async (c: Parameters<GameClient['command']>[0]) => {
      const err = await clientRef.current?.command(c);
      if (err) toast({ kind: 'error', text: err, date: snap?.date ?? '' });
    },
    [toast, snap?.date],
  );

  /** Save the match: a new slot when id is null. */
  const saveGame = useCallback(
    async (id: string | null, name: string) => {
      const client = clientRef.current;
      if (!client) return;
      try {
        const d = await client.save(id ?? newSaveId(), name);
        await writeSave(d);
        toast({ kind: 'info', text: `已存档：${name}`, date: d.meta.date });
      } catch (e) {
        toast({ kind: 'error', text: `存档失败：${e instanceof Error ? e.message : e}`, date: '' });
      }
    },
    [toast],
  );
  const load = useCallback(
    async (id: string) => {
      const err = await props.onLoad(id);
      if (err) toast({ kind: 'error', text: err, date: '' });
    },
    [props, toast],
  );

  const cyber = useCallback((op: string, target: number) => command({ type: 'cyberOp', op: CYBER_OP[op].index, target }), [command]);

  const armyClickRef = useRef((_id: number, _additive: boolean) => {});
  armyClickRef.current = (id, additive) => {
    const latest = clientRef.current?.latest;
    const a = latest?.armies.find((x) => x.id === id);
    if (!a) return;
    setSelected(null);
    rendererRef.current?.setSelected(null);
    setArmySel((cur) => {
      const sameSide = cur.every((x) => latest?.armies.find((y) => y.id === x)?.owner === a.owner);
      if (!additive || !sameSide || a.owner !== player) return [id];
      return cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    });
  };

  // close popups whose proposal is gone (answered in the panel, lapsed); resume when the queue empties
  useEffect(() => {
    if (!snap || !alerts.length) return;
    const live = alerts.filter(
      (a) =>
        (a.proposal === undefined || snap.player?.diplomacy.proposals.some((p) => p.id === a.proposal)) &&
        (a.event === undefined || snap.player?.events.some((p) => p.id === a.event)),
    );
    if (live.length !== alerts.length) setAlerts(live);
  }, [snap, alerts]);
  useEffect(() => {
    if (alerts.length || !resumeAfterAlerts.current) return;
    resumeAfterAlerts.current = false;
    clientRef.current?.setPaused(false);
  }, [alerts.length]);
  const closeAlert = useCallback(() => setAlerts((cur) => cur.slice(1)), []);

  const boxSelectRef = useRef((_ids: number[], _additive: boolean) => {});
  boxSelectRef.current = (ids, additive) => {
    const latest = clientRef.current?.latest;
    const own = (x: number) => latest?.armies.find((y) => y.id === x)?.owner === player;
    if (!ids.length && additive) return;
    setSelected(null);
    rendererRef.current?.setSelected(null);
    setArmySel((cur) => (additive && cur.every(own) ? [...new Set([...cur, ...ids])] : ids));
  };

  const rightClickRef = useRef((_id: number) => {});
  rightClickRef.current = async (to) => {
    const s = clientRef.current?.latest;
    const mine = armySelRef.current.filter((id) => s?.armies.find((a) => a.id === id)?.owner === player);
    if (!mine.length) return;
    const errors = await Promise.all(mine.map((army) => clientRef.current!.command({ type: 'moveArmy', army, to })));
    const err = errors.find(Boolean);
    if (err) toast({ kind: 'error', text: err, date: s?.date ?? '' });
  };

  const cancelDraw = useCallback(() => {
    setDrawFront(null);
    rendererRef.current?.setDrawMode(null);
  }, []);
  const toggleDraw = (front: number) => {
    if (drawFront === front) return cancelDraw();
    setDrawFront(front);
    rendererRef.current?.setDrawMode((targets) => {
      setDrawFront(null);
      if (targets.length) command({ type: 'setFrontTargets', front, targets });
    });
  };
  // closing the army panel ends line drawing
  useEffect(() => {
    if (!armySel.length && drawFront !== null) cancelDraw();
  }, [armySel, drawFront, cancelDraw]);

  const selectArmy = useCallback((id: number) => {
    setSelected(null);
    rendererRef.current?.setSelected(null);
    setArmySel([id]);
  }, []);

  const togglePause = useCallback(() => {
    const s = clientRef.current?.latest;
    clientRef.current?.setPaused(!(s?.paused ?? true));
  }, []);

  // keyboard: space pause, 1–5 speed, T tech, Q/W/E/R map modes, F9 debug
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePause();
      } else if (/^Digit[1-5]$/.test(e.code)) {
        clientRef.current?.setSpeed(Number(e.code.slice(5)) - 1);
      } else if (e.code === 'KeyT' && player >= 0) setTechOpen((o) => !o);
      else if (e.code === 'KeyP' && player >= 0) setProdOpen((o) => !o);
      else if (e.code === 'KeyD' && player >= 0 && !level) setDipOpen((o) => !o);
      else if (e.code === 'KeyC' && player >= 0 && !level) setCorpOpen((o) => !o);
      else if (e.code === 'KeyG' && player >= 0) setListOpen((o) => !o);
      else if (e.code === 'KeyN' && player >= 0 && !level) setFocusOpen((o) => !o);
      else if (e.code === 'KeyA' && e.ctrlKey && player >= 0) {
        e.preventDefault();
        const latest = clientRef.current?.latest;
        setSelected(null);
        rendererRef.current?.setSelected(null);
        setArmySel(latest ? latest.armies.filter((a) => a.owner === player).map((a) => a.id) : []);
      }
      else if (e.code === 'Escape') {
        if (drawFront !== null) cancelDraw();
        else if (saveOpen) setSaveOpen(false);
        else if (techOpen || prodOpen || dipOpen || corpOpen || focusOpen) {
          setTechOpen(false);
          setFocusOpen(false);
          setProdOpen(false);
          setDipOpen(false);
          setCorpOpen(false);
        } else if (armySelRef.current.length) setArmySel([]);
        else select(null);
      } else if (e.code === 'F5' && player >= 0) {
        e.preventDefault();
        saveGame('quick', '快速存档');
      } else if (e.code === 'F9') {
        e.preventDefault();
        setDebug((d) => !d);
      } else {
        const m = MODES.find((x) => `Key${x.key}` === e.code);
        if (m) setMode(m.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePause, select, techOpen, prodOpen, dipOpen, corpOpen, focusOpen, player, level, drawFront, cancelDraw, saveOpen, saveGame]);

  const counts = useMemo(() => {
    const c = new Array(world.factions.length).fill(0);
    for (const p of world.map.provinces) if (world.owner[p.id] >= 0) c[world.owner[p.id]]++;
    return c as number[];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world, snap?.owner]);

  const fv = snap && player >= 0 ? snap.factions[player] : null;

  return (
    <div className="game" onMouseMove={(e) => setMouse([e.clientX, e.clientY])}>
      <div className="map-host" ref={hostRef} />
      {!ready && <div className="boot overlay">正在生成地图…</div>}
      <TopBar
        snap={snap}
        faction={me}
        onPause={togglePause}
        onSpeed={(s) => clientRef.current?.setSpeed(Math.min(s, SPEEDS.length - 1))}
      />
      <nav className="toolbar">
        <div className="modes">
          {MODES.map((m) => (
            <button key={m.id} className={m.id === mode ? 'active' : ''} onClick={() => setMode(m.id)} title={`快捷键 ${m.key}`}>
              {m.label}
            </button>
          ))}
        </div>
        {player >= 0 && (
          <button className={`tool ${techOpen ? 'active' : ''}`} onClick={() => setTechOpen((o) => !o)} title="快捷键 T">
            科技
            {snap?.player?.research.includes(-1) && <i className="dot" />}
          </button>
        )}
        {player >= 0 && !level && (
          <button className={`tool ${focusOpen ? 'active' : ''}`} onClick={() => setFocusOpen((o) => !o)} title="快捷键 N">
            国策
            {snap?.player && (snap.player.events.length > 0 || !snap.player.focus) && <i className="dot" />}
          </button>
        )}
        {player >= 0 && (
          <button className={`tool ${listOpen ? 'active' : ''}`} onClick={() => setListOpen((o) => !o)} title="军团列表（快捷键 G，Ctrl+A 全选军团）">
            军团
          </button>
        )}
        {player >= 0 && (
          <button className={`tool ${prodOpen ? 'active' : ''}`} onClick={() => setProdOpen((o) => !o)} title="快捷键 P">
            生产
            {snap?.player && snap.player.production.length === 0 && <i className="dot" />}
          </button>
        )}
        {player >= 0 && !level && (
          <button className={`tool ${dipOpen ? 'active' : ''}`} onClick={() => setDipOpen((o) => !o)} title="快捷键 D">
            外交
            {!!snap?.player?.diplomacy.proposals.length ? <i className="dot" /> : !!snap?.player?.wars.length && <i className="dot war" />}
          </button>
        )}
        {player >= 0 && !level && (
          <button className={`tool ${corpOpen ? 'active' : ''}`} onClick={() => setCorpOpen((o) => !o)} title="快捷键 C">
            企业
          </button>
        )}
        {player >= 0 && (
          <button className={`tool ${saveOpen ? 'active' : ''}`} onClick={() => setSaveOpen((o) => !o)} title="存档和读档（F5 快速存档）">
            存档
          </button>
        )}
        {player >= 0 && snap && (
          <span className={`tool diff-tag diff-${snap.difficulty}`} title={DIFFICULTY[snap.difficulty].desc}>
            {DIFFICULTY[snap.difficulty].name}
          </span>
        )}
        {player >= 0 && (
          <span className="tool merit mono" title="本局获得的战功，回到开始界面后在「指挥部」使用">
            战功 +{snap?.player?.merit ?? 0}
          </span>
        )}
      </nav>
      <Legend world={world} mode={mode} counts={counts} dip={dipTint && { focus: dipFocus, tint: dipTint, player }} onFocus={setDipFocus} />
      {level && snap?.campaign && <CampaignPanel level={level} view={snap.campaign} onSkipTutorial={() => clientRef.current?.skipTutorial()} />}
      {level && briefing && (
        <Briefing
          level={level}
          onStart={() => {
            setBriefing(false);
            clientRef.current?.setPaused(false);
          }}
        />
      )}
      {level && resultOpen && snap?.campaign?.outcome && (
        <CampaignResult level={level} view={snap.campaign} onRetry={props.onRestart} onExit={onExit} onClose={() => setResultOpen(false)} />
      )}
      {snap?.player && fv && (
        <QueuePanel
          world={world}
          player={snap.player}
          faction={fv}
          onCancel={(uid) => command({ type: 'cancelBuild', uid })}
          onMove={(uid, to) => command({ type: 'moveBuild', uid, to })}
          onSelect={select}
        />
      )}
      {debug && <DevPreview value={boost} onChange={setBoost} />}
      {saveOpen && (
        <SavePanel
          factions={factions}
          defaultName={`${me?.name ?? ''} ${snap?.date ?? ''}`.trim()}
          onSave={saveGame}
          onLoad={load}
          onClose={() => setSaveOpen(false)}
        />
      )}
      {alerts.length > 0 && snap && player >= 0 && (
        <AlertDialog
          world={world}
          snap={snap}
          alert={alerts[0]}
          more={alerts.length - 1}
          prefs={alertPrefs}
          onPrefs={setAlertPrefs}
          onAnswer={async (id, accept) => {
            await command({ type: 'answerProposal', id, accept });
            closeAlert();
          }}
          onChoose={async (id, option) => {
            await command({ type: 'chooseEvent', id, option });
            closeAlert();
          }}
          onClose={closeAlert}
          onShow={(pid) => select(pid)}
        />
      )}
      <Toasts toasts={toasts} onClick={(t) => t.province !== undefined && select(t.province)} />
      {landmark && <LandmarkTooltip world={world} landmark={landmark} x={mouse[0]} y={mouse[1]} />}
      {!landmark && hover !== null && hover !== selected && <Tooltip world={world} id={hover} x={mouse[0]} y={mouse[1]} />}
      {listOpen && snap && player >= 0 && (
        <ArmyList
          world={world}
          snap={snap}
          player={player}
          selected={armySel}
          filter={listFilter}
          onFilter={setListFilter}
          onSelect={(ids) => {
            setSelected(null);
            rendererRef.current?.setSelected(null);
            setArmySel(ids);
          }}
          onFocus={(pid) => rendererRef.current?.focusProvince(pid)}
          onClose={() => setListOpen(false)}
        />
      )}
      {armySel.length > 0 && snap && (
        <ArmyPanel
          world={world}
          snap={snap}
          player={player}
          ids={armySel}
          onClose={() => setArmySel([])}
          onSelectOnly={(id) => setArmySel([id])}
          onFocus={(pid) => rendererRef.current?.focusProvince(pid)}
          onMerge={(armies) => command({ type: 'mergeArmies', armies })}
          onSplit={(army) => command({ type: 'splitArmy', army })}
          onCyber={cyber}
          onAssign={(army, general) => command({ type: 'assignGeneral', army, general })}
          onCommand={command}
          onDraw={toggleDraw}
          drawing={drawFront}
          onStop={(army) => {
            const a = snap.armies.find((x) => x.id === army);
            if (a) command({ type: 'moveArmy', army, to: a.province });
          }}
        />
      )}
      {selected !== null && armySel.length === 0 && (
        <ProvincePanel
          world={world}
          snap={snap}
          player={player}
          id={selected}
          boost={boost}
          onClose={() => select(null)}
          onSelect={select}
          onBuild={(b) => command({ type: 'build', province: selected, building: b })}
          onSelectArmy={selectArmy}
          onCyber={cyber}
        />
      )}
      {techOpen && snap?.player && fv && (
        <TechTree
          player={snap.player}
          faction={fv}
          onResearch={(t) => command({ type: 'research', tech: t })}
          onCancel={(slot) => command({ type: 'cancelResearch', slot })}
          onClose={() => setTechOpen(false)}
        />
      )}
      {focusOpen && snap?.player && fv && (
        <FocusPanel
          world={world}
          player={snap.player}
          factionId={fv.id}
          onStart={(i) => command({ type: 'startFocus', focus: i })}
          onCancel={() => command({ type: 'cancelFocus' })}
          onChoose={(id, option) => command({ type: 'chooseEvent', id, option })}
          onClose={() => setFocusOpen(false)}
        />
      )}
      {prodOpen && snap?.player && fv && (
        <ProductionPanel
          world={world}
          player={snap.player}
          faction={fv}
          onProduce={(unit, count, deploy) => command({ type: 'produce', unit, count, deploy })}
          onDeploy={(uid, province) => command({ type: 'setDeploy', uid, province })}
          onCancel={(uid) => command({ type: 'cancelProduction', uid })}
          onMove={(uid, to) => command({ type: 'moveProduction', uid, to })}
          onClose={() => setProdOpen(false)}
        />
      )}
      {defeat && fv && (
        <DefeatDialog
          text={defeat}
          eliminated={!fv.alive}
          onContinue={() => setDefeat(null)}
          onExit={onExit}
        />
      )}
      {dipOpen && snap && player >= 0 && (
        <DiplomacyPanel
          world={world}
          snap={snap}
          player={player}
          onDeclare={(target) => command({ type: 'declareWar', target })}
          onPeace={(target, terms) => command({ type: 'proposePeace', target, terms })}
          onPact={(target, kind, temp) => command({ type: 'proposePact', target, kind, temp })}
          onGift={(target) => command({ type: 'gift', target })}
          onPR={() => command({ type: 'publicRelations' })}
          onCancelPact={(target, kind) => command({ type: 'cancelPact', target, kind })}
          onAnswer={(id, accept) => command({ type: 'answerProposal', id, accept })}
          alertPrefs={alertPrefs}
          onAlertPrefs={setAlertPrefs}
          onCyber={cyber}
          onClose={() => setDipOpen(false)}
        />
      )}
      {corpOpen && snap?.player && (
        <CorpPanel
          world={world}
          snap={snap}
          onSign={(contract) => command({ type: 'signContract', contract })}
          onSelect={(pid) => {
            setCorpOpen(false);
            select(pid);
          }}
          onClose={() => setCorpOpen(false)}
        />
      )}
    </div>
  );
}

function DefeatDialog(props: { text: string; eliminated: boolean; onContinue: () => void; onExit: () => void }) {
  return (
    <div className="overlay">
      <div className="defeat panel">
        <h2>{props.eliminated ? '国家灭亡' : '战败投降'}</h2>
        <p>{props.text}</p>
        <p className="muted">
          {props.eliminated
            ? '你已经没有领土了。可以继续观看其他势力的战争，或者回到开始界面重新选择势力。'
            : '和约已经签订，割让的省份不再属于你，首都已迁到剩下的领土上。一年之内对方不能再向你宣战。'}
        </p>
        <div className="defeat-actions">
          <button onClick={props.onContinue}>{props.eliminated ? '继续观战' : '继续'}</button>
          <button onClick={props.onExit}>回到开始界面</button>
        </div>
      </div>
    </div>
  );
}
