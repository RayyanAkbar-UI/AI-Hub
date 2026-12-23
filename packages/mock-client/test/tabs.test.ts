import {
  AiHubError,
  LocalStateSchema,
  simulatedCredits,
  type AiHubClient,
  type Draft,
  type LocalState,
  type RunEvent,
  type StartRunInput,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import {
  createMemoryStateStore,
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
  MOCK_RUN_COST,
  mockAnswer,
  type StateStore,
  type TabSignal,
} from '../src/index.ts';

/*
 * Two clients on one store stand for two tabs. Each test forces one order of commits. The
 * numbers are the acceptance criteria in planning/P1-REMEDIATION-PLAN.md.
 */

type Operation = 'read' | 'update';

interface Hold {
  readonly operation: Operation;
  readonly when: 'before' | 'after';
  readonly reached: PromiseWithResolvers<undefined>;
  readonly released: PromiseWithResolvers<undefined>;
}

/** One tab's access to the shared store. The next read or update can be held or made to fail. */
const createTabStore = (shared: StateStore) => {
  const holds: Hold[] = [];
  const failures: ('not stored' | 'stored')[] = [];

  const run = async <T>(operation: Operation, action: () => Promise<T>): Promise<T> => {
    const index = holds.findIndex((hold) => hold.operation === operation);
    const [hold] = index === -1 ? [] : holds.splice(index, 1);
    const wait = async (when: Hold['when']): Promise<void> => {
      if (hold?.when !== when) return;
      hold.reached.resolve(undefined);
      await hold.released.promise;
    };
    await wait('before');
    const result = await action();
    await wait('after');
    return result;
  };

  const store: StateStore = {
    read: () => run('read', () => shared.read()),
    update: (change) =>
      run('update', async () => {
        const failure = failures.shift();
        if (failure === 'not stored') throw new Error('disk full');
        await shared.update(change);
        if (failure === 'stored') throw new Error('connection lost');
      }),
  };
  return {
    store,
    failNextUpdates: (...next: typeof failures) => failures.push(...next),
    /** `before` holds the transaction itself, `after` only the news that it is done. */
    holdNext: (operation: Operation, when: Hold['when']) => {
      const hold: Hold = {
        operation,
        when,
        reached: Promise.withResolvers(),
        released: Promise.withResolvers(),
      };
      holds.push(hold);
      return { reached: hold.reached.promise, release: () => hold.released.resolve(undefined) };
    },
  };
};

const createSignals = () => {
  const subscribers = new Map<object, () => void>();
  return (): TabSignal => {
    const self = {};
    return {
      post: () => {
        for (const [owner, notify] of subscribers) if (owner !== self) queueMicrotask(notify);
      },
      subscribe: (listener) => {
        subscribers.set(self, listener);
        return () => subscribers.delete(self);
      },
    };
  };
};

interface TabOptions {
  /** Runs wait before every chunk until `releaseRuns` is called. */
  readonly holdRuns?: boolean;
}

const setup = ({ signals = false, initial }: { signals?: boolean; initial?: unknown } = {}) => {
  const shared = createMemoryStateStore(initial);
  const connect = createSignals();
  const openTab = ({ holdRuns = false }: TabOptions = {}) => {
    const gate = Promise.withResolvers<undefined>();
    if (!holdRuns) gate.resolve(undefined);
    const { store, ...control } = createTabStore(shared);
    const client = createMockClient({
      store,
      ...(signals ? { signal: connect() } : {}),
      pause: (signal) =>
        Promise.race([
          gate.promise,
          new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          ),
        ]),
    });
    return { client, store, ...control, releaseRuns: () => gate.resolve(undefined) };
  };
  const stored = async (): Promise<LocalState> => LocalStateSchema.parse(await shared.read());
  return { shared, openTab, stored };
};

const makeRequest = (prompt = 'Jelaskan apa itu fotosintesis'): TaskRequest => ({
  clientRequestId: crypto.randomUUID(),
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt,
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(1_000) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'id' },
});

const quote = async (client: AiHubClient, request = makeRequest()): Promise<StartRunInput> => {
  const { epoch, draft } = await client.loadState();
  const { estimateId } = await client.estimate({ request, epoch });
  return { request, estimateId, epoch, draftEditId: draft.editId };
};

