import {
  CapabilitySchema,
  isTerminalEvent,
  LocalStateSchema,
  simulatedCredits,
  UuidSchema,
  type AiHubClient,
  type LocalState,
  type RunEvent,
  type TaskRequest,
} from '@ai-hub/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  createMemoryStateStore,
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
  MOCK_RUN_COST,
  type MockClientOptions,
  type StateStore,
} from '../src/index.ts';
import { idsOf, isOtherTask, isQuestionOf } from '../src/stored-task.ts';

const open = (store: StateStore, options: Partial<MockClientOptions> = {}) =>
  createMockClient({
    store,
    pause: async () => undefined,
    wait: (_milliseconds, signal) =>
      new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true })),
    ...options,
  });

const task = (prompt: string, changes: Partial<TaskRequest> = {}): TaskRequest => ({
  clientRequestId: crypto.randomUUID(),
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt,
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(100) },
  maxOutputTokens: 512,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'auto' },
  ...changes,
});

const start = async (client: AiHubClient, request: TaskRequest) => {
  const { epoch } = await client.loadState();
  const { estimateId } = await client.estimate({ request, epoch });
  return client.startRun({ request, estimateId, epoch, draftEditId: crypto.randomUUID() });
};
const ask = async (client: AiHubClient, request: TaskRequest) => {
  const job = await start(client, request);
  for await (const _event of client.subscribe(job.id));
  return client.getJob(job.id);
};
const spentIn = ({ simulatedCreditBalance }: LocalState): number =>
  INITIAL_SIMULATED_CREDITS - simulatedCreditBalance;
/** Sends a request without an estimate, as a page does that wants to find its task again. */
const find = async (client: AiHubClient, request: TaskRequest) => {
  const { epoch } = await client.loadState();
  const none = crypto.randomUUID();
  return client.startRun({ request, estimateId: none, epoch, draftEditId: none });
};
const CHANGED = { data: { code: 'INVALID_INPUT', details: { reason: 'request_changed' } } };
const idsIn = ({ messages }: LocalState): string[] => messages.map(({ id }) => id);

describe('the IDs that follow from a request', () => {
  it('are valid, always the same, and different for every purpose, request and epoch', () => {
    const seen = new Set<string>();
    const random = new Set<string>();
    for (let count = 0; count < 500; count += 1) {
      const [epoch, request] = [crypto.randomUUID(), crypto.randomUUID()];
      random.add(epoch).add(request);
      const listOf = (inEpoch: string, payload: string) => {
        const { question, run, answer } = idsOf(inEpoch, request, payload);
        return [question, run, ...[0, 1, 2, 3, 4, 5].map(answer)];
      };
      const ids = listOf(epoch, 'payload');
      expect(listOf(epoch, 'payload')).toEqual(ids);
      const [reset, changed] = [
        listOf(crypto.randomUUID(), 'payload'),
        listOf(epoch, 'another payload'),
      ];
      expect(isQuestionOf(ids[0] ?? '', request)).toBe(true);
      expect(isQuestionOf(request, request)).toBe(true);
      expect(isQuestionOf(epoch, request)).toBe(false);
      for (const [index, id] of ids.entries()) {
        expect(UuidSchema.safeParse(id).success).toBe(true);
        // A random ID has version 4, so none of these can ever meet one.
        expect(id.charAt(14)).toBe('8');
        expect(reset[index]).not.toBe(id);
        expect(isOtherTask(changed[index] ?? '', id)).toBe(true);
        expect(ids.some((other) => isOtherTask(other, id))).toBe(false);
        seen.add(id);
      }
    }
    expect(seen.size).toBe(4_000);
    expect([...random].some((id) => seen.has(id))).toBe(false);
  });
});

