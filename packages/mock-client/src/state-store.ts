import type { LocalState } from '@ai-hub/contracts';
import { upgradeStoredState } from './upgrade.ts';

/** One persisted document. `update` must be atomic, also between browser tabs. */
export interface StateStore {
  read(): Promise<unknown>;
  /** Writes nothing if `change` throws or returns the value it was given. */
  update(change: (current: unknown) => unknown): Promise<void>;
}

/** Newer code has already upgraded the database, so this version may not touch it. */
export class NewerDatabaseError extends Error {
  override readonly name = 'NewerDatabaseError';
}

/** The store may not create the database, and there is none. */
export class MissingDatabaseError extends Error {
  override readonly name = 'MissingDatabaseError';
}

export const createMemoryStateStore = (initial?: unknown): StateStore => {
  let value = initial;
  return {
    read: async () => structuredClone(value),
    update: async (change) => {
      const current = structuredClone(value);
      const next = change(current);
      if (next !== current) value = structuredClone(next);
    },
  };
};

const STORE = 'state';
const KEY = 'current';
/** Version 1 code cannot open this version, so it can neither read nor overwrite the data. */
const DATABASE_VERSION = 2;
const OPEN_LIMIT_MS = 5_000;

export interface IndexedDbOptions {
  readonly name?: string;
  readonly openLimitMs?: number;
  /** False: a database that is gone stays gone, and every call fails. By default true. */
  readonly canCreate?: boolean;
  /**
   * Runs once, in the tab that converts version 1 data, before any tab can see the new epoch.
   * It is the only safe moment to copy other version 1 data that belongs to that epoch.
   */
  readonly onUpgrade?: (state: LocalState) => void;
}

const upgradeDatabase = (
  request: IDBOpenDBRequest,
  oldVersion: number,
  onUpgrade: IndexedDbOptions['onUpgrade'],
): void => {
  if (oldVersion === 0) {
    request.result.createObjectStore(STORE);
    return;
  }
  // Inside the browser's exclusive upgrade transaction, so no other tab sees a half-way state.
  const store = request.transaction?.objectStore(STORE);
  const saved = store?.get(KEY);
  if (!store || !saved) return;
  saved.onsuccess = () => {
    const upgraded = upgradeStoredState(saved.result);
    if (!upgraded) return;
    onUpgrade?.(upgraded);
    store.put(upgraded, KEY);
  };
};

/** Data is stored unencrypted in the browser profile. */
export const createIndexedDbStateStore = (
  factory: IDBFactory,
  {
    name = 'ai-hub-demo',
    openLimitMs = OPEN_LIMIT_MS,
    canCreate = true,
    onUpgrade,
  }: IndexedDbOptions = {},
): StateStore => {
  /** Set once an open request was given up. Only a reload tries again. */
  let abandonedBecause: Error | undefined;

  const openDatabase = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      if (abandonedBecause) {
        reject(abandonedBecause);
        return;
      }
      const request = factory.open(name, DATABASE_VERSION);
      let abandoned = false;
      let isMissing = false;
      const timer = setTimeout(() => {
        abandoned = true;
        abandonedBecause = new Error('IndexedDB is blocked by another tab');
        reject(abandonedBecause);
      }, openLimitMs);

      request.onupgradeneeded = ({ oldVersion }) => {
        // The browser cannot cancel a request, so an abandoned one can still get here.
        if (abandoned) {
          request.transaction?.abort();
          return;
        }
        clearTimeout(timer);
        if (oldVersion === 0 && !canCreate) {
          isMissing = true;
          // The browser then removes the empty database again.
          request.transaction?.abort();
          return;
        }
        upgradeDatabase(request, oldVersion, onUpgrade);
      };
      request.onsuccess = () => {
        clearTimeout(timer);
        const database = request.result;
        if (abandoned) {
          database.close();
          return;
        }
        // Lets another tab upgrade the schema later instead of blocking it.
        database.onversionchange = () => database.close();
        resolve(database);
      };
      request.onerror = () => {
        clearTimeout(timer);
        if (isMissing) {
          reject(new MissingDatabaseError('The database is gone'));
          return;
        }
        const { error } = request;
        reject(
          error?.name === 'VersionError'
            ? new NewerDatabaseError('A newer version of the app owns the database')
            : (error ?? new Error('IndexedDB open failed')),
        );
      };
    });

  const transact = async (change?: (current: unknown) => unknown): Promise<unknown> => {
    const database = await openDatabase();
    try {
      return await new Promise<unknown>((resolve, reject) => {
        const transaction = database.transaction(STORE, change ? 'readwrite' : 'readonly');
        const store = transaction.objectStore(STORE);
        const request = store.get(KEY);
        let failure: Error | undefined;
        request.onsuccess = () => {
          if (!change) return;
          try {
            const current: unknown = request.result;
            const next = change(current);
            if (next !== current) store.put(next, KEY);
          } catch (error) {
            failure = error instanceof Error ? error : new Error('State change failed');
            transaction.abort();
          }
        };
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () =>
          reject(failure ?? transaction.error ?? new Error('IndexedDB transaction aborted'));
      });
    } finally {
      database.close();
    }
  };

  return {
    read: () => transact(),
    update: async (change) => {
      await transact(change);
    },
  };
};
