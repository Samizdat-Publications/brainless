// IndexedDB key-value store for snapshots, with a versioned schema. One object store, "slots", keyed by
// a slot name; each record carries the caller's format version, a save time and the packed bytes.
//
//   const store = await SaveStore.open('mygame');
//   await store.put('main', { formatVersion: 1, savedAt: Date.now(), meta: {...}, bytes });
//   const rec = await store.get('main');
//
// Writes ask for strict durability (flushed before the transaction completes) so a killed browser keeps
// the last finished snapshot.

/** Bump with an upgrade step in open() when the object stores change. */
export const SAVE_SCHEMA_VERSION = 1;
const SLOTS = 'slots';

export interface SaveRecord {
  /** The caller's own snapshot format version (checked on load). */
  formatVersion: number;
  /** Real time of the save (ms since the epoch). */
  savedAt: number;
  /** Small JSON summary readable without unpacking (name, clocks). */
  meta: Record<string, unknown>;
  /** packSnapshot output. */
  bytes: Uint8Array;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

export class SaveStore {
  private constructor(private readonly db: IDBDatabase, readonly name: string) {}

  /** True when this browser offers IndexedDB at all (private windows may not). */
  static available(): boolean { return typeof indexedDB !== 'undefined'; }

  static open(name: string, factory: IDBFactory = indexedDB): Promise<SaveStore> {
    return new Promise((res, rej) => {
      const r = factory.open(name, SAVE_SCHEMA_VERSION);
      r.onupgradeneeded = (e) => {
        const db = r.result;
        // Version 0 to 1: the slots store. Later versions add steps here, never remove old ones.
        if ((e.oldVersion ?? 0) < 1 && !db.objectStoreNames.contains(SLOTS)) db.createObjectStore(SLOTS);
      };
      r.onsuccess = () => res(new SaveStore(r.result, name));
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error(`IndexedDB ${name} is blocked by another tab`));
    });
  }

  private tx(mode: IDBTransactionMode): { store: IDBObjectStore; done: Promise<void> } {
    const t = mode === 'readwrite' ? this.db.transaction(SLOTS, mode, { durability: 'strict' }) : this.db.transaction(SLOTS, mode);
    const done = new Promise<void>((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error ?? new Error('transaction aborted')); });
    return { store: t.objectStore(SLOTS), done };
  }

  async put(key: string, rec: SaveRecord): Promise<void> {
    const { store, done } = this.tx('readwrite');
    store.put(rec, key);
    await done;
  }

  async get(key: string): Promise<SaveRecord | null> {
    const { store } = this.tx('readonly');
    const v = await req(store.get(key)) as SaveRecord | undefined;
    return v ?? null;
  }

  async delete(key: string): Promise<void> {
    const { store, done } = this.tx('readwrite');
    store.delete(key);
    await done;
  }

  async keys(): Promise<string[]> {
    const { store } = this.tx('readonly');
    return (await req(store.getAllKeys())).map(String);
  }

  close(): void { this.db.close(); }
}
