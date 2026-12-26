import {
  AiHubError,
  isTerminalEvent,
  simulatedCredits,
  type AiHubClient,
  type ModelDescriptor,
  type RunEvent,
  type SuggestModelRequest,
  type TaskRequest,
} from '@ai-hub/contracts';
import { mockModels } from '@ai-hub/fixtures';
import { describe, expect, it } from 'vitest';
import {
  createMemoryStateStore,
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
  type MockClientOptions,
} from '../src/index.ts';

/* What P4-01 added: suggested models and the review of an answer. */

const wanted: SuggestModelRequest = {
  preference: 'economy',
  mode: 'mock',
  taskType: 'ask',
  maxOutputTokens: 100,
};

const makeRequest = (changes: Partial<TaskRequest> = {}): TaskRequest => ({
  clientRequestId: crypto.randomUUID(),
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt: 'Halo',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(100) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'id' },
  ...changes,
});
const suggested = (changes: Partial<TaskRequest> = {}) =>
  makeRequest({ modelId: 'mock-model-c', routePreference: 'economy', ...changes });

const setup = (options: Partial<MockClientOptions> = {}) =>
  createMockClient({ store: createMemoryStateStore(), pause: async () => undefined, ...options });

const quote = async (client: AiHubClient, request: TaskRequest) => {
  const { epoch, draft } = await client.loadState();
  const estimate = await client.estimate({ request, epoch });
  return { request, estimateId: estimate.estimateId, epoch, draftEditId: draft.editId };
};
const refusalOf = (attempt: Promise<unknown>) =>
  attempt.then(
    () => 'no error',
    (error: unknown) =>
      error instanceof AiHubError ? [error.data.code, error.data.details.reason] : error,
  );
const CHANGED = ['INVALID_INPUT', 'suggestion_changed'];
const answersOf = async (client: AiHubClient) =>
  (await client.loadState()).messages.filter(({ role }) => role === 'assistant');
const spentOf = async (client: AiHubClient): Promise<number> =>
  INITIAL_SIMULATED_CREDITS - (await client.loadState()).simulatedCreditBalance;

const switchOff = (id: string): readonly ModelDescriptor[] =>
  mockModels.map((model) =>
    model.id === id
      ? { ...model, enabled: false, unavailableReason: 'not_verified' as const }
      : model,
  );

/** What each stored answer says about its cost. */
const costsOf = async (client: AiHubClient) =>
  (await answersOf(client)).map(({ charge }) =>
    charge?.kind === 'simulated' ? charge.simulatedCredits : charge,
  );

describe('a suggested model in the demo', () => {
  it('is only suggested, for a task that the person can see the cost of', async () => {
    const client = setup();
    expect(await client.suggestModel?.(wanted)).toEqual({
      preference: 'economy',
      modelId: 'mock-model-c',
      reason: 'lowest_cost',
      answerCharge: { kind: 'simulated', simulatedCredits: 2 },
      capableModels: 4,
    });
    expect((await client.loadState()).messages).toEqual([]);
    const { id } = await client.startRun(await quote(client, suggested()));
    await Array.fromAsync(client.subscribe(id));
    expect(await answersOf(client)).toMatchObject([{ modelId: 'mock-model-c' }]);
    expect(await spentOf(client)).toBe(2);
  });

  it('is refused in another mode or for something that is not a task', async () => {
    const client = setup();
    const maybe = (changes: object) =>
      refusalOf(client.suggestModel?.({ ...wanted, ...changes }) ?? Promise.resolve());
    expect(await maybe({ mode: 'live' })).toEqual(['MODE_DISABLED', undefined]);
    expect(await maybe({ taskType: 'other' })).toEqual(['INVALID_INPUT', undefined]);
  });

  it('is asked for again for the estimate and for the start', async () => {
    let models = mockModels;
    const client = setup({ models: () => models });
    const { epoch } = await client.loadState();
    expect(
      await refusalOf(client.estimate({ request: suggested({ modelId: 'mock-model-a' }), epoch })),
    ).toEqual(CHANGED);

    const input = await quote(client, suggested());
    models = switchOff('mock-model-c');
    expect(await refusalOf(client.startRun(input))).toEqual(CHANGED);
    expect(await refusalOf(client.estimate({ request: input.request, epoch }))).toEqual(CHANGED);
    expect((await client.loadState()).messages).toEqual([]);
    expect(await spentOf(client)).toBe(0);

    // The same estimate is still good if the list is as it was.
    models = mockModels;
    const job = await client.startRun(input);
    models = switchOff('mock-model-c');
    // A repeated call finds the task, whatever the list says by now.
    expect((await client.startRun(input)).id).toBe(job.id);
    await Array.fromAsync(client.subscribe(job.id));
    expect(await spentOf(client)).toBe(2);
  });

  it('is never replaced by a cheaper one that the person can afford', async () => {
    const client = setup();
    const { epoch } = await client.loadState();
    const request = suggested({
      modelId: 'mock-model-d',
      routePreference: 'frontier',
      maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(11) },
    });
    expect(await refusalOf(client.estimate({ request, epoch }))).toEqual([
      'QUOTA_EXCEEDED',
      undefined,
    ]);
  });
});