describe('ordinary questions with such IDs', () => {
  it('keep every version and every branch', async () => {
    const store = createMemoryStateStore();
    const client = open(store);
    const first = await ask(client, task('First'));
    const { conversationId } = first;
    if (!conversationId) throw new Error('No conversation');
    const [question] = (await client.loadState()).messages;
    if (!question) throw new Error('No question');
    // Answered again, and edited.
    const again = await ask(client, task('First', { conversationId, questionId: question.id }));
    await ask(client, task('Edited', { conversationId, parentId: question.parentId }));
    const state = await client.loadState();
    expect(new Set(idsIn(state)).size).toBe(5);
    expect(again.id).not.toBe(first.id);
    expect(state.messages.filter(({ parentId }) => parentId === question.id)).toHaveLength(2);
    expect(
      state.messages.filter(({ role, parentId }) => role === 'user' && parentId === null),
    ).toHaveLength(2);
    expect(spentIn(state)).toBe(3 * MOCK_RUN_COST);
    expect(LocalStateSchema.safeParse(await store.read()).success).toBe(true);
  });

  it('are asked and paid once if two tabs send the same request', async () => {
    const store = createMemoryStateStore();
    const [first, second] = [open(store), open(store)];
    const request = task('Once');
    const jobs = await Promise.all([ask(first, request), ask(second, request)]);
    expect(jobs[0].id).toBe(jobs[1].id);
    const state = await first.loadState();
    expect(state.messages).toHaveLength(2);
    expect(spentIn(state)).toBe(MOCK_RUN_COST);
  });

  it.each([
    ['one answer', {}, 1],
    ['a comparison', { taskType: 'compare', additionalModelIds: ['mock-model-b'] }, 2],
    ['a council', { taskType: 'council' }, 3],
    ['an answer with a review', { reviewModelId: 'mock-model-b' }, 2],
  ] as const)('are found again after a reload: %s', async (_name, changes, answers) => {
    const store = createMemoryStateStore();
    const request = task('Once', changes as Partial<TaskRequest>);
    const before = open(store);
    const job = await ask(before, request);
    const events = await Array.fromAsync(before.subscribe(job.id));
    const stored = await store.read();

    // The models have been switched off since.
    const client = open(store, { models: () => [] });
    const { epoch } = await client.loadState();
    const none = crypto.randomUUID();
    const found = await client.startRun({ request, estimateId: none, epoch, draftEditId: none });
    expect(found).toMatchObject({ id: job.id, conversationId: job.conversationId });
    const replayed = await Array.fromAsync(client.subscribe(found.id));
    expect(replayed.at(-1)).toMatchObject({
      kind: 'run.completed',
      payload: events.at(-1)?.payload,
    });
    const usageOf = (list: typeof events) =>
      list.flatMap((event) =>
        event.kind === 'usage.reported' ? [event.payload.usage.totalCharge] : [],
      );
    expect(usageOf(replayed)).toEqual(usageOf(events));
    expect((await client.loadState()).messages).toHaveLength(1 + answers);
    expect(await store.read()).toEqual(stored);
    // Without a stored task, the unknown estimate is refused.
    const other = task('Other');
    await expect(
      open(store).startRun({ request: other, estimateId: none, epoch, draftEditId: none }),
    ).rejects.toMatchObject({ data: { code: 'INVALID_INPUT' } });
  });

  it('start a new task after a reset', async () => {
    const client = open(createMemoryStateStore());
    const request = task('Again');
    const first = await ask(client, request);
    await client.resetState();
    const second = await ask(client, request);
    expect(second.id).not.toBe(first.id);
    const state = await client.loadState();
    expect(state.messages).toHaveLength(2);
    expect(spentIn(state)).toBe(MOCK_RUN_COST);
  });

  it('go on in a conversation that was stored with random IDs', async () => {
    const store = createMemoryStateStore();
    const writer = open(store);
    await ask(writer, task('Old'));
    await store.update((value) => {
      let text = JSON.stringify(value);
      for (const { id, runId } of (value as LocalState).messages) {
        text = text.replaceAll(id, crypto.randomUUID());
        if (runId) text = text.replaceAll(runId, crypto.randomUUID());
      }
      return JSON.parse(text) as unknown;
    });
    const client = open(store);
    const { messages, conversations } = await client.loadState();
    const conversationId = conversations[0]?.id ?? '';
    const questionId = messages[0]?.id ?? '';
    await ask(client, task('Old', { conversationId, questionId }));
    await ask(client, task('New', { conversationId }));
    const state = await client.loadState();
    expect(state.messages).toHaveLength(5);
    expect(new Set(idsIn(state)).size).toBe(5);
    expect(spentIn(state)).toBe(3 * MOCK_RUN_COST);
  });
});

