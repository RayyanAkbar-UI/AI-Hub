import {
  AiHubError,
  LocalStateSchema,
  simulatedCredits,
  type AiHubClient,
  type Job,
  type LocalState,
  type StartRunInput,
  type TaskRequest,
} from '@ai-hub/contracts';
import {
  createMemoryStateStore,
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
  MOCK_RUN_COST,
  type StateStore,
  type TabSignal,
} from '@ai-hub/mock-client';
import { describe, expect, it } from 'vitest';

/*
 * P1-R3: three tabs start, stop, reset and edit in random order on one store. The seed is in
 * the test name, so a failure can be repeated. Every commit is checked, not only the end.
 */

const TABS = 3;
const STEPS = 60;
const SEEDS = Array.from({ length: 50 }, (_, index) => index + 1);

/** mulberry32 */
const createRandom = (seed: number) => {
  let state = seed;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return { next, below: (limit: number) => Math.floor(next() * limit) };
};

const turns = async (count: number): Promise<void> => {
  for (let turn = 0; turn < count; turn += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
};

/** Prompts and drafts name the epoch of the screen they were written on. */
const tagged = (epoch: string, n: number): string => `${epoch} ${n}`;
const textOf = (message: LocalState['messages'][number]): string => {
  const [part] = message.contentParts;
  return part?.type === 'text' ? part.text : '';
};

/** Compares each commit with the one before it. */
const checkCommit = (before: LocalState, after: LocalState, seen: Set<string>): void => {
  if (after.epoch !== before.epoch) {
    expect(seen.has(after.epoch), 'an old epoch never returns').toBe(false);
    seen.add(after.epoch);
    expect(after).toMatchObject({ messages: [], conversations: [], draft: { text: '' } });
    expect(after.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
    return;
  }
  const kept = new Map(after.messages.map((message) => [message.id, message]));
  for (const message of before.messages) expect(kept.get(message.id)).toEqual(message);
  const known = new Set(before.messages.map(({ id }) => id));
  const added = after.messages.filter(({ id }) => !known.has(id));
  expect(added.length).toBeLessThanOrEqual(1);
  const paid = before.simulatedCreditBalance - after.simulatedCreditBalance;
  expect([0, MOCK_RUN_COST]).toContain(paid);
  if (paid > 0) expect(added.map(({ role }) => role)).toEqual(['assistant']);
};

const checkState = (state: LocalState): void => {
  if (state.draft.text !== '') expect(state.draft.text.startsWith(state.epoch)).toBe(true);
  for (const [index, message] of state.messages.entries()) {
    if (message.role === 'user') {
      expect(textOf(message).startsWith(state.epoch), 'no message of an older epoch').toBe(true);
    } else {
      expect(message.parentId, 'an answer follows its question').toBe(
        state.messages[index - 1]?.id,
      );
    }
  }
};

interface Started {
  readonly client: AiHubClient;
  readonly job: Job;
}

const play = async (seed: number, withSignal: boolean): Promise<void> => {
  const random = createRandom(seed);
  const shared = createMemoryStateStore();
  // Every second seed starts with credits for four runs, so that tabs compete for the last one.
  const firstBalance = seed % 2 === 0 ? simulatedCredits(20) : INITIAL_SIMULATED_CREDITS;
  const first = await createMockClient({ store: shared }).loadState();
  await shared.update(() => ({ ...first, simulatedCreditBalance: firstBalance }));

  const seen = new Set<string>([first.epoch]);
  const violations: unknown[] = [];
  const watched: StateStore = {
    read: () => shared.read(),
    update: (change) =>
      shared.update((current) => {
        const next = change(current);
        if (next !== current) {
          try {
            const after = LocalStateSchema.parse(next);
            checkCommit(LocalStateSchema.parse(current), after, seen);
            checkState(after);
          } catch (error) {
            // Collected, because the service would treat it as a failed write and try again.
            violations.push(error);
          }
        }
        return next;
      }),
  };

  const signals = new Map<number, () => void>();
  const connect = (tab: number): TabSignal => ({
    post: () => {
      for (const [other, notify] of signals) {
        if (other !== tab) void turns(random.below(4)).then(notify);
      }
    },
    subscribe: (listener) => {
      signals.set(tab, listener);
      return () => signals.delete(tab);
    },
  });

  const pending: Promise<unknown>[] = [];
  const unexpected: unknown[] = [];
  const started: Started[] = [];
  const track = (action: Promise<unknown>): void => {
    pending.push(
      action.catch((error: unknown) => {
        const code = error instanceof AiHubError ? error.data.code : undefined;
        if (code !== 'STATE_RESET' && code !== 'QUOTA_EXCEEDED') unexpected.push(error);
      }),
    );
  };

  const tabs = await Promise.all(
    Array.from({ length: TABS }, async (_, index) => {
      const slowly = async <T>(action: () => Promise<T>): Promise<T> => {
        await turns(random.below(4));
        const result = await action();
        await turns(random.below(4));
        return result;
      };
      const client = createMockClient({
        store: {
          read: () => slowly(() => watched.read()),
          update: (change) => slowly(() => watched.update(change)),
        },
        ...(withSignal ? { signal: connect(index) } : {}),
        pause: () => turns(random.below(6)),
      });
      const screens: LocalState[] = [];
      client.subscribeState({
        onState: (state) => screens.push(state),
        onError: (error) => unexpected.push(error),
      });
      await client.loadState();
      return { client, screens, jobs: [] as Job[] };
    }),
  );

  let count = 0;
  const actions = {
    start: async ({ client, screens, jobs }: (typeof tabs)[number]): Promise<void> => {
      const screen = screens.at(-1);
      if (!screen) throw new Error('Nothing is on the screen');
      const { epoch, draft, conversations } = screen;
      count += 1;
      const request: TaskRequest = {
        clientRequestId: crypto.randomUUID(),
        conversationId: conversations.at(-1)?.id ?? crypto.randomUUID(),
        modelId: 'mock-model-a',
        mode: 'mock',
        taskType: 'ask',
        prompt: tagged(epoch, count),
        attachmentIds: [],
        memoryScope: 'none',
        maxCharge: { kind: 'simulated', simulatedCredits: INITIAL_SIMULATED_CREDITS },
        maxOutputTokens: 512,
        toolPolicy: { allowedCapabilities: [], requireApproval: true },
        language: { uiLocale: 'id', responseLanguage: 'auto' },
      };
      const { estimateId } = await client.estimate({ request, epoch });
      const input: StartRunInput = { request, estimateId, epoch, draftEditId: draft.editId };
      const twice = random.below(4) === 0;
      const [job, repeated] = await Promise.all([
        client.startRun(input),
        twice ? client.startRun(input) : undefined,
      ]);
      if (repeated) expect(repeated.id).toBe(job.id);
      jobs.push(job);
      started.push({ client, job });
    },
    stop: async ({ client, jobs }: (typeof tabs)[number]): Promise<void> => {
      const job = jobs[random.below(jobs.length)];
      if (!job) return;
      await client.cancel(job.id).catch((error: unknown) => {
        // The service forgets the runs of an older epoch.
        if (!(error instanceof AiHubError && error.data.code === 'INVALID_INPUT')) throw error;
      });
    },
    edit: async ({ client, screens }: (typeof tabs)[number]): Promise<void> => {
      const epoch = screens.at(-1)?.epoch ?? '';
      count += 1;
      const text = tagged(epoch, count);
      await client.saveDraft({
        draft: { text, taskType: 'ask', modelId: null, editId: crypto.randomUUID() },
        epoch,
      });
    },
    reset: ({ client }: (typeof tabs)[number]) => client.resetState(),
  };

  const outcomes = new Map<string, Promise<string>>();
  const watchNewRuns = (): void => {
    for (const { client, job } of started) {
      if (outcomes.has(job.id)) continue;
      const outcome = (async () => {
        let last = 'none';
        for await (const { kind } of client.subscribe(job.id)) last = kind;
        return last;
      })();
      // A run of an older epoch may be forgotten before this test could look at it.
      outcomes.set(
        job.id,
        outcome.catch(() => 'forgotten'),
      );
    }
  };

  for (let step = 0; step < STEPS; step += 1) {
    const tab = tabs[random.below(TABS)];
    if (!tab) continue;
    const choice = random.below(100);
    if (choice < 45) track(actions.start(tab));
    else if (choice < 65) track(actions.stop(tab));
    else if (choice < 93) track(actions.edit(tab));
    else {
      track(actions.reset(tab));
      // Sometimes two tabs reset at the same moment.
      const other = tabs[random.below(TABS)];
      if (other && random.below(3) === 0) track(actions.reset(other));
    }
    await turns(random.below(8));
    watchNewRuns();
  }
  await Promise.all(pending);
  watchNewRuns();
  const ends = new Map(
    await Promise.all([...outcomes].map(async ([id, end]) => [id, await end] as const)),
  );
  for (const { client } of tabs) await client.loadState();

  expect(unexpected).toEqual([]);
  expect(violations).toEqual([]);

  const final = LocalStateSchema.parse(await shared.read());
  checkState(final);
  const current = started.filter(({ job }) => job.epoch === final.epoch);
  const questions = final.messages.filter(({ role }) => role === 'user').map(textOf);
  expect(questions, 'no question is lost or stored twice').toHaveLength(current.length);
  expect(new Set(questions).size).toBe(questions.length);
  const completed = current.filter(({ job }) => ends.get(job.id) === 'run.completed');
  const start = final.epoch === first.epoch ? firstBalance : INITIAL_SIMULATED_CREDITS;
  expect(final.simulatedCreditBalance).toBe(start - MOCK_RUN_COST * completed.length);
  for (const { client, job } of completed) {
    const [result] = (await client.getJob(job.id)).resultRefs;
    expect(final.messages.map(({ id }) => id)).toContain(
      result?.type === 'message' ? result.messageId : undefined,
    );
  }
  for (const { job } of current) {
    expect(['run.completed', 'run.cancelled', 'run.failed']).toContain(ends.get(job.id));
  }

  for (const { screens } of tabs) {
    expect(screens.at(-1), 'every screen ends at the stored state').toEqual(final);
    const epochs = screens.map(({ epoch }) => epoch);
    const changes = epochs.filter((epoch, index) => epoch !== epochs[index - 1]);
    expect(new Set(changes).size, 'no screen returns to an older epoch').toBe(changes.length);
    for (const [index, screen] of screens.entries()) {
      const previous = screens[index - 1];
      if (previous?.epoch !== screen.epoch) continue;
      expect(screen.messages.length).toBeGreaterThanOrEqual(previous.messages.length);
    }
  }
};

describe.each([
  ['with the signal', true],
  ['without the signal', false],
] as const)('random use of three tabs, %s', (_name, withSignal) => {
  it.each(SEEDS)('keeps every message, charge and reset right, seed %i', (seed) =>
    play(seed, withSignal),
  );
});
