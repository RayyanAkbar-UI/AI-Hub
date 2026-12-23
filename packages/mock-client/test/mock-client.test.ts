import { createHash } from 'node:crypto';
import {
  AiHubError,
  EstimateSchema,
  JobSchema,
  LocalStateSchema,
  ModelDescriptorSchema,
  RunEventSchema,
  simulatedCredits,
  type AiHubClient,
  type ErrorCode,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import {
  createIndexedDbStateStore,
  createMemoryStateStore,
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
  MOCK_RUN_COST,
  mockAnswer,
  type MockClientOptions,
} from '../src/index.ts';

const START = new Date('2026-12-23T04:00:00.000Z');

const setup = (options: Partial<MockClientOptions> = {}) => {
  let count = 0;
  const newId = (): Uuid => `00000000-0000-4000-8000-${String(++count).padStart(12, '0')}`;
  const store = options.store ?? createMemoryStateStore();
  const client = createMockClient({
    now: () => START,
    newId,
    pause: async () => undefined,
    ...options,
    store,
  });
  return { client, store };
};

let requestCount = 0;
const makeRequest = (changes: Partial<TaskRequest> = {}): TaskRequest => ({
  clientRequestId: `10000000-0000-4000-8000-${String(++requestCount).padStart(12, '0')}`,
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt: 'Jelaskan apa itu fotosintesis',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(100) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'auto' },
  ...changes,
});

const begin = async (client: AiHubClient, request = makeRequest()) => {
  const { estimateId } = await client.estimate(request);
  return client.startRun({ request, estimateId });
};

const collect = async (client: AiHubClient, runId: Uuid, afterSeq = 0): Promise<RunEvent[]> =>
  Array.fromAsync(client.subscribe(runId, { afterSeq }));

const textOf = (events: readonly RunEvent[]): string =>
  events.map((event) => (event.kind === 'text.delta' ? event.payload.text : '')).join('');

const codeOf = async (action: Promise<unknown>): Promise<ErrorCode | 'no error'> => {
  try {
    await action;
    return 'no error';
  } catch (error) {
    if (error instanceof AiHubError) return error.data.code;
    throw error;
  }
};

/** A pause that waits until the test releases it. */
const manualPause = () => {
  const gate = Promise.withResolvers<undefined>();
  const pause = (signal: AbortSignal) =>
    Promise.race([
      gate.promise,
      new Promise<undefined>((resolve) =>
        signal.addEventListener('abort', () => resolve(undefined), { once: true }),
      ),
    ]);
  return { pause, release: () => gate.resolve(undefined) };
};