describe('a request ID that is used again for something else', () => {
  const changes: readonly Partial<TaskRequest>[] = [
    { prompt: 'Something else' },
    { modelId: 'mock-model-b' },
    { taskType: 'council' },
    { reviewModelId: 'mock-model-b' },
    { maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(99) } },
  ];

  it('is refused by another tab after the task has ended', async () => {
    const store = createMemoryStateStore();
    const request = task('Once');
    const job = await ask(open(store), request);
    const stored = await store.read();
    for (const change of changes) {
      const client = open(store);
      const changed = { ...request, ...change };
      await expect(find(client, changed)).rejects.toMatchObject(CHANGED);
      // Also with an estimate of its own.
      await expect(start(client, changed)).rejects.toMatchObject(CHANGED);
      // The task itself can still be found by the same page.
      expect((await find(client, request)).id).toBe(job.id);
    }
    expect(await store.read()).toEqual(stored);
  });

  it('is refused by another tab while the task runs', async () => {
    const store = createMemoryStateStore();
    const request = task('Once');
    const gate = Promise.withResolvers<undefined>();
    const first = open(store, { pause: () => gate.promise });
    const job = await start(first, request);
    const stored = await store.read();
    for (const change of changes) {
      await expect(start(open(store), { ...request, ...change })).rejects.toMatchObject(CHANGED);
    }
    expect(await store.read()).toEqual(stored);
    gate.resolve(undefined);
    for await (const _event of first.subscribe(job.id));
    const state = await first.loadState();
    expect(state.messages).toHaveLength(2);
    expect(spentIn(state)).toBe(MOCK_RUN_COST);
  });

  it('is refused after a crash before the first answer, and the task itself goes on', async () => {
    const store = createMemoryStateStore();
    const request = task('Once');
    await start(open(store, { pause: () => new Promise(() => undefined) }), request);
    const client = open(store);
    await expect(find(client, { ...request, modelId: 'mock-model-b' })).rejects.toMatchObject(
      CHANGED,
    );
    const job = await find(client, request);
    for await (const _event of client.subscribe(job.id));
    const state = await client.loadState();
    expect(state.messages.map(({ modelId }) => modelId)).toEqual([null, 'mock-model-a']);
    expect(spentIn(state)).toBe(MOCK_RUN_COST);
  });

  it('is stored and paid once if a question is answered again in two tabs', async () => {
    const store = createMemoryStateStore();
    const writer = open(store);
    const { conversationId } = await ask(writer, task('First'));
    const questionId = (await writer.loadState()).messages[0]?.id ?? '';
    const again = task('First', { conversationId: conversationId ?? '', questionId });
    // Nothing is stored of a repeated answer until it ends, so both can begin.
    const gate = Promise.withResolvers<undefined>();
    const slow = open(store, { pause: () => gate.promise });
    const late = await start(slow, { ...again, modelId: 'mock-model-b' });
    const job = await ask(open(store), again);
    expect(job.status).toBe('completed');
    const stored = await store.read();
    gate.resolve(undefined);
    for await (const _event of slow.subscribe(late.id));
    expect(await slow.getJob(late.id)).toMatchObject({ status: 'failed', error: CHANGED.data });
    expect(await slow.costOf(late.id)).toEqual({ kind: 'simulated', simulatedCredits: 0 });
    expect(await store.read()).toEqual(stored);
    expect(spentIn(await writer.loadState())).toBe(2 * MOCK_RUN_COST);
    // The answer itself is found again.
    expect((await find(open(store), again)).id).toBe(job.id);
    expect(await store.read()).toEqual(stored);
  });
});