const begin = async (client: AiHubClient, prompt?: string) =>
  client.startRun(await quote(client, makeRequest(prompt)));

const collect = (client: AiHubClient, runId: Uuid): Promise<RunEvent[]> =>
  Array.fromAsync(client.subscribe(runId));

const runToEnd = async (client: AiHubClient, prompt?: string): Promise<RunEvent[]> =>
  collect(client, (await begin(client, prompt)).id);

const makeDraft = (text: string): Draft => ({
  text,
  taskType: 'ask',
  modelId: null,
  editId: crypto.randomUUID(),
});

const saveDraft = async (client: AiHubClient, text: string): Promise<Draft> => {
  const draft = makeDraft(text);
  await client.saveDraft({ draft, epoch: (await client.loadState()).epoch });
  return draft;
};

const codeOf = (action: Promise<unknown>): Promise<string> =>
  action.then(
    () => 'no error',
    (error: unknown) => (error instanceof AiHubError ? error.data.code : String(error)),
  );

const ANSWER = mockAnswer.id.join('');
const textsOf = ({ messages }: LocalState): string[] =>
  messages.map(({ contentParts: [part] }) => (part?.type === 'text' ? part.text : ''));
const lastOf = (events: readonly RunEvent[]) => events.at(-1);
const cancelledBy = (reason: string) => ({ kind: 'run.cancelled', payload: { reason } });

const AFTER_ONE_RUN = INITIAL_SIMULATED_CREDITS - MOCK_RUN_COST;

describe('data restoration', () => {
  it('R2-1, R2-2: lets nothing of an old tab into the state after a reset', async () => {
    const { openTab, stored } = setup();
    const a = openTab();
    const b = openTab({ holdRuns: true });
    const input = await quote(b.client);
    await saveDraft(b.client, 'Draf lama');
    const { id } = await begin(b.client, 'Pertanyaan lama');

    const fresh = await a.client.resetState();
    const stopping = b.client.cancel(id);
    const refused = [
      codeOf(b.client.saveDraft({ draft: makeDraft('Draf lama 2'), epoch: input.epoch })),
      codeOf(b.client.startRun(input)),
      codeOf(b.client.estimate(input)),
    ];
    expect(await Promise.all(refused)).toEqual(['STATE_RESET', 'STATE_RESET', 'STATE_RESET']);
    expect((await stopping).status).toBe('cancelled');
    b.releaseRuns();
    expect(await b.client.loadState()).toEqual(fresh);
    expect(await stored()).toEqual(fresh);
    expect(fresh).toMatchObject({ messages: [], conversations: [], origin: 'new' });
    expect(fresh.epoch).not.toBe(input.epoch);
  });

  it('R2-3: refuses an old draft that waits in the queue, and one that is sent later', async () => {
    const { openTab, stored } = setup();
    const a = openTab();
    const b = openTab();
    const { epoch } = await b.client.loadState();
    const hold = b.holdNext('update', 'before');
    const waiting = codeOf(b.client.saveDraft({ draft: makeDraft('Satu'), epoch }));
    const behind = codeOf(b.client.saveDraft({ draft: makeDraft('Dua'), epoch }));
    await hold.reached;
    await a.client.resetState();
    hold.release();
    expect(await Promise.all([waiting, behind])).toEqual(['STATE_RESET', 'STATE_RESET']);
    expect(await codeOf(b.client.saveDraft({ draft: makeDraft('Tiga'), epoch }))).toBe(
      'STATE_RESET',
    );
    expect((await stored()).draft.text).toBe('');
  });

  it('R2-4: refuses a start when the reset came after the estimate', async () => {
    const { openTab, stored } = setup();
    const a = openTab();
    const b = openTab();
    const input = await quote(b.client);
    const fresh = await a.client.resetState();
    expect(await codeOf(b.client.startRun(input))).toBe('STATE_RESET');
    expect(await stored()).toEqual(fresh);
  });

  it('R2-4: refuses an old estimate in the new epoch, before anything told this tab', async () => {
    const { openTab, stored } = setup();
    const a = openTab();
    const b = openTab();
    const input = await quote(b.client);
    const fresh = await a.client.resetState();
    // The first call of this tab since the reset. It has not read the new state yet.
    const mixed = { ...input, epoch: fresh.epoch, draftEditId: fresh.draft.editId };
    expect(await codeOf(b.client.startRun(mixed))).toBe('INVALID_INPUT');
    expect(await stored()).toEqual(fresh);
  });

  it('R2-4: refuses a start when the reset came just before its commit', async () => {
    const { openTab, stored } = setup();
    const a = openTab();
    const b = openTab();
    const input = await quote(b.client);
    const hold = b.holdNext('update', 'before');
    const starting = codeOf(b.client.startRun(input));
    await hold.reached;
    const fresh = await a.client.resetState();
    hold.release();
    expect(await starting).toBe('STATE_RESET');
    expect(await stored()).toEqual(fresh);
  });
});

