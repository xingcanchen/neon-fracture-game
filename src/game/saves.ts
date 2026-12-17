// Save slots in IndexedDB (main thread). Metadata and data sit in two stores so
// the list loads without pulling every save into memory.
import type { SaveData, SaveMeta } from '../sim/save';

const DB = 'neon-fracture';
const META = 'meta';
const DATA = 'data';

let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(META)) d.createObjectStore(META, { keyPath: 'id' });
        if (!d.objectStoreNames.contains(DATA)) d.createObjectStore(DATA);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbp = null;
        reject(req.error ?? new Error('无法打开存档数据库'));
      };
    });
  }
  return dbp;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('存档读写失败'));
    tx.onabort = () => reject(tx.error ?? new Error('存档读写被中断'));
  });
}

function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('存档读取失败'));
  });
}

/** All saves, newest first. */
export async function listSaves(): Promise<SaveMeta[]> {
  const tx = (await db()).transaction(META, 'readonly');
  const all = await result(tx.objectStore(META).getAll() as IDBRequest<SaveMeta[]>);
  return all.sort((a, b) => b.savedAt - a.savedAt);
}

export async function readSave(id: string): Promise<SaveData | null> {
  const tx = (await db()).transaction(DATA, 'readonly');
  return ((await result(tx.objectStore(DATA).get(id))) as SaveData | undefined) ?? null;
}

export async function writeSave(d: SaveData): Promise<void> {
  const tx = (await db()).transaction([META, DATA], 'readwrite');
  tx.objectStore(META).put(d.meta);
  tx.objectStore(DATA).put(d, d.meta.id);
  await done(tx);
}

export async function deleteSave(id: string): Promise<void> {
  const tx = (await db()).transaction([META, DATA], 'readwrite');
  tx.objectStore(META).delete(id);
  tx.objectStore(DATA).delete(id);
  await done(tx);
}

export const newSaveId = () => `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