describe('a task that did not go well, found again after a reload', () => {
  const compare = {
    taskType: 'compare',
    additionalModelIds: ['mock-model-b'],
  } satisfies Partial<TaskRequest>;
  const review = { reviewModelId: 'mock-model-b' } satisfies Partial<TaskRequest>;
  /** The end of every answer, and of the task, without the reasons. */
  const endsOf = (events: readonly RunEvent[]) =>
    events.flatMap((event): object[] => {
      const { kind, payload } = event;
      if (kind === 'answer.started') return [];
      if (kind === 'answer.completed') return [{ kind, ...payload }];
      if (kind === 'answer.failed') return [{ kind, messageId: payload.messageId }];
      if (kind === 'usage.reported') return [{ kind, charge: payload.usage.totalCharge }];
      if (kind === 'run.completed') return [{ kind, ...payload }];
      return isTerminalEvent(event) ? [{ kind }] : [];
    });
  const startedIn = (events: readonly RunEvent[]) =>
    events.flatMap(({ kind, payload }) => (kind === 'answer.started' ? [payload] : []));
  const sorted = (list: ReturnType<typeof endsOf>) =>
    list.toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

  it.each([
    ['a comparison with a failed answer', compare, ['mock-model-b'], 'completed'],
    ['a comparison whose first answer failed', compare, ['mock-model-a'], 'completed'],
    ['a comparison without any answer', compare, ['mock-model-a', 'mock-model-b'], 'failed'],
    ['a council without its critique', { taskType: 'council' }, ['critique'], 'completed'],
    ['a council without its synthesis', { taskType: 'council' }, ['synthesis'], 'completed'],
    ['a council without its draft', { taskType: 'council' }, ['draft'], 'failed'],
    ['an answer without its review', review, ['review'], 'completed'],
    ['a review without its answer', review, ['mock-model-a'], 'failed'],
    ['one failed answer', {}, ['mock-model-a'], 'failed'],
  ] as const)('ends in the same way: %s', async (_name, changes, broken, status) => {
    const store = createMemoryStateStore();
    const request = task('Once', changes);
    const before = open(store, {
      scenario: ({ modelId }, stage) =>
        broken.some((name) => name === (stage ?? modelId)) ? 'provider_error' : 'normal',
    });
    const job = await ask(before, request);
    expect(job.status).toBe(status);
    const events = await Array.fromAsync(before.subscribe(job.id));
    const stored = await store.read();

    const client = open(store);
    const found = await find(client, request);
    const replayed = await Array.fromAsync(client.subscribe(found.id));
    expect(startedIn(replayed)).toEqual(startedIn(events));
    expect(sorted(endsOf(replayed))).toEqual(sorted(endsOf(events)));
    const after = await client.getJob(found.id);
    expect(after).toMatchObject({ id: job.id, status, resultRefs: job.resultRefs });
    expect(await client.costOf(job.id)).toEqual(await before.costOf(job.id));
    expect(await store.read()).toEqual(stored);
  });

  it('was stopped between two answers, and is not called complete', async () => {
    const store = createMemoryStateStore();
    const request = task('Once', { taskType: 'council' });
    const before = open(store);
    const job = await start(before, request);
    for await (const { kind } of before.subscribe(job.id)) {
      if (kind === 'answer.completed') await before.cancel(job.id);
    }
    const stored = await store.read();
    const client = open(store);
    const found = await find(client, request);
    const kinds = (await Array.fromAsync(client.subscribe(found.id))).map(({ kind }) => kind);
    expect(kinds.at(-1)).toBe('run.cancelled');
    expect(await client.costOf(found.id)).toEqual({ kind: 'simulated', simulatedCredits: 0 });
    expect(await store.read()).toEqual(stored);
  });

  it.each([
    ['a file', { taskType: 'create', outputFormat: 'docx' }, 'artifact.ready'],
    ['citations', { taskType: 'research', demoSample: 'coffee_habits' }, 'citation.added'],
    ['checked sources', { taskType: 'research', demoSample: 'coffee_habits' }, 'source.checked'],
  ] as const)('still names %s', async (_name, changes, kind) => {
    const store = createMemoryStateStore();
    const allowedCapabilities = CapabilitySchema.options;
    const request = task('Once', {
      ...changes,
      toolPolicy: { allowedCapabilities: [...allowedCapabilities], requireApproval: true },
    });
    const before = open(store);
    const job = await ask(before, request);
    const payloads = async (client: AiHubClient) =>
      (await Array.fromAsync(client.subscribe(job.id)))
        .filter((event) => event.kind === kind)
        .map(({ payload }) => payload);
    const expected = await payloads(before);
    expect(expected.length).toBeGreaterThan(0);
    const client = open(store);
    const found = await find(client, request);
    expect(await payloads(client)).toEqual(expected);
    expect((await client.getJob(found.id)).resultRefs).toEqual(job.resultRefs);
  });
});

