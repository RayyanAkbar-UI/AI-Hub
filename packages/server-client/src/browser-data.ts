import type { Uuid } from '@ai-hub/contracts';
import {
  createBrowserTabSignal,
  createIndexedDbStateStore,
  MissingDatabaseError,
} from '@ai-hub/mock-client/local-state';
import type { SessionOptions } from './session.ts';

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
 * no code path can read those of another person by mistake.
 */
export const createBrowserData = (options: {
  readonly page: Window & typeof globalThis;
  readonly factory: IDBFactory;
  /** Names of settings outside the database. Their keys go on with `.`, the account and `.`. */
  readonly settings: readonly string[];
}): Pick<SessionOptions, 'openStore' | 'deleteStore'> => {
  const { page, factory, settings } = options;
  return {
    openStore: async (epoch, onMissing) => {
      const name = nameOf(epoch);
      // Only here is it created, because only here is it certain that the account exists. If it
      // fails, the page reports it with its first read.
      const isCreated = await createIndexedDbStateStore(factory, { name })
        .read()
        .then(
          () => true,
          () => false,
        );
      const store = createIndexedDbStateStore(factory, { name, canCreate: false });
      const watched = async <T>(work: Promise<T>): Promise<T> => {
        try {
          return await work;
        } catch (error) {
          if (isCreated && error instanceof MissingDatabaseError) onMissing();
          throw error;
        }
      };
      return {
        store: {
          read: () => watched(store.read()),
          update: (change) => watched(store.update(change)),
        },
        tabs: createBrowserTabSignal(page, name),
      };
    },
    deleteStore: async (epoch) => {
      const keys = (): readonly string[] =>
        Object.keys(page.localStorage).filter((key) =>
          settings.some((setting) => key.startsWith(`${setting}.${epoch}.`)),
        );
      const deleteSettings = async (): Promise<void> => {
        for (const key of keys()) page.localStorage.removeItem(key);
        if (keys().length > 0) throw new Error('The settings are still stored');
      };
      // One failure does not keep the other part.
      const results = [
        await Promise.allSettled([deleteDatabase(factory, nameOf(epoch))]),
        await Promise.allSettled([deleteSettings()]),
      ].flat();
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    },
  };
};