it('the only answer of a task has the whole cost, with the tool', async () => {
  const client = setup();
  const request = makeRequest({
    taskType: 'research',
    toolPolicy: { allowedCapabilities: ['search'], requireApproval: true },
  });
  const { id } = await client.startRun(await quote(client, request));
  await Array.fromAsync(client.subscribe(id));
  expect(await spentOf(client)).toBe(10);
  expect(await costsOf(client)).toEqual([10]);
});

describe('a review in the demo', () => {
  const reviewed = makeRequest({ reviewModelId: 'mock-model-d' });
  const run = async (client: AiHubClient) => {
    const { id } = await client.startRun(
      await quote(client, { ...reviewed, clientRequestId: crypto.randomUUID() }),
    );
    return id;
  };

  it('has both prices in one estimate, and stores both answers', async () => {
    const client = setup();
    const { epoch } = await client.loadState();
    expect(await client.estimate({ request: reviewed, epoch })).toMatchObject({
      worstCaseCharge: { simulatedCredits: 17 },
      breakdown: [
        { modelId: 'mock-model-a', charge: { simulatedCredits: 5 } },
        { modelId: 'mock-model-d', stage: 'review', charge: { simulatedCredits: 12 } },
      ],
    });
    const events = await Array.fromAsync(client.subscribe(await run(client)));
    const answers = await answersOf(client);
    expect(answers.map(({ modelId, stage, ending }) => [modelId, stage, ending])).toEqual([
      ['mock-model-a', undefined, undefined],
      ['mock-model-d', 'review', undefined],
    ]);
    expect(events.at(-1)).toMatchObject({
      kind: 'run.completed',
      payload: { messageId: answers[0]?.id },
    });
    expect(JSON.stringify(answers[1])).toContain('hanya simulasi');
    expect(await spentOf(client)).toBe(17);
    expect(await costsOf(client)).toEqual([5, 12]);
  });

  it.each([
    ['the answer', null, 'run.failed', [[undefined, 'failed']], 0],
    [
      'the review',
      'review',
      'run.completed',
      [
        [undefined, undefined],
        ['review', 'failed'],
      ],
      5,
    ],
  ] as const)('that fails in %s', async (_name, failing, end, stored, cost) => {
    const client = setup({
      scenario: (_request, stage) => (stage === failing ? 'provider_error' : 'normal'),
    });
    const events = await Array.fromAsync(client.subscribe(await run(client)));
    expect(events.at(-1)?.kind).toBe(end);
    expect((await answersOf(client)).map(({ stage, ending }) => [stage, ending])).toEqual(stored);
    expect(await spentOf(client)).toBe(cost);
    expect(await costsOf(client)).toEqual(cost === 0 ? [undefined] : [cost, undefined]);
  });

  it.each([
    ['the answer', null, [[undefined, 'stopped']]],
    [
      'the review',
      'review',
      [
        [undefined, undefined],
        ['review', 'stopped'],
      ],
    ],
  ] as const)('that is stopped in %s costs nothing', async (_name, silent, stored) => {
    // Goes silent after its first text.
    const client = setup({
      scenario: (_request, stage) => (stage === silent ? 'timeout' : 'normal'),
    });
    const id = await run(client);
    const events: RunEvent[] = [];
    for await (const event of client.subscribe(id)) {
      events.push(event);
      const started = events.filter(({ kind }) => kind === 'answer.started').at(-1);
      const isOpen = started?.kind === 'answer.started' && started.payload.stage === silent;
      if (isTerminalEvent(event) || (isOpen && event.kind === 'text.delta')) break;
    }
    expect((await client.cancel(id)).status).toBe('cancelled');
    expect((await answersOf(client)).map(({ stage, ending }) => [stage, ending])).toEqual(stored);
    expect(await spentOf(client)).toBe(0);
    // Also not at an answer that was complete before the stop.
    expect((await costsOf(client)).every((charge) => charge === undefined)).toBe(true);
  });

  it('that is stopped before the first word of the review keeps it as stopped', async () => {
    let isReviewing = false;
    const client = setup({
      scenario: (_request, stage) => {
        isReviewing = stage === 'review';
        return 'normal';
      },
      pause: (signal) =>
        isReviewing && !signal.aborted
          ? new Promise((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            )
          : Promise.resolve(),
    });
    const id = await run(client);
    const events: RunEvent[] = [];
    for await (const event of client.subscribe(id)) {
      events.push(event);
      if (event.kind === 'answer.started' && event.payload.stage === 'review') break;
    }
    const [answerId, reviewId] = events.flatMap((event) =>
      event.kind === 'answer.started' ? [event.payload.messageId] : [],
    );
    await client.cancel(id);
    const [answer, review, ...others] = await answersOf(client);
    expect(others).toEqual([]);
    const text = events
      .map((event) => (event.kind === 'text.delta' ? event.payload.text : ''))
      .join('');
    expect(answer).toMatchObject({ id: answerId, contentParts: [{ type: 'text', text }] });
    expect(answer).not.toHaveProperty('ending');
    expect(review).toMatchObject({
      id: reviewId,
      modelId: 'mock-model-d',
      stage: 'review',
      ending: 'stopped',
      contentParts: [],
    });
    expect(await spentOf(client)).toBe(0);
  });
});