describe('one task in two tabs that would end differently', () => {
  type End = 'completed' | 'failed' | 'stopped';
  /** A tab that has begun to answer. `end` lets it go to its own end. */
  const enter = async (store: StateStore, request: TaskRequest, end: End) => {
    const gate = Promise.withResolvers<undefined>();
    // A model that fails says nothing before.
    const free = end === 'failed' ? 0 : 2;
    let pauses = 0;
    const client = open(store, {
      pause: () => (++pauses > free ? gate.promise : Promise.resolve()),
      scenario: ({ modelId }) =>
        end === 'failed' && modelId === 'mock-model-a' ? 'provider_error' : 'normal',
    });
    const job = await start(client, request);
    await vi.waitFor(() => expect(pauses).toBeGreaterThan(free));
    return {
      client,
      id: job.id,
      end: async () => {
        if (end === 'stopped') await client.cancel(job.id);
        else gate.resolve(undefined);
        const events = await Array.fromAsync(client.subscribe(job.id));
        const { status, resultRefs } = await client.getJob(job.id);
        const answers = new Map(
          events.flatMap((event) =>
            event.kind === 'answer.completed' || event.kind === 'answer.failed'
              ? [[event.payload.messageId, event.kind]]
              : [],
          ),
        );
        const usage = events.filter(({ kind }) => kind === 'usage.reported');
        return {
          last: events.at(-1)?.kind,
          status,
          resultRefs,
          answers: [...answers].toSorted(),
          usage: usage.map(
            (event) => event.kind === 'usage.reported' && event.payload.usage.totalCharge,
          ),
          cost: await client.costOf(job.id),
        };
      },
    };
  };
  const compare = { taskType: 'compare', additionalModelIds: ['mock-model-b'] } as const;
  const ends = ['completed', 'failed', 'stopped'] as const;
  const cases = ends.flatMap((first) => ends.map((second) => [first, second] as const));

  it.each([
    ...cases.map(([first, second]) => ['one answer', {}, first, second] as const),
    ...cases.map(([first, second]) => ['a comparison', compare, first, second] as const),
  ])('tell the end that was stored first: %s, %o, %s before %s', async (_name, changes, a, b) => {
    const store = createMemoryStateStore();
    const request = task('Once', changes as Partial<TaskRequest>);
    const first = await enter(store, request, a);
    const second = await enter(store, request, b);
    expect(second.id).toBe(first.id);
    const winner = await first.end();
    const stored = await store.read();
    const loser = await second.end();
    // No event says that a single answer was stopped, and what was sent cannot be taken back.
    expect(a === 'stopped' ? { ...loser, answers: winner.answers } : loser).toEqual(winner);
    expect(await store.read()).toEqual(stored);
    const cost = winner.cost?.kind === 'simulated' ? winner.cost.simulatedCredits : undefined;
    expect(spentIn(await first.client.loadState())).toBe(cost);
    // Also after a reload.
    const reopened = open(store);
    const found = await find(reopened, request);
    expect(await reopened.getJob(found.id)).toMatchObject({
      status: winner.status,
      resultRefs: winner.resultRefs,
    });
    expect(await reopened.costOf(found.id)).toEqual(winner.cost);
    expect(await store.read()).toEqual(stored);
  });

  it.each([
    ['a comparison', compare, 2],
    ['a comparison with a failed answer', compare, 2, 'mock-model-b'],
    ['a council', { taskType: 'council' }, 3],
    ['an answer with a review', { reviewModelId: 'mock-model-b' }, 2],
  ] as const)(
    'cost nothing if one is stopped right after its last answer: %s',
    async (_name, changes, count, broken?: string) => {
      const store = createMemoryStateStore();
      const request = task('Once', changes as Partial<TaskRequest>);
      const scenario = ({ modelId }: TaskRequest) =>
        modelId === broken ? 'provider_error' : 'normal';
      const gate = Promise.withResolvers<undefined>();
      const late = open(store, { scenario, pause: () => gate.promise });
      await start(late, request);
      const first = open(store, { scenario });
      const { id } = await start(first, request);
      let ended = 0;
      for await (const { kind } of first.subscribe(id)) {
        if (kind === 'answer.completed' || kind === 'answer.failed') ended += 1;
        if (ended === count) {
          await first.cancel(id);
          break;
        }
      }
      const stored = await store.read();
      const { messages } = await first.loadState();
      const endings = messages.slice(1).map(({ ending }) => ending);
      expect(endings).toHaveLength(count);
      expect(endings.filter((ending) => ending === 'stopped')).toHaveLength(1);

      gate.resolve(undefined);
      const reopened = open(store);
      await find(reopened, request);
      for (const client of [first, late, reopened]) {
        const kinds = (await Array.fromAsync(client.subscribe(id))).map(({ kind }) => kind);
        expect(kinds.at(-1)).toBe('run.cancelled');
        expect(kinds).not.toContain('usage.reported');
        expect((await client.getJob(id)).status).toBe('cancelled');
        expect(await client.costOf(id)).toEqual({ kind: 'simulated', simulatedCredits: 0 });
        expect(spentIn(await client.loadState())).toBe(0);
      }
      expect(await store.read()).toEqual(stored);
    },
  );

  it('shows the rest of the answer that another tab has completed', async () => {
    const store = createMemoryStateStore();
    const request = task('Once');
    const first = await enter(store, request, 'completed');
    const second = await enter(store, request, 'stopped');
    await first.end();
    await second.end();
    const textIn = async (client: AiHubClient) =>
      (await Array.fromAsync(client.subscribe(first.id)))
        .map((event) => (event.kind === 'text.delta' ? event.payload.text : ''))
        .join('');
    expect(await textIn(second.client)).toBe(await textIn(first.client));
  });
});

