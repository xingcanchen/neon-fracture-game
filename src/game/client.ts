// Main-thread handle on the simulation worker.
import type { Difficulty } from '../sim/difficulty';
import type { Loadout } from '../sim/meta';
import type { Command } from '../sim/engine';
import type { FromWorker, Snapshot, ToWorker } from '../sim/protocol';
import type { MapMeta } from '../sim/types';
import type { SaveData } from '../sim/save';

type Listener = (s: Snapshot) => void;

export class GameClient {
  private worker: Worker;
  private listeners = new Set<Listener>();
  private pending = new Map<number, (error: string | null) => void>();
  private saves = new Map<number, (d: SaveData) => void>();
  /** monthly autosave from the worker */
  onAutosave: ((d: SaveData) => void) | null = null;
  /** the worker could not start the match (a broken save) */
  onError: ((error: string) => void) | null = null;
  private nextId = 1;
  latest: Snapshot | null = null;

  constructor(map: MapMeta, player: number, opts: { seed?: number; campaign?: string; loadout?: Loadout; difficulty?: Difficulty; save?: SaveData } = {}) {
    this.worker = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type === 'snapshot') {
        this.latest = m.snapshot;
        for (const l of this.listeners) l(m.snapshot);
      } else if (m.type === 'commandResult') {
        this.pending.get(m.id)?.(m.error);
        this.pending.delete(m.id);
      } else if (m.type === 'saveData') {
        if (m.reqId === 0) this.onAutosave?.(m.data);
        this.saves.get(m.reqId)?.(m.data);
        this.saves.delete(m.reqId);
      } else if (m.type === 'error') {
        this.onError?.(m.error);
      }
    };
    this.post({ type: 'init', map, player, seed: opts.seed ?? 2071, campaign: opts.campaign, loadout: opts.loadout, difficulty: opts.difficulty, save: opts.save });
  }

  private post(m: ToWorker) {
    this.worker.postMessage(m);
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    if (this.latest) l(this.latest);
    return () => this.listeners.delete(l);
  }

  /** Send a player command; resolves with an error message or null. */
  command(command: Command): Promise<string | null> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.post({ type: 'command', id, command });
    });
  }

  /** Pack the match as it stands now. */
  save(id: string, name: string): Promise<SaveData> {
    const reqId = this.nextId++;
    return new Promise((resolve) => {
      this.saves.set(reqId, resolve);
      this.post({ type: 'save', reqId, id, name });
    });
  }

  skipTutorial() {
    this.post({ type: 'skipTutorial' });
  }

  setSpeed(speed: number) {
    this.post({ type: 'setSpeed', speed });
  }

  setPaused(paused: boolean) {
    this.post({ type: 'setPaused', paused });
  }

  watch(province: number | null) {
    this.post({ type: 'watch', province });
  }

  /** dev builds only, see ToWorker 'debug' */
  debug(op: 'peace' | 'join' | 'capitulate', faction: number, other?: number) {
    this.post({ type: 'debug', op, faction, other });
  }

  destroy() {
    this.worker.terminate();
    this.listeners.clear();
  }
}
