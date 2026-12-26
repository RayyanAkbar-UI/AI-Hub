import { AiHubError, LocalStateSchema, type AiHubClient } from '@ai-hub/contracts';
import { IDBFactory } from 'fake-indexeddb';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import * as current from '../src/index.ts';

/* The real 2.0.0 client and the current one on the same database. See fixtures/README.md. */

const SHA256 = '2d19f1e3a9237fe79f8f6b4fb9f161b35cabc63e369e9d26f46af5f719929dda';
const source = readFileSync(
  new URL('./fixtures/mock-client-v2.0.0.bundle.txt', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n');
const older = runInThisContext(`${source}\nAiHubV200`) as Pick<
  typeof current,
  'createIndexedDbStateStore' | 'createMockClient'
>;

const open = (code: typeof older, factory: IDBFactory) => {
  const store = code.createIndexedDbStateStore(factory);
  return { store, client: code.createMockClient({ store, pause: async () => undefined }) };
};

const draftOf = (text: string) => ({
  text,
  taskType: 'ask' as const,
  modelId: null,
  editId: crypto.randomUUID(),
});

const ask = async (client: AiHubClient, epoch: string): Promise<string> => {
  const request = {
    clientRequestId: crypto.randomUUID(),
    modelId: 'mock-model-a',
    mode: 'mock' as const,
    taskType: 'ask' as const,
    prompt: 'Halo',
    attachmentIds: [],
    memoryScope: 'none' as const,
    maxCharge: { kind: 'simulated' as const, simulatedCredits: current.MOCK_RUN_COST },
    maxOutputTokens: 100,
    toolPolicy: { allowedCapabilities: [], requireApproval: true as const },
    language: { uiLocale: 'id' as const, responseLanguage: 'id' as const },
  };
  const { estimateId } = await client.estimate({ request, epoch });
  const { id } = await client.startRun({
    request,
    estimateId,
    epoch,
    draftEditId: crypto.randomUUID(),
  });
  return (await Array.fromAsync(client.subscribe(id))).at(-1)?.kind ?? 'nothing';
};

/** The old bundle has its own error class. */
const codeOf = (action: Promise<unknown>): Promise<unknown> =>
  action.then(
    () => 'no error',
    (error: unknown) => (error as AiHubError).data.code,
  );

describe('data of contract 2.0.0 and 2.1.0', () => {
  it('uses the unchanged 2.0.0 client', () => {
    expect(createHash('sha256').update(source).digest('hex')).toBe(SHA256);
  });

  it('reads and keeps everything the older client stored', async () => {
    const factory = new IDBFactory();
    const old = open(older, factory);
    const { epoch } = await old.client.loadState();
    expect(await ask(old.client, epoch)).toBe('run.completed');
    await old.client.saveDraft({ draft: draftOf('Draf'), epoch });
    const stored = await old.store.read();
    expect(stored).not.toHaveProperty('notes');

    const state = await open(current, factory).client.loadState();
    expect(state).toEqual({
      ...(stored as object),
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
    });
  });

  it('is refused by the older client once newer code has written, and stays identical', async () => {
    const factory = new IDBFactory();
    const old = open(older, factory);
    const { epoch } = await old.client.loadState();
    const { store, client } = open(current, factory);
    await client.createProject({ id: crypto.randomUUID(), title: 'Skripsi', epoch });
    const stored = await store.read();
    expect(LocalStateSchema.safeParse(stored).success).toBe(true);

    for (const refused of [
      old.client.loadState(),
      old.client.saveDraft({ draft: draftOf('Lama'), epoch }),
      ask(old.client, epoch),
    ]) {
      expect(await codeOf(refused)).toBe('VALIDATION_FAILED');
    }
    expect(await store.read()).toEqual(stored);
  });
});
