import {
  AiHubError,
  RunEventSchema,
  simulatedCredits,
  type AiHubClient,
  type Job,
  type Draft,
  type RunEvent,
  type TaskRequest,
} from '@ai-hub/contracts';
import {
  createMemoryStateStore,
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
  MOCK_RUN_COST,
  type StateStore,
} from '@ai-hub/mock-client';
import { describe, expect, it } from 'vitest';

/** Black-box checks of the service through its public contract (P0-03). */
const makeRequest = (changes: Partial<TaskRequest> = {}): TaskRequest => ({
  clientRequestId: crypto.randomUUID(),
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt: 'Jelaskan apa itu fotosintesis',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(1_000) },
  maxOutputTokens: 512,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'auto' },
  ...changes,
});

const createClient = (store: StateStore = createMemoryStateStore()): AiHubClient =>
  createMockClient({ store, pause: async () => undefined });

const storeWithBalance = async (balance: number): Promise<StateStore> => {
  const state = await createClient().loadState();
  return createMemoryStateStore({ ...state, simulatedCreditBalance: balance });
};

const start = async (client: AiHubClient, request = makeRequest()): Promise<Job> => {
  const { epoch, draft } = await client.loadState();
  const { estimateId } = await client.estimate({ request, epoch });
  return client.startRun({ request, estimateId, epoch, draftEditId: draft.editId });
};

const collect = async (client: AiHubClient, job: Job): Promise<RunEvent[]> => {
  const events: RunEvent[] = [];
  for await (const event of client.subscribe(job.id)) events.push(event);
  return events;
};

const finish = async (client: AiHubClient, job: Job): Promise<Job> => {
  await collect(client, job);
  return client.getJob(job.id);
};

const errorCode = (error: unknown): string =>
  error instanceof AiHubError ? error.data.code : String(error);