describe('the cost of a task', () => {
  it('is what was really booked', async () => {
    const store = createMemoryStateStore();
    const client = open(store);
    const job = await ask(client, task('Halo'));
    const charge = (amount: number) => ({ kind: 'simulated', simulatedCredits: amount });
    expect(await client.costOf(job.id)).toEqual(charge(MOCK_RUN_COST));
    expect(await client.costOf(crypto.randomUUID())).toBeNull();
    const slow = createMockClient({ store, pause: () => new Promise(() => undefined) });
    const stopped = await start(slow, task('Stop'));
    expect(await slow.costOf(stopped.id)).toBeNull();
    await slow.cancel(stopped.id);
    expect(await slow.costOf(stopped.id)).toEqual(charge(0));
  });

  it('is unknown if nobody can tell whether the charge was stored', async () => {
    const store = createMemoryStateStore();
    let isBroken = false;
    const client = open({
      read: () => store.read(),
      update: async (change) => {
        await store.update((current) => change(current));
        if (isBroken) throw new Error('The disk is full');
      },
    });
    const job = await start(client, task('Halo'));
    isBroken = true;
    const kinds: string[] = [];
    for await (const { kind } of client.subscribe(job.id)) kinds.push(kind);
    expect(kinds.at(-1)).toBe('run.failed');
    expect(await client.costOf(job.id)).toBeNull();
  });
});
