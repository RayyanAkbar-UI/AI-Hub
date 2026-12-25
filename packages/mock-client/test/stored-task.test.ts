import {
  LocalStateSchema,
  simulatedCredits,
  UuidSchema,
  type AiHubClient,
  type LocalState,
  type ModelDescriptor,
  type TaskRequest,
} from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import {
  createMemoryStateStore,
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
  MOCK_RUN_COST,
  type StateStore,
} from '../src/index.ts';
import { idFromRequest } from '../src/stored-task.ts';

const open = (store: StateStore, models?: () => readonly ModelDescriptor[]) =>
  createMockClient({
    store,
    ...(models && { models }),
    pause: async () => undefined,
    wait: (_milliseconds, signal) =>
      new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true })),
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
const idsIn = ({ messages }: LocalState): string[] => messages.map(({ id }) => id);

describe('the IDs that follow from a request', () => {
  it('are valid, always the same, and different for every purpose, request and epoch', () => {
    const seen = new Set<string>();
    const random = new Set<string>();
    for (let count = 0; count < 500; count += 1) {
      const [epoch, request] = [crypto.randomUUID(), crypto.randomUUID()];
      random.add(epoch).add(request);
      for (let index = 0; index < 8; index += 1) {
        const id = idFromRequest(epoch, request, index);
        expect(UuidSchema.safeParse(id).success).toBe(true);
        // A random ID has version 4, so none of these can ever meet one.
        expect(id.charAt(14)).toBe('8');
        expect(idFromRequest(epoch, request, index)).toBe(id);
        expect(idFromRequest(crypto.randomUUID(), request, index)).not.toBe(id);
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
    const client = open(store, () => []);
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
