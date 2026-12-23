/** One persisted document. `update` must be atomic, also between browser tabs. */
export interface StateStore {
  read(): Promise<unknown>;
  update(change: (current: unknown) => unknown): Promise<void>;
}

export const createMemoryStateStore = (initial?: unknown): StateStore => {
  let value = initial;
  return {
    read: async () => structuredClone(value),
    update: async (change) => {
      value = structuredClone(change(structuredClone(value)));
    },
  };
};

const STORE = 'state';
const KEY = 'current';

const openDatabase = (factory: IDBFactory, name: string): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      const database = request.result;
      // Lets another tab upgrade the schema later instead of blocking it.
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
    request.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'));
  });

/** Data is stored unencrypted in the browser profile. */
export const createIndexedDbStateStore = (
  factory: IDBFactory,
  name = 'ai-hub-demo',
): StateStore => {
  const transact = async (change?: (current: unknown) => unknown): Promise<unknown> => {
    const database = await openDatabase(factory, name);
    try {
      return await new Promise<unknown>((resolve, reject) => {
        const transaction = database.transaction(STORE, change ? 'readwrite' : 'readonly');
        const store = transaction.objectStore(STORE);
        const request = store.get(KEY);
        let failure: Error | undefined;
        request.onsuccess = () => {
          if (!change) return;
          try {
            store.put(change(request.result), KEY);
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