describe('lost messages', () => {
  it('R2-5, R2-14: keeps and charges runs of two tabs, one after another', async () => {
    const { openTab, stored } = setup();
    const a = openTab();
    const b = openTab();
    await Promise.all([a.client.loadState(), b.client.loadState()]);
    await runToEnd(a.client, 'Dari A');
    await runToEnd(b.client, 'Dari B');
    const state = await stored();
    expect(textsOf(state)).toEqual(['Dari A', ANSWER, 'Dari B', ANSWER]);
    expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS - 2 * MOCK_RUN_COST);
  });

  it('R2-5, R2-6, R2-14: lists each answer after its own question for runs at the same time', async () => {
    const { openTab, stored } = setup();
    const a = openTab({ holdRuns: true });
    const b = openTab({ holdRuns: true });
    const first = await begin(a.client, 'Dari A');
    const second = await begin(b.client, 'Dari B');
    expect(textsOf(await stored())).toEqual(['Dari A', 'Dari B']);
    b.releaseRuns();
    await collect(b.client, second.id);
    expect(textsOf(await stored())).toEqual(['Dari A', 'Dari B', ANSWER]);
    a.releaseRuns();
    await collect(a.client, first.id);

    const state = await stored();
    expect(textsOf(state)).toEqual(['Dari A', ANSWER, 'Dari B', ANSWER]);
    const [questionA, answerA, questionB, answerB] = state.messages;
    expect(answerA?.parentId).toBe(questionA?.id);
    expect(answerB?.parentId).toBe(questionB?.id);
    expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS - 2 * MOCK_RUN_COST);
  });

  it('R2-7: clears the submitted draft, but not a newer one from either tab', async () => {
    for (const newerFrom of ['same tab', 'other tab', 'nobody'] as const) {
      const { openTab, stored } = setup();
      const a = openTab();
      const b = openTab();
      const submitted = await saveDraft(a.client, 'Tugas');
      const input = { ...(await quote(a.client)), draftEditId: submitted.editId };
      if (newerFrom === 'same tab') await saveDraft(a.client, 'Lebih baru');
      if (newerFrom === 'other tab') await saveDraft(b.client, 'Lebih baru');
      const { id } = await a.client.startRun(input);
      const expected = newerFrom === 'nobody' ? '' : 'Lebih baru';
      expect((await stored()).draft.text).toBe(expected);
      await collect(a.client, id);
      expect((await stored()).draft.text).toBe(expected);
    }
  });

  it('R2-7: keeps the draft of a refused start', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    const { editId } = await saveDraft(client, 'Tugas');
    const input = { ...(await quote(client)), draftEditId: editId, estimateId: editId };
    expect(await codeOf(client.startRun(input))).toBe('INVALID_INPUT');
    expect(await stored()).toMatchObject({ draft: { text: 'Tugas' }, messages: [] });
  });
});

