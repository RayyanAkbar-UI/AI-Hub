import {
  LocalStateSchema,
  simulatedCredits,
  type AiHubClient,
  type LocalState,
  type RunEvent,
  type TaskRequest,
  type TemporaryChat,
  type Uuid,
} from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import {
  createMemoryStateStore,
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
  type MockClientOptions,
  type StateStore,
} from '../src/index.ts';

const uuid = (): Uuid => crypto.randomUUID();
const PLANTED = 'tanda-obrolan-sementara';

const makeRequest = (changes: Partial<TaskRequest> = {}): TaskRequest => ({
  clientRequestId: uuid(),
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt: `Jelaskan ${PLANTED}`,
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(1_000) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'id' },
  isTemporary: true,
  ...changes,
});

/** A store that remembers every value that was ever written to it. */
const createSpy = () => {
  const inner = createMemoryStateStore();
  const written: string[] = [];
  let failure: Error | undefined;
  const store: StateStore = {
    read: () => inner.read(),
    update: async (change) => {
      if (failure) throw failure;
      await inner.update((current) => {
        const next = change(current);
        written.push(JSON.stringify(next));
        return next;
      });
    },
  };
  return {
    store,
    written,
    fail: (error: Error | undefined): void => {
      failure = error;
    },
    stored: async (): Promise<LocalState> => LocalStateSchema.parse(await inner.read()),
  };
};

const setup = (options: Partial<MockClientOptions> = {}) => {
  const spy = createSpy();
  const openTab = ({ isHeld = false } = {}) => {
    const gate = Promise.withResolvers<undefined>();
    let pauses = 0;
    const client = createMockClient({
      store: spy.store,
      pause: (signal) =>
        !isHeld || pauses++ === 0
          ? Promise.resolve()
          : Promise.race([
              gate.promise,
              new Promise<void>((resolve) =>
                signal.addEventListener('abort', () => resolve(), { once: true }),
              ),
            ]),
      ...options,
    });
    const store = client.temporaryChat;
    if (!store) throw new Error('The demo has a temporary chat');
    const seen: (TemporaryChat | null)[] = [];
    store.subscribe((chat) => seen.push(chat));
    return {
      client,
      seen,
      chat: () => seen.at(-1) ?? null,
      end: () => store.end(),
      release: () => gate.resolve(undefined),
    };
  };
  return { ...spy, openTab };
};

const prepare = async (client: AiHubClient, request: TaskRequest) => {
  const { epoch, draft } = await client.loadState();
  const { estimateId } = await client.estimate({ request, epoch });
  return { request, estimateId, epoch, draftEditId: draft.editId };
};
const begin = async (client: AiHubClient, request = makeRequest()) =>
  client.startRun(await prepare(client, request));
const collect = (client: AiHubClient, runId: Uuid): Promise<RunEvent[]> =>
  Array.fromAsync(client.subscribe(runId));
const refused = (code: string) => ({ data: { code } });
const textOf = (chat: TemporaryChat | null) =>
  chat?.messages.map(({ role, contentParts }) => [
    role,
    contentParts.map((part) => (part.type === 'text' ? part.text : '')).join(''),
  ]);

