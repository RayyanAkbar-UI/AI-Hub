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
  readonly deleteStore: (epoch: Uuid) => Promise<void>;
} => {
  const { page, factory, settings } = options;
  const open = (epoch: Uuid): StateStore =>
    createIndexedDbStateStore(factory, { name: nameOf(epoch) });
  return {
    openStore: (epoch) => ({
      store: open(epoch),
      tabs: createBrowserTabSignal(page, nameOf(epoch)),
    }),
    deleteStore: async (epoch) => {
      const state = parseServerState(await open(epoch).read());
      if (state) {
        for (const setting of settings) page.localStorage.removeItem(`${setting}.${state.epoch}`);
      }
      await deleteDatabase(factory, nameOf(epoch));
    },
  };
};