describe('credit limits', () => {
  it('lets 30 parallel attempts spend only what the balance covers', async () => {
    const affordable = 7;
    const store = await storeWithBalance(MOCK_RUN_COST * affordable + 3);
    const client = createClient(store);

    const attempts = await Promise.allSettled(Array.from({ length: 30 }, () => start(client)));
    const started = attempts.flatMap((item) => (item.status === 'fulfilled' ? [item.value] : []));
    const refused = attempts.flatMap((item) =>
      item.status === 'rejected' ? [errorCode(item.reason)] : [],
    );
    const finished = await Promise.all(started.map((job) => finish(client, job)));

    expect(started).toHaveLength(affordable);
    expect(new Set(refused)).toEqual(new Set(['QUOTA_EXCEEDED']));
    expect(finished.every(({ status }) => status === 'completed')).toBe(true);
    expect((await client.loadState()).simulatedCreditBalance).toBe(3);
  });

  it('never overdraws when two clients share one stored balance', async () => {
    const store = await storeWithBalance(MOCK_RUN_COST);
    const first = createClient(store);
    const second = createClient(store);
    const [firstJob, secondJob] = await Promise.all([start(first), start(second)]);
    const results = await Promise.all([finish(first, firstJob), finish(second, secondJob)]);

    expect(results.map(({ status }) => status).sort()).toEqual(['completed', 'failed']);
    expect((await first.loadState()).simulatedCreditBalance).toBe(0);
  });

  it('charges 30 copies of one request once', async () => {
    const client = createClient();
    const request = makeRequest();
    const { epoch, draft } = await client.loadState();
    const { estimateId } = await client.estimate({ request, epoch });
    const input = { request, estimateId, epoch, draftEditId: draft.editId };
    const jobs = await Promise.all(Array.from({ length: 30 }, () => client.startRun(input)));
    expect(new Set(jobs.map(({ id }) => id)).size).toBe(1);
    await Promise.all(jobs.map((job) => finish(client, job)));
    expect((await client.loadState()).simulatedCreditBalance).toBe(
      INITIAL_SIMULATED_CREDITS - MOCK_RUN_COST,
    );
  });

  it('refuses a balance smuggled into a draft', async () => {
    const client = createClient();
    const { epoch, draft: saved } = await client.loadState();
    const draft = { ...saved, simulatedCreditBalance: 999_999 } as Draft;
    expect(await client.saveDraft({ draft, epoch }).catch(errorCode)).toBe('INVALID_INPUT');
    expect((await client.loadState()).simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
  });
});

describe('run events', () => {
  it('stream text between one start and one end, and report the simulated charge', async () => {
    const client = createClient();
    const job = await start(client);
    const events = await collect(client, job);

    for (const event of events) expect(RunEventSchema.parse(event)).toEqual(event);
    expect(new Set(events.map(({ runId }) => runId))).toEqual(new Set([job.id]));
    expect(events.map(({ seq }) => seq)).toEqual(events.map((_event, index) => index + 1));

    const deltas = events.filter((event) => event.kind === 'text.delta');
    expect(deltas.length).toBeGreaterThan(1);
    expect(events.map(({ kind }) => kind)).toEqual([
      'run.started',
      ...deltas.map(({ kind }) => kind),
      'usage.reported',
      'run.completed',
    ]);
    expect(events[0]).toMatchObject({ payload: { modelId: 'mock-model-a', mode: 'mock' } });
    expect(events.at(-2)).toMatchObject({
      payload: {
        usage: {
          providerRequestId: null,
          status: 'confirmed',
          totalCharge: { kind: 'simulated', simulatedCredits: MOCK_RUN_COST },
        },
      },
    });

    // The finished message is the one that was streamed.
    const messageIds = new Set(deltas.map(({ payload }) => payload.messageId));
    expect(messageIds.size).toBe(1);
    expect(events.at(-1)).toMatchObject({ payload: { messageId: [...messageIds][0] } });
  });
});

describe('language switch', () => {
  it('does not turn a repeated request into a second task', async () => {
    const client = createClient();
    const request = makeRequest();
    const first = await start(client, request);
    const english = { ...request, language: { ...request.language, uiLocale: 'en' as const } };
    const again = await client.startRun({
      request: english,
      estimateId: first.estimateId,
      epoch: first.epoch,
      draftEditId: crypto.randomUUID(),
    });
    expect(again.id).toBe(first.id);
  });
});

describe('output limit of a model (QA-09)', () => {
  const codeOf = (attempt: Promise<unknown>): Promise<string> =>
    attempt.then(
      () => 'no error',
      (error: unknown) => (error instanceof AiHubError ? error.data.code : 'other error'),
    );

  it('is accepted itself, and anything above it is refused, for every model', async () => {
    const client = createClient();
    const { epoch } = await client.loadState();
    const models = await client.listModels();
    expect(models).toHaveLength(4);
    for (const { id: modelId, maxOutputTokens: limit } of models) {
      for (const [maxOutputTokens, expected] of [
        [limit, 'no error'],
        [limit + 1, 'INVALID_INPUT'],
        [limit + 1_000_000, 'INVALID_INPUT'],
      ] as const) {
        const request = makeRequest({ modelId, maxOutputTokens });
        expect(await codeOf(client.estimate({ request, epoch }))).toBe(expected);
      }
    }
  });

  it('cannot be raised between the estimate and the start', async () => {
    const client = createClient();
    const { epoch } = await client.loadState();
    for (const { id: modelId, maxOutputTokens } of await client.listModels()) {
      const request = makeRequest({ modelId, maxOutputTokens });
      const { estimateId } = await client.estimate({ request, epoch });
      const raised = { ...request, maxOutputTokens: maxOutputTokens + 1 };
      const start = client.startRun({
        request: raised,
        estimateId,
        epoch,
        draftEditId: crypto.randomUUID(),
      });
      expect(await codeOf(start)).toBe('INVALID_INPUT');
    }
    expect((await client.loadState()).messages).toEqual([]);
  });
});
