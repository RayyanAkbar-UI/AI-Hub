import { AiHubError, LocalStateSchema, type LocalState } from '@ai-hub/contracts';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createIndexedDbStateStore, createMockClient, NewerDatabaseError } from '../src/index.ts';
import { MissingDatabaseError } from '../src/local-state.ts';

const NAME = 'ai-hub-demo';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-12-23T04:00:00.000Z';

const versionOne = {
  schemaVersion: 1,
  projects: [],
  conversations: [
    { id: id(1), projectId: null, title: 'Halo', mode: 'mock', createdAt: at, updatedAt: at },
  ],
  messages: [
    {
      id: id(2),
      conversationId: id(1),
      role: 'user',
      contentParts: [{ type: 'text', text: 'Halo' }],
      createdAt: at,
      parentId: null,
      modelId: null,
      mode: 'mock',
    },
  ],
  draft: { text: 'Draf', taskType: 'ask', modelId: 'mock-model-b' },
  simulatedCreditBalance: 995,
};

const openRaw = (factory: IDBFactory, version?: number): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = factory.open(NAME, version);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('state')) {
        request.result.createObjectStore('state');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('open failed'));
  });

const put = (database: IDBDatabase, value: unknown): Promise<void> =>
  new Promise((resolve) => {
    const transaction = database.transaction('state', 'readwrite');
    transaction.objectStore('state').put(value, 'current');
    transaction.oncomplete = () => resolve();
  });

const get = (database: IDBDatabase): Promise<unknown> =>
  new Promise((resolve) => {
    const request = database.transaction('state').objectStore('state').get('current');
    request.onsuccess = () => resolve(request.result);
  });

const withVersionOne = async (value: unknown): Promise<IDBFactory> => {
  const factory = new IDBFactory();
  const database = await openRaw(factory, 1);
  await put(database, value);
  database.close();
  return factory;
};

describe('upgrade from version 1', () => {
  it('keeps messages, draft and balance, and happens once for two tabs (R2-23)', async () => {
    const factory = await withVersionOne(versionOne);
    const upgrades: LocalState[] = [];
    const [first, second] = await Promise.all(
      [1, 2].map(() =>
        createIndexedDbStateStore(factory, { onUpgrade: (state) => upgrades.push(state) }).read(),
      ),
    );
    const state = LocalStateSchema.parse(first);
    expect(upgrades).toEqual([state]);
    expect(second).toEqual(first);
    expect(state).toEqual({
      ...versionOne,
      schemaVersion: 2,
      epoch: state.epoch,
      origin: 'upgraded',
      notes: [],
      citations: [],
      consents: [],
      files: [],
      artifacts: [],
      memoryRevision: 0,
      instructions: [],
      workflows: [],
      workflowRuns: [],
      schedules: [],
      occurrences: [],
      draft: { ...versionOne.draft, editId: state.draft.editId },
    });
  });

  it.each([
    { schemaVersion: 99 },
    { ...versionOne, simulatedCreditBalance: -1 },
    { ...versionOne, draft: null },
    'text',
  ])('leaves unreadable data as it is and reports it: %j', async (value) => {
    const factory = await withVersionOne(value);
    const onUpgrade = vi.fn();
    const client = createMockClient({ store: createIndexedDbStateStore(factory, { onUpgrade }) });
    await expect(client.loadState()).rejects.toMatchObject({
      data: { code: 'VALIDATION_FAILED' },
    });
    const database = await openRaw(factory);
    expect(await get(database)).toEqual(value);
    database.close();
    expect((await client.resetState()).messages).toEqual([]);
    expect(onUpgrade).not.toHaveBeenCalled();
  });

  it('aborts an upgrade that starts after its time limit (R2-32)', async () => {
    const factory = await withVersionOne(versionOne);
    const onUpgrade = vi.fn();
    const blocking = await openRaw(factory);
    const store = createIndexedDbStateStore(factory, { openLimitMs: 20, onUpgrade });
    await expect(store.read()).rejects.toThrow('blocked');
    blocking.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The same tab does not try again.
    await expect(store.read()).rejects.toThrow('blocked');
    const database = await openRaw(factory);
    expect(database.version).toBe(1);
    expect(await get(database)).toEqual(versionOne);
    database.close();
    expect(onUpgrade).not.toHaveBeenCalled();
    // A reload does.
    expect(await createIndexedDbStateStore(factory).read()).toMatchObject({ schemaVersion: 2 });
  });
});

describe('a newer version of the app', () => {
  it('is reported with its own error, and its data is not touched', async () => {
    const factory = new IDBFactory();
    const newer = await openRaw(factory, 3);
    await put(newer, { schemaVersion: 3 });
    const store = createIndexedDbStateStore(factory);
    await expect(store.read()).rejects.toBeInstanceOf(NewerDatabaseError);
    const client = createMockClient({ store });
    for (const action of [client.loadState(), client.resetState()]) {
      const error: unknown = await action.catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(AiHubError);
      expect((error as AiHubError).data.code).toBe('APP_OUTDATED');
    }
    expect(await get(newer)).toEqual({ schemaVersion: 3 });
  });
});

describe('a store that may not create its database', () => {
  it('fails without one and leaves none behind', async () => {
    const factory = new IDBFactory();
    const store = createIndexedDbStateStore(factory, { canCreate: false });
    await expect(store.read()).rejects.toBeInstanceOf(MissingDatabaseError);
    const change = vi.fn(() => 'new');
    await expect(store.update(change)).rejects.toBeInstanceOf(MissingDatabaseError);
    expect(change).not.toHaveBeenCalled();
    expect(await factory.databases()).toEqual([]);
  });

  it('uses one that another store has created', async () => {
    const factory = new IDBFactory();
    await createIndexedDbStateStore(factory).read();
    const store = createIndexedDbStateStore(factory, { canCreate: false });
    await store.update(() => 'new');
    expect(await store.read()).toBe('new');
  });
});