describe('incorrect charges', () => {
  it('R2-9: refuses a completion when the reset was stored first', async () => {
    const { openTab, stored } = setup();
    const a = openTab();
    const b = openTab({ holdRuns: true });
    const { id } = await begin(b.client);
    const reading = collect(b.client, id);
    const hold = b.holdNext('update', 'before');
    b.releaseRuns();
    await hold.reached;
    const fresh = await a.client.resetState();
    hold.release();
    const events = await reading;
    expect(lastOf(events)).toMatchObject(cancelledBy('reset'));
    expect(events.some(({ kind }) => kind === 'usage.reported')).toBe(false);
    expect(await stored()).toEqual(fresh);
  });

  it('R2-10: completes a run whose completion was stored before the reset', async () => {
    const { openTab, stored } = setup();
    const a = openTab();
    const b = openTab({ holdRuns: true });
    const { id } = await begin(b.client);
    const reading = collect(b.client, id);
    const hold = b.holdNext('update', 'after');
    b.releaseRuns();
    await hold.reached;
    expect((await stored()).simulatedCreditBalance).toBe(AFTER_ONE_RUN);
    const fresh = await a.client.resetState();
    hold.release();
    expect(lastOf(await reading)?.kind).toBe('run.completed');
    expect(await stored()).toEqual(fresh);
    expect(fresh).toMatchObject({
      messages: [],
      simulatedCreditBalance: INITIAL_SIMULATED_CREDITS,
    });
  });

  it('R2-11: a stop after the completion changes nothing', async () => {
    const { openTab, stored } = setup();
    const { client, holdNext, releaseRuns } = openTab({ holdRuns: true });
    const { id } = await begin(client, 'Tugas');
    const reading = collect(client, id);
    const hold = holdNext('update', 'before');
    releaseRuns();
    await hold.reached;
    const stopping = client.cancel(id);
    hold.release();
    expect((await stopping).status).toBe('completed');
    expect(lastOf(await reading)?.kind).toBe('run.completed');
    const state = await stored();
    expect(textsOf(state)).toEqual(['Tugas', ANSWER]);
    expect(state.simulatedCreditBalance).toBe(AFTER_ONE_RUN);
  });

  it('R2-11: a completion after the stop changes nothing', async () => {
    const { shared, stored } = setup();
    // Lets every chunk but the last one through.
    const last = Promise.withResolvers<undefined>();
    const reachedLast = Promise.withResolvers<undefined>();
    let chunk = 0;
    const tab = createTabStore(shared);
    const client = createMockClient({
      store: tab.store,
      pause: async () => {
        chunk += 1;
        if (chunk < mockAnswer.id.length) return;
        reachedLast.resolve(undefined);
        await last.promise;
      },
    });
    const { id } = await begin(client, 'Tugas');
    const reading = collect(client, id);
    await reachedLast.promise;
    const hold = tab.holdNext('update', 'before');
    const stopping = client.cancel(id);
    await hold.reached;
    last.resolve(undefined);
    hold.release();
    expect((await stopping).status).toBe('cancelled');
    expect(lastOf(await reading)).toMatchObject(cancelledBy('user'));
    expect((await client.getJob(id)).status).toBe('cancelled');
    const state = await stored();
    expect(textsOf(state)).toEqual(['Tugas', mockAnswer.id.slice(0, -1).join('')]);
    expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
  });

  it('R2-12: starts, stores and charges a duplicate once, at the same time and as a retry', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    const input = await quote(client);
    const [first, second] = await Promise.all([client.startRun(input), client.startRun(input)]);
    const third = await client.startRun(input);
    await collect(client, first.id);
    const fourth = await client.startRun(input);
    expect([second.id, third.id, fourth.id]).toEqual([first.id, first.id, first.id]);
    const other = { ...input, request: { ...input.request, prompt: 'Lain' } };
    expect(await codeOf(client.startRun(other))).toBe('INVALID_INPUT');
    const state = await stored();
    expect(state.messages).toHaveLength(2);
    expect(state.simulatedCreditBalance).toBe(AFTER_ONE_RUN);
  });

  it.each(['finished', 'unfinished'])(
    'R2-12: refuses a retry of a %s run after a reset, before anything told this tab',
    async (progress) => {
      const { openTab, stored } = setup();
      const a = openTab();
      const b = openTab({ holdRuns: progress === 'unfinished' });
      const input = await quote(b.client);
      const { id } = await b.client.startRun(input);
      const reading = collect(b.client, id);
      if (progress === 'finished') await reading;
      const fresh = await a.client.resetState();
      const retries = [codeOf(b.client.startRun(input)), codeOf(b.client.startRun(input))];
      expect(await Promise.all(retries)).toEqual(['STATE_RESET', 'STATE_RESET']);
      b.releaseRuns();
      expect(lastOf(await reading)).toMatchObject(
        progress === 'finished' ? { kind: 'run.completed' } : cancelledBy('reset'),
      );
      expect(await stored()).toEqual(fresh);
    },
  );

  it.each(['stored', 'not stored'] as const)(
    'R2-12: retries a start that failed and was %s, with one message and one charge',
    async (outcome) => {
      const { openTab, stored } = setup();
      const { client, failNextUpdates } = openTab();
      const input = await quote(client);
      failNextUpdates(outcome);
      expect(await codeOf(client.startRun(input))).toMatch(/^Error/);
      const other = { ...input, request: { ...input.request, prompt: 'Lain' } };
      expect(await codeOf(client.startRun(other))).toBe('INVALID_INPUT');
      const { id } = await client.startRun(input);
      expect(lastOf(await collect(client, id))?.kind).toBe('run.completed');
      const state = await stored();
      expect(state.messages).toHaveLength(2);
      expect(state.conversations).toHaveLength(1);
      expect(state.simulatedCreditBalance).toBe(AFTER_ONE_RUN);
    },
  );

  it('R2-13: never stores a charge without its answer, or an answer without its charge', async () => {
    const { shared, openTab } = setup();
    const { client, store } = openTab();
    const states: LocalState[] = [];
    const original = store.update.bind(store);
    store.update = async (change) => {
      await original(change);
      states.push(LocalStateSchema.parse(await shared.read()));
    };
    await runToEnd(client, 'Satu');
    await runToEnd(client, 'Dua');
    const answers = ({ messages }: LocalState) =>
      messages.filter(({ role }) => role === 'assistant').length;
    expect(states.map(answers)).toContain(2);
    for (const state of states) {
      expect(state.simulatedCreditBalance).toBe(
        INITIAL_SIMULATED_CREDITS - MOCK_RUN_COST * answers(state),
      );
    }
  });

  it('R2-13: stores neither the charge nor the answer if the completion cannot be written', async () => {
    const { openTab, stored } = setup();
    const { client, failNextUpdates, releaseRuns } = openTab({ holdRuns: true });
    const { id } = await begin(client, 'Tugas');
    const before = await stored();
    failNextUpdates('not stored', 'not stored');
    releaseRuns();
    expect(lastOf(await collect(client, id))).toMatchObject({
      kind: 'run.failed',
      payload: { error: { code: 'UNKNOWN_USAGE' } },
    });
    expect((await client.getJob(id)).status).toBe('failed');
    expect(await stored()).toEqual(before);
  });

  it('R2-13: does not repeat a completion that was stored but reported as failed', async () => {
    const { openTab, stored } = setup();
    const { client, failNextUpdates, releaseRuns } = openTab({ holdRuns: true });
    const { id } = await begin(client, 'Tugas');
    failNextUpdates('stored');
    releaseRuns();
    expect(lastOf(await collect(client, id))?.kind).toBe('run.completed');
    const state = await stored();
    expect(textsOf(state)).toEqual(['Tugas', ANSWER]);
    expect(state.simulatedCreditBalance).toBe(AFTER_ONE_RUN);
  });

  it('reports a stop whose partial answer cannot be stored, and charges nothing', async () => {
    const { openTab, stored } = setup();
    const { client, failNextUpdates } = openTab({ holdRuns: true });
    const { id } = await begin(client, 'Tugas');
    failNextUpdates('not stored');
    expect(await codeOf(client.cancel(id))).toMatch(/^Error/);
    expect((await client.getJob(id)).status).toBe('cancelled');
    expect((await stored()).simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
  });

  it('R2-15: completes exactly one of two runs that compete for the last credits', async () => {
    const { shared, openTab, stored } = setup();
    const a = openTab({ holdRuns: true });
    const b = openTab({ holdRuns: true });
    const state = await a.client.loadState();
    await shared.update(() => ({ ...state, simulatedCreditBalance: MOCK_RUN_COST }));
    const first = await begin(a.client, 'Dari A');
    const second = await begin(b.client, 'Dari B');
    const reading = [collect(a.client, first.id), collect(b.client, second.id)];
    a.releaseRuns();
    b.releaseRuns();
    const ends = (await Promise.all(reading)).map(lastOf);
    expect(ends.map((event) => event?.kind).sort()).toEqual(['run.completed', 'run.failed']);
    expect(ends.find((event) => event?.kind === 'run.failed')).toMatchObject({
      payload: { error: { code: 'QUOTA_EXCEEDED' } },
    });
    const after = await stored();
    expect(after.simulatedCreditBalance).toBe(0);
    expect(textsOf(after).filter((text) => text === ANSWER)).toHaveLength(1);
  });
});