describe('a temporary chat in the demo', () => {
  it('is only in the memory of the page, and the balance is right', async () => {
    const { openTab, stored, written } = setup();
    const tab = openTab();
    expect(tab.seen).toEqual([null]);
    const { draft, epoch } = await tab.client.loadState();
    await tab.client.saveDraft({ draft: { ...draft, text: 'draf biasa' }, epoch });
    const before = await stored();

    const job = await begin(tab.client);
    expect(job).toMatchObject({ epoch, conversationId: tab.chat()?.conversation.id });
    const events = await collect(tab.client, job.id);
    expect(events.at(-1)?.kind).toBe('run.completed');
    const answer = events
      .map((event) => (event.kind === 'text.delta' ? event.payload.text : ''))
      .join('');
    expect(textOf(tab.chat())).toEqual([
      ['user', `Jelaskan ${PLANTED}`],
      ['assistant', answer],
    ]);

    const second = await begin(
      tab.client,
      makeRequest({ conversationId: job.conversationId, taskType: 'council' }),
    );
    await collect(tab.client, second.id);
    expect(tab.chat()?.messages).toHaveLength(6);

    // Only the balance has changed: 5 credits for the question and 15 for the council.
    expect(await stored()).toEqual({
      ...before,
      simulatedCreditBalance: INITIAL_SIMULATED_CREDITS - 20,
    });
    for (const value of written) {
      expect(value).not.toContain(PLANTED);
      expect(value).not.toContain(answer.slice(0, 20));
      expect(value).not.toContain(job.id);
      expect(value).not.toContain(job.conversationId);
    }
    // Another tab and a page that is loaded again know nothing of it.
    const other = openTab();
    await other.client.loadState();
    expect(other.seen).toEqual([null]);
    expect(JSON.stringify(await other.client.loadState())).not.toContain(PLANTED);
  });

  it('has one conversation: the first task begins it and the others name it', async () => {
    const { openTab } = setup();
    const tab = openTab();
    await expect(begin(tab.client, makeRequest({ conversationId: uuid() }))).rejects.toMatchObject(
      refused('INVALID_INPUT'),
    );
    // Two first tasks at once: only one of them can begin it.
    const both = await Promise.all([
      prepare(tab.client, makeRequest()),
      prepare(tab.client, makeRequest()),
    ]);
    const [first, second] = await Promise.allSettled(
      both.map((input) => tab.client.startRun(input)),
    );
    expect(first?.status).toBe('fulfilled');
    expect(second).toMatchObject({ status: 'rejected', reason: refused('INVALID_INPUT') });
    await expect(begin(tab.client)).rejects.toMatchObject(refused('INVALID_INPUT'));
    // A normal task may not go into it, and starts its own conversation.
    const conversationId = tab.chat()?.conversation.id ?? '';
    const { isTemporary: _, ...normal } = makeRequest({ conversationId });
    const job = await begin(tab.client, normal);
    if (!conversationId) throw new Error('A normal task has a conversation');
    expect(job.conversationId).not.toBe(conversationId);
    expect(tab.chat()?.messages.filter(({ role }) => role === 'user')).toHaveLength(1);
  });

  it('answers a question again and keeps the parts of an edited one', async () => {
    const { openTab, written } = setup();
    const tab = openTab();
    const { id, conversationId } = await begin(tab.client);
    await collect(tab.client, id);
    const questionId = tab.chat()?.messages[0]?.id ?? '';
    const again = await begin(tab.client, makeRequest({ conversationId, questionId }));
    await collect(tab.client, again.id);
    expect(tab.chat()?.messages.map(({ parentId }) => parentId)).toEqual([
      null,
      questionId,
      questionId,
    ]);
    await expect(
      begin(tab.client, makeRequest({ conversationId, parentId: uuid() })),
    ).rejects.toMatchObject(refused('INVALID_INPUT'));
    expect(written.join('')).not.toContain(PLANTED);
  });

  it('keeps the partial answer of a stopped and of a failed task, without a charge', async () => {
    const stopped = setup();
    const tab = stopped.openTab({ isHeld: true });
    const { id } = await begin(tab.client);
    for await (const event of tab.client.subscribe(id)) if (event.kind === 'text.delta') break;
    expect((await tab.client.cancel(id)).status).toBe('cancelled');
    expect(tab.chat()?.messages[1]).toMatchObject({ runId: id, ending: 'stopped' });

    const failed = setup({ scenario: () => 'provider_error' });
    const other = failed.openTab();
    const job = await begin(other.client);
    expect((await collect(other.client, job.id)).at(-1)?.kind).toBe('run.failed');
    expect(other.chat()?.messages[1]).toMatchObject({ ending: 'failed' });

    for (const { stored, written } of [stopped, failed]) {
      expect((await stored()).simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
      expect(written.join('')).not.toContain(PLANTED);
    }
  });

  it('is forgotten when it ends, together with a task that still runs', async () => {
    const { openTab, stored } = setup();
    const tab = openTab({ isHeld: true });
    const input = await prepare(tab.client, makeRequest());
    const { id, conversationId } = await tab.client.startRun(input);
    const events = collect(tab.client, id);
    await tab.end();
    expect(tab.chat()).toBeNull();
    expect((await events).at(-1)).toMatchObject({
      kind: 'run.cancelled',
      payload: { reason: 'deleted' },
    });
    tab.release();
    await expect(tab.client.startRun(input)).rejects.toMatchObject(refused('JOB_CANCELLED'));
    await expect(begin(tab.client, makeRequest({ conversationId }))).rejects.toMatchObject(
      refused('INVALID_INPUT'),
    );
    expect(tab.chat()).toBeNull();
    expect((await stored()).simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
    // Ending it twice is fine, and the next one is new.
    await tab.end();
    const next = await begin(tab.client);
    expect(next.conversationId).not.toBe(conversationId);
    expect(tab.chat()?.messages).toHaveLength(1);
  });

  it('is not begun by a start that was on its way when it ended', async () => {
    const { openTab } = setup();
    const tab = openTab();
    const start = tab.client.startRun(await prepare(tab.client, makeRequest()));
    await tab.end();
    await expect(start).rejects.toMatchObject(refused('JOB_CANCELLED'));
    expect(tab.seen).toEqual([null]);
  });

  it('ends when the data of the browser is reset, also by another tab', async () => {
    const { openTab } = setup();
    const tab = openTab({ isHeld: true });
    const { id } = await begin(tab.client);
    const events = collect(tab.client, id);
    await openTab().client.resetState();
    await tab.client.loadState();
    expect(tab.chat()).toBeNull();
    expect((await events).at(-1)).toMatchObject({ payload: { reason: 'reset' } });
  });

  it('stays when a normal conversation is deleted', async () => {
    const { openTab } = setup();
    const tab = openTab();
    const { isTemporary: _, ...normal } = makeRequest();
    const { conversationId, id } = await begin(tab.client, normal);
    const { epoch } = await tab.client.loadState();
    await collect(tab.client, id);
    await collect(tab.client, (await begin(tab.client)).id);
    await tab.client.deleteConversation({ id: conversationId ?? '', epoch });
    expect(tab.chat()?.messages).toHaveLength(2);
  });

  it('starts and charges a repeated request once', async () => {
    const { openTab, stored } = setup();
    const tab = openTab();
    const input = await prepare(tab.client, makeRequest());
    const jobs = await Promise.all([tab.client.startRun(input), tab.client.startRun(input)]);
    await collect(tab.client, jobs[0].id);
    expect(jobs[1].id).toBe(jobs[0].id);
    expect((await tab.client.startRun(input)).status).toBe('completed');
    expect(tab.chat()?.messages).toHaveLength(2);
    expect((await stored()).simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS - 5);
  });

  it('does not say that nothing was charged if the balance could not be stored', async () => {
    const { openTab, fail } = setup();
    const tab = openTab({ isHeld: true });
    const { id } = await begin(tab.client);
    fail(new Error('The disk is full'));
    tab.release();
    expect((await collect(tab.client, id)).at(-1)).toMatchObject({
      kind: 'run.failed',
      payload: { error: { code: 'UNKNOWN_USAGE' } },
    });
  });

  it('shares the credits with the other tasks of the page', async () => {
    const { openTab } = setup();
    const tab = openTab();
    const { epoch } = await tab.client.loadState();
    const request = makeRequest({
      maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(4) },
    });
    await expect(tab.client.estimate({ request, epoch })).rejects.toMatchObject(
      refused('QUOTA_EXCEEDED'),
    );
  });

  it('refuses a request ID that names a stored question, and the other way round', async () => {
    const { openTab, stored, written } = setup();
    const tab = openTab();
    const normal = makeRequest({ isTemporary: undefined, prompt: 'Biasa' });
    await collect(tab.client, (await begin(tab.client, normal)).id);
    const before = await stored();
    const { clientRequestId } = normal;
    // Also on a page that has not started this question itself.
    for (const { client, chat } of [tab, openTab()]) {
      await expect(begin(client, makeRequest({ clientRequestId }))).rejects.toMatchObject({
        data: { code: 'INVALID_INPUT', details: { reason: 'request_changed' } },
      });
      expect(chat()).toBeNull();
    }
    const own = makeRequest();
    await collect(tab.client, (await begin(tab.client, own)).id);
    await expect(
      begin(tab.client, { ...normal, clientRequestId: own.clientRequestId }),
    ).rejects.toMatchObject({ data: { details: { reason: 'request_changed' } } });
    expect((await stored()).messages).toEqual(before.messages);
    expect(written.join('\n')).not.toContain(PLANTED);
  });

  it('knows the cost of its tasks, also of a stopped one', async () => {
    const { openTab } = setup();
    const tab = openTab();
    const job = await begin(tab.client);
    await collect(tab.client, job.id);
    expect(await tab.client.costOf(job.id)).toEqual({ kind: 'simulated', simulatedCredits: 5 });
    const held = openTab({ isHeld: true });
    const stopped = await begin(held.client);
    await held.client.cancel(stopped.id);
    expect(await held.client.costOf(stopped.id)).toEqual({
      kind: 'simulated',
      simulatedCredits: 0,
    });
  });
});