describe('a normal run', () => {
  it('returns one valid, ordered and deterministic response', async () => {
    const first = setup().client;
    const second = setup().client;
    const request = makeRequest();
    const events = await collect(first, (await begin(first, request)).id);

    for (const event of events) RunEventSchema.parse(event);
    expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
    expect(events.map(({ kind }) => kind)).toEqual([
      'run.started',
      ...mockAnswer.id.map(() => 'text.delta'),
      'usage.reported',
      'run.completed',
    ]);
    expect(textOf(events)).toBe(mockAnswer.id.join(''));
    expect(await collect(second, (await begin(second, request)).id)).toEqual(events);
  });

  it('returns values that satisfy the contract', async () => {
    const { client } = setup();
    for (const model of await client.listModels()) ModelDescriptorSchema.parse(model);
    EstimateSchema.parse(await client.estimate(makeRequest()));
    const job = await begin(client);
    JobSchema.parse(job);
    await collect(client, job.id);
    expect(JobSchema.parse(await client.getJob(job.id)).status).toBe('completed');
    LocalStateSchema.parse(await client.loadState());
  });

  it('uses synthetic model names only', async () => {
    const names = (await setup().client.listModels()).map(({ displayName }) => displayName);
    expect(names).toEqual(['Mock Model A', 'Mock Model B']);
  });

  it('answers in the language of the task, not of the interface', async () => {
    const { client } = setup();
    const job = await begin(client, makeRequest({ prompt: 'What is the plan for this week?' }));
    expect(textOf(await collect(client, job.id))).toBe(mockAnswer.en.join(''));
  });

  it('replays events after a sequence number and supports several readers', async () => {
    const { client } = setup();
    const { id } = await begin(client);
    const [all, again] = await Promise.all([collect(client, id), collect(client, id)]);
    expect(again).toEqual(all);
    expect(await collect(client, id, 3)).toEqual(all.slice(3));
  });

  it('never calls the network', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { client } = setup();
    await collect(client, (await begin(client)).id);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('credits', () => {
  it('charges a finished run once', async () => {
    const { client } = setup();
    await collect(client, (await begin(client)).id);
    expect((await client.loadState()).simulatedCreditBalance).toBe(
      INITIAL_SIMULATED_CREDITS - MOCK_RUN_COST,
    );
  });

  it('starts a repeated request once, even when both calls arrive together', async () => {
    const { client } = setup();
    const request = makeRequest();
    const { estimateId } = await client.estimate(request);
    const [first, second] = await Promise.all([
      client.startRun({ request, estimateId }),
      client.startRun({ request, estimateId }),
    ]);
    expect(second.id).toBe(first.id);
    await collect(client, first.id);
    expect((await client.startRun({ request, estimateId })).id).toBe(first.id);
    expect((await client.loadState()).simulatedCreditBalance).toBe(
      INITIAL_SIMULATED_CREDITS - MOCK_RUN_COST,
    );
  });

  it('rejects a reused request ID with a different payload', async () => {
    const { client } = setup();
    const request = makeRequest();
    await begin(client, request);
    const changed = { ...request, prompt: 'Lain' };
    expect(await codeOf(begin(client, changed))).toBe('INVALID_INPUT');
  });

  it('never lets parallel runs exceed the balance', async () => {
    const { client, store } = setup();
    const state = await client.loadState();
    await store.update(() => ({ ...state, simulatedCreditBalance: MOCK_RUN_COST * 3 }));
    const outcomes = await Promise.all(
      Array.from({ length: 30 }, () => codeOf(begin(client).then(({ id }) => collect(client, id)))),
    );
    expect(outcomes.filter((outcome) => outcome === 'no error')).toHaveLength(3);
    expect(outcomes.filter((outcome) => outcome === 'QUOTA_EXCEEDED')).toHaveLength(27);
    expect((await client.loadState()).simulatedCreditBalance).toBe(0);
  });

  it('respects the maximum the user accepted', async () => {
    const maxCharge = { kind: 'simulated', simulatedCredits: simulatedCredits(1) } as const;
    expect(await codeOf(begin(setup().client, makeRequest({ maxCharge })))).toBe('QUOTA_EXCEEDED');
  });
});

describe('cancel', () => {
  it('stops the stream, keeps partial events and charges nothing', async () => {
    const { pause } = manualPause();
    const { client } = setup({ pause });
    const { id } = await begin(client);
    expect((await client.cancel(id)).cancelRequested).toBe(true);
    const events = await collect(client, id);
    expect(events.at(-1)).toMatchObject({ kind: 'run.cancelled', payload: { reason: 'user' } });
    expect((await client.getJob(id)).status).toBe('cancelled');
    expect((await client.loadState()).simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
  });

  it('is idempotent and does not change a finished run', async () => {
    const { client } = setup();
    const { id } = await begin(client);
    await collect(client, id);
    const finished = await client.getJob(id);
    expect(await client.cancel(id)).toEqual(finished);
    expect(await client.cancel(id)).toEqual(finished);
  });

  it('lets one reader leave without stopping the run', async () => {
    const { pause, release } = manualPause();
    const { client } = setup({ pause });
    const { id } = await begin(client);
    const controller = new AbortController();
    const leaving = Array.fromAsync(client.subscribe(id, { signal: controller.signal }));
    controller.abort();
    await leaving;
    release();
    expect((await collect(client, id)).at(-1)?.kind).toBe('run.completed');
  });
});

describe('refusals', () => {
  it('refuses live and local mode', async () => {
    const { client } = setup();
    const maxCharge = { kind: 'real', currency: 'IDR', amountMicroIdr: 0 } as never;
    expect(await codeOf(client.estimate(makeRequest({ mode: 'live', maxCharge })))).toBe(
      'MODE_DISABLED',
    );
    expect(await codeOf(client.estimate(makeRequest({ mode: 'local', maxCharge })))).toBe(
      'MODE_DISABLED',
    );
  });

  it('refuses unknown models, unsupported tasks and invalid input', async () => {
    const { client } = setup();
    expect(await codeOf(client.estimate(makeRequest({ modelId: 'other' })))).toBe(
      'CAPABILITY_UNAVAILABLE',
    );
    expect(await codeOf(client.estimate(makeRequest({ taskType: 'studio' })))).toBe(
      'CAPABILITY_UNAVAILABLE',
    );
    expect(await codeOf(client.estimate(makeRequest({ prompt: ' ' })))).toBe('INVALID_INPUT');
    expect(await codeOf(client.getJob('00000000-0000-4000-8000-999999999999'))).toBe(
      'INVALID_INPUT',
    );
  });

  it('refuses an expired estimate or one made for another request', async () => {
    let time = START;
    const { client } = setup({ now: () => time });
    const request = makeRequest();
    const { estimateId } = await client.estimate(request);
    expect(await codeOf(client.startRun({ request: makeRequest(), estimateId }))).toBe(
      'INVALID_INPUT',
    );
    time = new Date(START.getTime() + 5 * 60_000);
    expect(await codeOf(client.startRun({ request, estimateId }))).toBe('ESTIMATE_EXPIRED');
  });
});

describe.each([
  ['memory', () => createMemoryStateStore()],
  ['IndexedDB', () => createIndexedDbStateStore(new IDBFactory())],
])('state in %s', (_name, createStore) => {
  it('keeps drafts and credits for the next session', async () => {
    const store = createStore();
    const { client } = setup({ store });
    await collect(client, (await begin(client)).id);
    await client.saveState({ draft: { text: 'Draf saya', taskType: 'ask', modelId: null } });

    const restarted = await setup({ store }).client.loadState();
    expect(restarted.draft.text).toBe('Draf saya');
    expect(restarted.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS - MOCK_RUN_COST);
  });

  it('stores rapid edits in order', async () => {
    const store = createStore();
    const { client } = setup({ store });
    await Promise.all(
      ['a', 'ab', 'abc'].map((text) =>
        client.saveState({ draft: { text, taskType: 'ask', modelId: null } }),
      ),
    );
    expect((await client.loadState()).draft.text).toBe('abc');
  });

  it('reports unreadable data without overwriting it, until the user resets', async () => {
    const store = createStore();
    const damaged = { schemaVersion: 99, important: true };
    await store.update(() => damaged);
    const { client } = setup({ store });
    expect(await codeOf(client.loadState())).toBe('VALIDATION_FAILED');
    expect(await codeOf(client.saveState({ messages: [] }))).toBe('VALIDATION_FAILED');
    expect(await store.read()).toEqual(damaged);

    await client.resetState();
    expect((await client.loadState()).simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
  });
});

describe('reset', () => {
  /** A store that can keep one finished write waiting until the test releases it. */
  const slowStore = () => {
    const inner = createMemoryStateStore();
    const started = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    let hold = false;
    return {
      store: {
        read: () => inner.read(),
        update: async (change: (current: unknown) => unknown) => {
          await inner.update(change);
          if (!hold) return;
          hold = false;
          started.resolve(undefined);
          await gate.promise;
        },
      },
      holdNextWrite: () => {
        hold = true;
      },
      writeStarted: started.promise,
      release: () => gate.resolve(undefined),
    };
  };
  const balanceOf = async (client: AiHubClient) =>
    (await client.loadState()).simulatedCreditBalance;

  it('forgets estimates, finished runs and request IDs', async () => {
    const { client } = setup();
    const request = makeRequest();
    const finished = await begin(client, request);
    await collect(client, finished.id);
    const unused = makeRequest();
    const { estimateId } = await client.estimate(unused);
    await client.resetState();

    expect(await codeOf(client.getJob(finished.id))).toBe('INVALID_INPUT');
    expect(await codeOf(client.cancel(finished.id))).toBe('INVALID_INPUT');
    expect(await codeOf(collect(client, finished.id))).toBe('INVALID_INPUT');
    expect(await codeOf(client.startRun({ request: unused, estimateId }))).toBe('INVALID_INPUT');
    // The same request ID now starts a new run, with a new charge on the new balance.
    const again = await begin(client, request);
    expect(again.id).not.toBe(finished.id);
    await collect(client, again.id);
    expect(await balanceOf(client)).toBe(INITIAL_SIMULATED_CREDITS - MOCK_RUN_COST);
  });

  it('cancels an unfinished run without a charge and releases its reservation', async () => {
    const { pause } = manualPause();
    const { client, store } = setup({ pause });
    const { id } = await begin(client);
    const reading = collect(client, id);
    await Promise.resolve();
    await client.resetState();
    expect((await reading).at(-1)?.kind).toBe('run.cancelled');
    expect(await balanceOf(client)).toBe(INITIAL_SIMULATED_CREDITS);

    // With exactly one run affordable, a leaked reservation would refuse it.
    const state = await client.loadState();
    await store.update(() => ({ ...state, simulatedCreditBalance: MOCK_RUN_COST }));
    expect(await codeOf(begin(client))).toBe('no error');
  });

  it('wins over a charge that is already being written', async () => {
    const { store, holdNextWrite, writeStarted, release } = slowStore();
    const { client } = setup({ store });
    holdNextWrite();
    const { id } = await begin(client);
    const reading = collect(client, id);
    await writeStarted;
    const resetting = client.resetState();
    release();
    const fresh = await resetting;
    const events = await reading;
    expect(events.at(-1)?.kind).toBe('run.cancelled');
    expect(events.some(({ kind }) => kind === 'usage.reported')).toBe(false);
    expect(await store.read()).toEqual(fresh);
    expect(fresh.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
  });

  it('skips a charge that was queued but not yet written', async () => {
    const { store, holdNextWrite, writeStarted, release } = slowStore();
    const { client } = setup({ store });
    holdNextWrite();
    const saving = client.saveState({ messages: [] });
    await writeStarted;
    const { id } = await begin(client);
    const reading = collect(client, id);
    // Lets the run stream every chunk and queue its charge behind the held write.
    await new Promise((resolve) => setTimeout(resolve, 10));
    const resetting = client.resetState();
    release();
    await Promise.all([saving, resetting]);
    expect((await reading).at(-1)?.kind).toBe('run.cancelled');
    expect(await balanceOf(client)).toBe(INITIAL_SIMULATED_CREDITS);
  });

  it('refuses an estimate or start that was in progress', async () => {
    const { client } = setup();
    const request = makeRequest();
    const { estimateId } = await client.estimate(request);
    const pending = [
      codeOf(client.estimate(makeRequest())),
      codeOf(client.startRun({ request, estimateId })),
    ];
    await client.resetState();
    expect(await Promise.all(pending)).toEqual(['JOB_CANCELLED', 'JOB_CANCELLED']);
    expect(await balanceOf(client)).toBe(INITIAL_SIMULATED_CREDITS);
  });
});

describe('sample file', () => {
  it('downloads real bytes that match the descriptor', async () => {
    const { client } = setup();
    const [sample] = await client.listSampleArtifacts();
    if (!sample) throw new Error('No sample');
    const { artifact, bytes } = await client.downloadSampleArtifact(sample.id);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(artifact.sha256);
    expect(bytes.length).toBe(artifact.sizeBytes);
    expect(new TextDecoder().decode(bytes)).toContain('Contoh simulasi, bukan hasil AI.');
  });
});
