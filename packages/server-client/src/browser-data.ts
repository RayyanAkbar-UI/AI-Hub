import type { Uuid } from '@ai-hub/contracts';
import {
  createBrowserTabSignal,
  createIndexedDbStateStore,
  type StateStore,
  type TabSignal,
} from '@ai-hub/mock-client/local-state';
import { parseServerState } from './state.ts';

const DELETE_LIMIT_MS = 5_000;

const nameOf = (accountEpoch: Uuid): string => `ai-hub-server-${accountEpoch}`;

const deleteDatabase = (factory: IDBFactory, name: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const request = factory.deleteDatabase(name);
    // The browser still deletes it once the last tab has let go of it.
    const timer = setTimeout(() => reject(new Error('The database is in use')), DELETE_LIMIT_MS);
    request.onsuccess = () => {
      clearTimeout(timer);
      resolve();
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error ?? new Error('The database could not be deleted'));
    };
  });

/**
 * The data of the accounts in this browser: one database and one tab signal for each, so that
 * no code path can read those of another person by mistake. A deleted account gets a new epoch,
 * which is why nothing of it can come back.
 */
export const createBrowserData = (options: {
  readonly page: Window & typeof globalThis;
  readonly factory: IDBFactory;
  /** Names of settings that are kept outside the database, once per epoch of the state. */
  readonly settings: readonly string[];
}): {
  readonly openStore: (epoch: Uuid) => { readonly store: StateStore; readonly tabs: TabSignal };
  readonly deleteStore: (epoch: Uuid, stateEpoch: Uuid | null) => Promise<void>;
} => {
  const { page, factory, settings } = options;
  const open = (epoch: Uuid): StateStore =>
    createIndexedDbStateStore(factory, { name: nameOf(epoch) });
  return {
    openStore: (epoch) => ({
      store: open(epoch),
      tabs: createBrowserTabSignal(page, nameOf(epoch)),
    }),
    deleteStore: async (epoch, stateEpoch) => {
      // Usually the same one. A reset after the note was written gives a new one.
      const current = await open(epoch)
        .read()
        .then((stored) => parseServerState(stored)?.epoch ?? null)
        .catch(() => null);
      let failure: unknown = null;
      try {
        for (const id of new Set([stateEpoch, current])) {
          if (id === null) continue;
          for (const setting of settings) page.localStorage.removeItem(`${setting}.${id}`);
        }
      } catch (error) {
        // The conversations matter more, so they are deleted anyway. The next try has the epoch
        // from the note, not from the database.
        failure = error;
      }
      await deleteDatabase(factory, nameOf(epoch));
      if (failure !== null) throw new Error('The settings are still stored', { cause: failure });
    },
  };
};