describe('synchronization', () => {
  const watch = (client: AiHubClient) => {
    const seen: LocalState[] = [];
    const errors: unknown[] = [];
    client.subscribeState({
      onState: (state) => seen.push(state),
      onError: (error) => errors.push(error),
    });
    return { seen, errors };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  it('R2-16: delivers the changes of another tab without being asked', async () => {
    const { openTab, stored } = setup({ signals: true });
    const a = openTab();
    const b = openTab();
    const { seen } = watch(b.client);
    await settle();
    await runToEnd(a.client, 'Dari A');
    await settle();
    expect(seen.at(-1)).toEqual(await stored());
    expect(textsOf(await stored())).toEqual(['Dari A', ANSWER]);
  });

  it.each(['the same epoch', 'a new epoch'])(
    'R2-17: never shows a delayed read after a newer state, within %s',
    async (scope) => {
      const { openTab, stored } = setup({ signals: true });
      const a = openTab();
      const b = openTab();
      const { seen } = watch(b.client);
      await settle();
      const hold = b.holdNext('read', 'after');
      const reading = b.client.loadState();
      await hold.reached;
      if (scope === 'a new epoch') await a.client.resetState();
      else await runToEnd(a.client, 'Dari A');
      // The own write of this tab has to wait behind its older read.
      const { epoch } = await stored();
      const draft = makeDraft('Dari B');
      const saving = b.client.saveDraft({ draft, epoch });
      // Time enough to overtake the read, if nothing kept them in order.
      await settle();
      hold.release();
      await Promise.all([reading, saving]);
      await settle();
      const latest = await stored();
      expect(latest.draft).toEqual(draft);
      const firstNew = seen.findIndex((state) => state.draft.text === 'Dari B');
      expect(firstNew).toBeGreaterThan(0);
      for (const state of seen.slice(firstNew)) expect(state).toEqual(latest);
    },
  );

  it('R2-18: keeps a run from before the reset away from the run after it', async () => {
    const { openTab, stored } = setup();
    const a = openTab();
    const b = openTab({ holdRuns: true });
    const old = await begin(b.client, 'Lama');
    const reading = collect(b.client, old.id);
    await a.client.resetState();
    // Nothing told this tab about the reset. Its own next read finds out.
    await b.client.loadState();
    const events = await reading;
    expect(lastOf(events)).toMatchObject(cancelledBy('reset'));

    const next = await begin(b.client, 'Baru');
    b.releaseRuns();
    expect(lastOf(await collect(b.client, next.id))?.kind).toBe('run.completed');
    expect(events.filter(({ kind }) => kind === 'text.delta')).toEqual([]);
    const state = await stored();
    expect(textsOf(state)).toEqual(['Baru', ANSWER]);
    expect(state.simulatedCreditBalance).toBe(AFTER_ONE_RUN);
  });

  it('stops a stale run as soon as the signal arrives', async () => {
    const { openTab } = setup({ signals: true });
    const a = openTab();
    const b = openTab({ holdRuns: true });
    const { id } = await begin(b.client);
    const reading = collect(b.client, id);
    await a.client.resetState();
    expect(lastOf(await reading)).toMatchObject(cancelledBy('reset'));
  });

  it('delivers the new state when a write is refused, without any signal', async () => {
    const { openTab } = setup();
    const a = openTab();
    const b = openTab();
    const { seen } = watch(b.client);
    const { epoch } = await b.client.loadState();
    const fresh = await a.client.resetState();
    expect(await codeOf(b.client.saveDraft({ draft: makeDraft('Lama'), epoch }))).toBe(
      'STATE_RESET',
    );
    expect(seen.at(-1)).toEqual(fresh);
  });

  it('reports a state that cannot be read to the interface', async () => {
    const { openTab } = setup({ initial: { schemaVersion: 99 } });
    const { seen, errors } = watch(openTab().client);
    await settle();
    expect(seen).toEqual([]);
    expect(errors).toMatchObject([{ data: { code: 'VALIDATION_FAILED' } }]);
  });

  it('gives two tabs that open an empty store at the same time one epoch', async () => {
    const { openTab } = setup();
    const [a, b] = await Promise.all([openTab().client.loadState(), openTab().client.loadState()]);
    expect(b).toEqual(a);
  });
});
