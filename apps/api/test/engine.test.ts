import {
  CreditStatementSchema,
  ErrorSchema,
  EstimateSchema,
  JobSchema,
  ModelListSchema,
  RunEventSchema,
  type AccountExport,
  type CreditBalance,
  type Estimate,
  type Job,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { createMockProvider, type ModelProvider } from '@ai-hub/providers';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEngine } from '../src/engine.ts';
import type { RunExecutor } from '../src/executor.ts';
import {
  createFakeBrowser,
  createTestServer,
  start,
  taskRequest,
  type Person,
  type TestServer,
} from './support.ts';

const MODEL_A = 'mock-model-a';
const MODEL_B = 'mock-model-b';

/**
 * What a call does after its first text. The prompt says which call: `hang@mock-model-b` or
 * `fail@critique`, and without a name every one. Other words of the prompt are planted.
 */
type Trouble = 'hang' | 'endless' | 'invalid' | 'throws' | 'fail' | 'no-usage' | 'mixed';

interface Cleanup {
  readonly model: string;
  /** Whether the call was aborted before its `finally` began. */
  readonly wasAborted: boolean;
}

const createWatched = () => {
  const mock = createMockProvider({ pause: async () => undefined });
  /** By the ID of the request. The sentinel of A3-3. */
  const cleanups = new Map<Uuid, Cleanup[]>();
  const provider: ModelProvider = {
    ...mock,
    stream: async function* (request, signal, call): AsyncGenerator<RunEvent> {
      const [script = '', ...planted] = request.prompt.split(' ');
      const [name, where] = script.split('@') as [Trouble, string | undefined];
      const isNamed = !where || where === request.modelId || where === call?.stage;
      // `mixed@model` breaks both answers: that one has no usage, and the other one fails.
      const trouble = name !== 'mixed' ? name : isNamed ? 'no-usage' : 'fail';
      const isHere = isNamed || name === 'mixed';
      const stopped = new Promise((resolve) => {
        if (signal.aborted) resolve(undefined);
        signal.addEventListener('abort', resolve, { once: true });
      });
      let seq = 0;
      try {
        for await (const event of mock.stream(request, signal, call)) {
          if (isHere && trouble === 'no-usage' && event.kind === 'usage.reported') continue;
          seq += 1;
          yield { ...event, seq };
          if (!isHere || event.kind !== 'text.delta') continue;
          if (trouble === 'hang') {
            await stopped;
            return;
          }
          while (trouble === 'endless' && !signal.aborted) {
            await new Promise((resolve) => setTimeout(resolve, 20));
            seq += 1;
            yield { ...event, seq };
          }
          if (trouble === 'throws') throw new Error(`Lost: ${planted.join(' ')}`);
          if (trouble === 'invalid') yield { ...event, seq: seq + 1, payload: {} } as never;
          if (trouble === 'fail') {
            const error = {
              code: 'PROVIDER_FAILED' as const,
              humanMessage: `Cannot answer: ${planted.join(' ')}`,
              requestId: randomUUID(),
              retryable: true,
              details: { prompt: planted.join(' ') },
            };
            yield { ...event, seq: seq + 1, kind: 'run.failed', payload: { error } };
            return;
          }
        }
      } finally {
        const { clientRequestId: id } = request;
        const cleanup = { model: request.modelId, wasAborted: signal.aborted };
        cleanups.set(id, [...(cleanups.get(id) ?? []), cleanup]);
      }
    },
  };
  return { provider, cleanups };
};

/** `short` in a prompt gives a run one second, and `soon` one second to approve. */
const withShortLimits = (engine: RunExecutor): RunExecutor => ({
  ...engine,
  quote: async (request) => {
    const quote = await engine.quote(request);
    return request.prompt.includes('short') ? { ...quote, totalSeconds: 1 } : quote;
  },
  run: async function* (input) {
    const steps = engine.run(input);
    try {
      for (;;) {
        const step = await steps.next();
        if (step.done) return step.value;
        if (step.value.kind === 'tool.approval_required' && input.request.prompt.includes('soon')) {
          const expiresAt = new Date(Date.now() + 1_000).toISOString();
          yield { ...step.value, payload: { ...step.value.payload, expiresAt } };
        } else yield step.value;
      }
    } finally {
      await steps.return({ status: 'cancelled', usage: { kind: 'unknown' } });
    }
  },
});

const task = (prompt: string, changes: Partial<TaskRequest> = {}): TaskRequest =>
  taskRequest(prompt, { modelId: MODEL_A, ...changes });
const compare = (prompt: string): TaskRequest =>
  task(prompt, { taskType: 'compare', additionalModelIds: [MODEL_B] });
const reviewed = (prompt: string): TaskRequest => task(prompt, { reviewModelId: MODEL_B });
const council = (prompt: string): TaskRequest => task(prompt, { taskType: 'council' });
const agent = (prompt: string): TaskRequest =>
  task(prompt, {
    taskType: 'agent',
    toolPolicy: { allowedCapabilities: ['computer'], requireApproval: true },
  });

describe('the quote of the engine', () => {
  const engine = createEngine({ browser: createFakeBrowser() });

  it('keeps the silence of one answer apart from the time of the whole run', async () => {
    const quote = await engine.quote(council('Halo'));
    expect(quote.limits.timeoutSeconds).toBe(30);
    expect(quote.totalSeconds).toBe(363);
    expect(quote.worstCase).toBe(15);
  });

  it.each(['local', 'live'] as const)('refuses %s mode', async (mode) => {
    const request = {
      ...task('Halo'),
      mode,
      maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: 1 },
    } as unknown as TaskRequest;
    await expect(engine.quote(request)).rejects.toMatchObject({ data: { code: 'MODE_DISABLED' } });
    const run = engine.run({
      runId: randomUUID(),
      request,
      signal: new AbortController().signal,
      context: [],
      storeFile: () => Promise.reject(new Error('Not expected')),
      storeFiles: () => Promise.reject(new Error('Not expected')),
      checkRoom: () => Promise.reject(new Error('Not expected')),
      decision: async () => 'approved',
      pausing: { next: async () => undefined, last: () => undefined },
    });
    expect(await run.next()).toEqual({
      done: true,
      value: { status: 'failed', code: 'MODE_DISABLED', usage: { kind: 'none' } },
    });
  });

  it.each([
    ['an unknown model', task('Halo', { modelId: 'other' }), 'CAPABILITY_UNAVAILABLE'],
    ['one model to compare', task('Halo', { taskType: 'compare' }), 'INVALID_INPUT'],
    ['a tool nobody allowed', task('Halo', { taskType: 'agent' }), 'CAPABILITY_UNAVAILABLE'],
    ['an unknown file', task('Halo', { attachmentIds: [randomUUID()] }), 'INVALID_INPUT'],
    ['an unknown reviewer', task('Halo', { reviewModelId: 'other' }), 'CAPABILITY_UNAVAILABLE'],
    ['too long an answer', task('Halo', { maxOutputTokens: 2_000 }), 'INVALID_INPUT'],
  ] as const)('refuses %s', async (_name, request, code) => {
    await expect(engine.quote(request)).rejects.toMatchObject({ data: { code } });
  });
});

describe.skipIf(!canRunPostgres)('the engine in the server', () => {
  const watched = createWatched();
  let server: TestServer;
  beforeAll(async () => {
    server = await createTestServer({
      engine: withShortLimits(
        createEngine({
          provider: watched.provider,
          pauseMs: 5,
          browser: createFakeBrowser(),
        }),
      ),
    });
  }, 60_000);
  afterAll(() => server.stop());

  const balance = async (person: Person): Promise<CreditBalance> =>
    CreditStatementSchema.parse(await person.json('GET', '/credits')).balance;
  const jobOf = async (person: Person, id: Uuid): Promise<Job> =>
    JobSchema.parse(await person.json('GET', `/runs/${id}`));
  const play = async (request: TaskRequest) => {
    const person = await server.addPerson(100);
    const { id } = await start(person, request);
    const events = await person.events(id);
    for (const event of events) RunEventSchema.parse(event);
    return { person, id, events, job: await jobOf(person, id), balance: await balance(person) };
  };
  const eventOf = async <K extends RunEvent['kind']>(
    person: Person,
    id: Uuid,
    kind: K,
  ): Promise<Extract<RunEvent, { kind: K }>> => {
    let found: RunEvent | undefined;
    await expect
      .poll(async () => {
        const { runs } = await person.json<{ runs: { job: Job; events: RunEvent[] }[] }>(
          'GET',
          '/me/data',
        );
        const events = runs.find(({ job }) => job.id === id)?.events ?? [];
        return (found = events.find((event) => event.kind === kind));
      })
      .toBeDefined();
    return found as Extract<RunEvent, { kind: K }>;
  };

  it('lists the simulated models', async () => {
    const person = await server.addPerson();
    const { models, sources } = ModelListSchema.parse(await person.json('GET', '/models'));
    expect(models.map(({ id, mode }) => [id, mode])).toEqual([
      [MODEL_A, 'mock'],
      [MODEL_B, 'mock'],
      ['mock-model-c', 'mock'],
      ['mock-model-d', 'mock'],
    ]);
    // The page shows the price of a model before anybody asks for an estimate.
    expect(models.map(({ tier, answerCharge }) => [tier, answerCharge])).toEqual(
      (
        [
          ['balanced', 5],
          ['balanced', 5],
          ['economy', 2],
          ['frontier', 12],
        ] as const
      ).map(([tier, credits]) => [tier, { kind: 'simulated', simulatedCredits: credits }]),
    );
    expect(sources).toEqual([{ name: 'AI Hub Mock', mode: 'mock', unavailableReason: null }]);
  });

  describe('books the answers that were delivered', () => {
    const NOTHING_HELD = { reserved: 0 };

    // Six whole tasks, one of them with a real file. Slow on a busy computer, but it waits for nothing.
    it('for one answer, a comparison, a council and a file', { timeout: 30_000 }, async () => {
      const file = task('ok', {
        taskType: 'create',
        toolPolicy: { allowedCapabilities: ['tools'], requireApproval: true },
      });
      for (const [request, credits] of [
        [task('ok'), 5],
        [compare('ok'), 10],
        [council('ok'), 15],
        [reviewed('ok'), 10],
        [task('ok', { modelId: 'mock-model-c', reviewModelId: 'mock-model-d' }), 14],
        [file, 10],
      ] as const) {
        const run = await play(request);
        expect(run.job.status).toBe('completed');
        expect(run.balance).toMatchObject({ ...NOTHING_HELD, settled: credits });
        const reported = run.events.find(({ kind }) => kind === 'usage.reported');
        expect(reported?.payload).toMatchObject({
          usage: { totalCharge: { simulatedCredits: credits } },
        });
      }
    });

    it.each([
      ['a comparison with one failed answer', compare(`fail@${MODEL_B}`), 'completed', 5],
      ['a council without a critique', council('fail@critique'), 'completed', 10],
      ['a council without a synthesis', council('fail@synthesis'), 'completed', 10],
      ['a council without a draft', council('fail@draft'), 'failed', 0],
      ['a comparison without any answer', compare('fail'), 'failed', 0],
      ['an answer without its review', reviewed('fail@review'), 'completed', 5],
      ['a review without its answer', reviewed(`fail@${MODEL_A}`), 'failed', 0],
      ['an answer that fails', task('fail'), 'failed', 0],
      ['a lost connection', task('throws'), 'failed', 0],
    ] as const)('for %s', async (_name, request, status, credits) => {
      const run = await play(request);
      expect(run.job.status).toBe(status);
      expect(run.balance).toMatchObject({ ...NOTHING_HELD, settled: credits });
      const shares = run.events.flatMap(({ kind, payload }) =>
        kind === 'answer.completed' && payload.charge.kind === 'simulated'
          ? [payload.charge.simulatedCredits]
          : [],
      );
      expect(shares.reduce<number>((sum, share) => sum + share, 0)).toBe(credits);
    });

    it.each([
      ['no usage', task('no-usage'), 'UNKNOWN_USAGE', 5],
      ['an invalid event', task('invalid'), 'UNKNOWN_USAGE', 5],
      ['no usage of one of two', compare(`no-usage@${MODEL_B}`), 'UNKNOWN_USAGE', 10],
      ['an invalid event of one of two', compare(`invalid@${MODEL_A}`), 'UNKNOWN_USAGE', 10],
      ['a failure and then no usage', compare(`mixed@${MODEL_B}`), 'UNKNOWN_USAGE', 10],
      ['no usage and then a failure', compare(`mixed@${MODEL_A}`), 'UNKNOWN_USAGE', 10],
      ['no usage of the critique', council('no-usage@critique'), 'UNKNOWN_USAGE', 15],
      ['no usage of the review', reviewed('no-usage@review'), 'UNKNOWN_USAGE', 10],
    ] as const)('and keeps the reservation after %s', async (_name, request, code, held) => {
      const run = await play(request);
      expect(run.job).toMatchObject({ status: 'failed', error: { code } });
      expect(run.balance).toMatchObject({ reserved: held, settled: 0 });
    });

    it('if a council is stopped after its draft', async () => {
      const person = await server.addPerson(100);
      const { id } = await start(person, council('hang@critique'));
      await eventOf(person, id, 'answer.completed');
      expect((await person.json<Job>('POST', `/runs/${id}/cancel`)).status).toBe('cancelled');
      expect(await balance(person)).toMatchObject({ reserved: 0, settled: 5 });
    });
  });

  describe('a review', () => {
    it('is an answer of its own, and the run names the first one', async () => {
      const { events, job } = await play(reviewed('ok'));
      const started = events.flatMap(({ kind, payload }) =>
        kind === 'answer.started' ? [payload] : [],
      );
      expect(started).toMatchObject([
        { modelId: MODEL_A, stage: null },
        { modelId: MODEL_B, stage: 'review' },
      ]);
      expect(events.at(-1)).toMatchObject({
        kind: 'run.completed',
        payload: { messageId: started[0]?.messageId },
      });
      expect(job.resultRefs).toEqual(
        started.map(({ messageId }) => ({ type: 'message', messageId })),
      );
    });

    it('never begins if the answer fails', async () => {
      const request = reviewed(`fail@${MODEL_A}`);
      const { events } = await play(request);
      expect(watched.cleanups.get(request.clientRequestId)).toHaveLength(1);
      expect(events.filter(({ kind }) => kind === 'answer.started')).toHaveLength(1);
    });

    it.each([
      ['the answer', MODEL_A, 'answer.started', 0],
      ['the review', 'review', 'answer.completed', 5],
    ] as const)('that is stopped during %s', async (_name, where, kind, settled) => {
      const person = await server.addPerson(100);
      const { id } = await start(person, reviewed(`hang@${where}`));
      await eventOf(person, id, kind);
      expect(await balance(person)).toMatchObject({ reserved: 10, settled: 0 });
      expect((await person.json<Job>('POST', `/runs/${id}/cancel`)).status).toBe('cancelled');
      expect(await balance(person)).toMatchObject({ reserved: 0, settled });
    });

    it('counts for the total time, and leaves the finished answer', async () => {
      const run = await play(reviewed('hang@review short'));
      expect(run.job).toMatchObject({ status: 'failed', error: { code: 'PROVIDER_TIMEOUT' } });
      expect(run.balance).toMatchObject({ reserved: 0, settled: 5 });
    });
  });

  describe('time', () => {
    it('stops a run that hangs, and one that never comes to an end', async () => {
      for (const script of ['hang', 'endless']) {
        const run = await play(task(`${script} short`));
        expect(run.job).toMatchObject({ status: 'failed', error: { code: 'PROVIDER_TIMEOUT' } });
        expect(run.balance).toMatchObject({ reserved: 0, settled: 0 });
      }
    });

    it('books what was delivered before the total time was over', async () => {
      const run = await play(council('hang@synthesis short'));
      expect(run.job).toMatchObject({ status: 'failed', error: { code: 'PROVIDER_TIMEOUT' } });
      expect(run.balance).toMatchObject({ reserved: 0, settled: 10 });
    });
  });

  describe('aborts every call before it closes it', () => {
    const cleanupsOf = ({ clientRequestId }: TaskRequest) => watched.cleanups.get(clientRequestId);
    const ABORTED = { model: MODEL_A, wasAborted: true };

    it.each([
      ['a failure', task('fail'), [ABORTED]],
      ['an invalid event', task('invalid'), [ABORTED]],
      ['the total time', task('hang short'), [ABORTED]],
      ['the total time of an endless answer', task('endless short'), [ABORTED]],
    ] as const)('after %s', async (_name, request, expected) => {
      // A call that ended by itself has nothing left to abort.
      const wasOpen = !request.prompt.startsWith('fail');
      await play(request);
      await expect.poll(() => cleanupsOf(request)).toHaveLength(expected.length);
      if (wasOpen) expect(cleanupsOf(request)).toEqual(expected);
    });

    it('after a stop, for both answers of a comparison', async () => {
      const person = await server.addPerson(100);
      const request = compare('hang');
      const { id } = await start(person, request);
      await eventOf(person, id, 'text.delta');
      await person.json('POST', `/runs/${id}/cancel`);
      await expect
        .poll(() => cleanupsOf(request))
        .toEqual(expect.arrayContaining([ABORTED, { model: MODEL_B, wasAborted: true }]));
      expect(cleanupsOf(request)).toHaveLength(2);
      expect(await balance(person)).toMatchObject({ reserved: 0, settled: 0 });
    });

    it('if an event cannot be stored', async () => {
      const request = task('endless');
      const person = await server.addPerson(100);
      server.breakNextCommit('text.delta', 'before');
      const { id } = await start(person, request);
      await person.events(id);
      expect((await jobOf(person, id)).status).toBe('failed');
      await expect.poll(() => cleanupsOf(request)).toEqual([ABORTED]);
      expect(await balance(person)).toMatchObject({ reserved: 5, settled: 0 });
    });
  });

  describe('an action', () => {
    const REFUSED = [409, 'INVALID_INPUT'];
    const waiting = async (prompt = 'ok') => {
      const person = await server.addPerson(100);
      const { id } = await start(person, agent(prompt));
      const asked = (await eventOf(person, id, 'tool.approval_required')).payload;
      const { toolCallId } = asked;
      const decide = (decision: 'approve' | 'deny', call = toolCallId) =>
        person.send('POST', `/runs/${id}/decision`, { toolCallId: call, decision });
      return { person, id, toolCallId, expiresAt: Date.parse(asked.expiresAt), decide };
    };
    const refusalOf = async (response: Response) => [
      response.status,
      ErrorSchema.parse(await response.json()).code,
    ];
    const stagesOf = (events: readonly RunEvent[]) =>
      events.flatMap(({ kind, payload }) => (kind === 'tool.progress' ? [payload.stage] : []));
    const outcomesOf = (events: readonly RunEvent[]) =>
      events.flatMap(({ kind, payload }) => (kind === 'tool.decided' ? [payload.outcome] : []));

    it('happens after it was approved, once, also if the decision is repeated', async () => {
      const { person, id, decide } = await waiting();
      expect((await jobOf(person, id)).status).toBe('waiting_approval');
      const response = await decide('approve');
      expect(response.status).toBe(200);
      expect(JobSchema.parse(await response.json()).id).toBe(id);
      expect((await decide('approve')).status).toBe(200);
      const events = await person.events(id);
      expect(outcomesOf(events)).toEqual(['approved']);
      expect(stagesOf(events)).toContain('submitting_form');
      expect(await balance(person)).toMatchObject({ reserved: 0, settled: 10 });

      expect((await decide('approve')).status).toBe(200);
      expect(await refusalOf(await decide('deny'))).toEqual(REFUSED);
      expect(await person.events(id)).toEqual(events);
    });

    it('never happens after it was denied', async () => {
      const { person, id, decide } = await waiting();
      expect((await decide('deny')).status).toBe(200);
      expect(await refusalOf(await decide('approve'))).toEqual(REFUSED);
      const events = await person.events(id);
      expect(outcomesOf(events)).toEqual(['denied']);
      expect(stagesOf(events)).not.toContain('submitting_form');
      expect((await jobOf(person, id)).status).toBe('completed');
    });

    it('takes only one of two decisions at the same time', async () => {
      const { person, id, decide } = await waiting();
      const decisions = ['approve', 'deny', 'approve', 'deny'] as const;
      const responses = await Promise.all(decisions.map((decision) => decide(decision)));
      const accepted = decisions.filter((_, index) => responses[index]?.status === 200);
      expect(new Set(accepted).size).toBe(1);
      expect(accepted).toHaveLength(2);
      expect(outcomesOf(await person.events(id))).toEqual([
        accepted[0] === 'approve' ? 'approved' : 'denied',
      ]);
    });

    it('expires, and a late approval is refused', async () => {
      const { person, id, decide } = await waiting('ok soon');
      const events = await person.events(id);
      expect(outcomesOf(events)).toEqual(['expired']);
      expect(stagesOf(events)).not.toContain('submitting_form');
      expect(await refusalOf(await decide('approve'))).toEqual(REFUSED);
      expect(await refusalOf(await decide('deny'))).toEqual(REFUSED);
    });

    it('cannot be approved by somebody else, under another ID or after a stop', async () => {
      const { person, id, toolCallId, decide } = await waiting();
      const stranger = await server.addPerson(100);
      const body = { toolCallId, decision: 'approve' };
      const foreign = await stranger.send('POST', `/runs/${id}/decision`, body);
      expect(await refusalOf(foreign)).toEqual([404, 'INVALID_INPUT']);
      expect(await refusalOf(await decide('approve', randomUUID()))).toEqual(REFUSED);
      expect((await jobOf(person, id)).status).toBe('waiting_approval');
      await person.json('POST', `/runs/${id}/cancel`);
      expect(await refusalOf(await decide('approve'))).toEqual(REFUSED);
      expect(outcomesOf(await person.events(id))).toEqual([]);
      expect(await balance(person)).toMatchObject({ reserved: 0, settled: 0 });
    });

    const FAILED = [500, 'SERVER_FAILED'];

    it('waits on if its approval could not be stored, and confirms nothing', async () => {
      const { person, id, decide } = await waiting();
      server.breakNextCommit('tool.decided', 'before');
      expect(await refusalOf(await decide('approve'))).toEqual(FAILED);
      // Time enough for the form to be sent, if anything had been approved.
      await new Promise((resolve) => setTimeout(resolve, 200));
      const { runs } = await person.json<AccountExport>('GET', '/me/data');
      expect(outcomesOf(runs[0]?.events ?? [])).toEqual([]);
      expect((await jobOf(person, id)).status).toBe('waiting_approval');
      // Nothing was decided, so the person is still free to choose.
      expect((await decide('deny')).status).toBe(200);
      expect(await refusalOf(await decide('approve'))).toEqual(REFUSED);
      const events = await person.events(id);
      expect(outcomesOf(events)).toEqual(['denied']);
      expect(stagesOf(events)).not.toContain('submitting_form');
    });

    it('keeps an approval that was stored although nobody was told', async () => {
      const { person, id, decide } = await waiting();
      server.breakNextCommit('tool.decided', 'after');
      expect(await refusalOf(await decide('approve'))).toEqual(FAILED);
      expect(await refusalOf(await decide('deny'))).toEqual(REFUSED);
      expect((await decide('approve')).status).toBe(200);
      const events = await person.events(id);
      expect(outcomesOf(events)).toEqual(['approved']);
      expect(stagesOf(events)).toContain('submitting_form');
      expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
      expect(await balance(person)).toMatchObject({ reserved: 0, settled: 10 });
    });

    it.each(['before', 'after'] as const)(
      'expires also with a fault %s the commit',
      async (moment) => {
        const { person, id } = await waiting('ok soon');
        server.breakNextCommit('tool.decided', moment);
        const events = await person.events(id);
        expect(outcomesOf(events)).toEqual(['expired']);
        expect(stagesOf(events)).not.toContain('submitting_form');
        expect((await jobOf(person, id)).status).toBe('completed');
      },
    );

    it('goes on at its time if an approval was stored and nobody repeats it', async () => {
      const { person, id, decide } = await waiting('ok soon');
      server.breakNextCommit('tool.decided', 'after');
      expect(await refusalOf(await decide('approve'))).toEqual(FAILED);
      const events = await person.events(id);
      expect(outcomesOf(events)).toEqual(['approved']);
      expect(stagesOf(events)).toContain('submitting_form');
      expect((await jobOf(person, id)).status).toBe('completed');
    });

    it('stores one outcome if approval, denial, expiry and stop meet', async () => {
      await Promise.all(
        [-30, -10, -3, 0, 3, 10].map(async (offset) => {
          const { person, id, expiresAt, decide } = await waiting('ok soon');
          await new Promise((resolve) => setTimeout(resolve, expiresAt + offset - Date.now()));
          const [approval, denial] = await Promise.all([
            decide('approve'),
            decide('deny'),
            person.json('POST', `/runs/${id}/cancel`),
          ]);
          const events = await person.events(id);
          const outcomes = outcomesOf(events);
          expect(outcomes.length).toBeLessThanOrEqual(1);
          // Whoever was told yes is the one whose decision is stored.
          expect(approval.status === 200).toBe(outcomes[0] === 'approved');
          expect(denial.status === 200).toBe(outcomes[0] === 'denied');
          if (outcomes[0] !== 'approved') expect(stagesOf(events)).not.toContain('submitting_form');
          expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
        }),
      );
    });

    describe('that is decided while the server ends the run', () => {
      const LOCKED = { timeout: 5_000 };
      const TIMEOUT = 'PROVIDER_TIMEOUT';
      const expectNoAction = async (person: Person, id: Uuid, outcomes: string[], code: string) => {
        const events = await person.events(id);
        expect(outcomesOf(events)).toEqual(outcomes);
        expect(stagesOf(events)).not.toContain('submitting_form');
        expect(events.at(-1)).toMatchObject({ kind: 'run.failed', payload: { error: { code } } });
        expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
        expect(await balance(person)).toMatchObject({ reserved: 0, settled: 0 });
      };

      it.each(['approve', 'deny'] as const)(
        'does not happen if "%s" is stored after the total time was over',
        async (decision) => {
          const { person, id, decide } = await waiting('ok short');
          const held = await server.holdRun(id);
          try {
            const deciding = decide(decision);
            await expect.poll(held.countWaiting, LOCKED).toBe(1);
            // The run was aborted, and storing its end now waits behind the decision.
            await expect.poll(held.countWaiting, LOCKED).toBe(2);
            await held.release();
            expect((await deciding).status).toBe(200);
          } finally {
            await held.release();
          }
          const outcome = decision === 'approve' ? 'approved' : 'denied';
          await expectNoAction(person, id, [outcome], TIMEOUT);
          // What was confirmed stays known.
          expect((await decide(decision)).status).toBe(200);
        },
      );

      it('is refused at once after the total time was over', async () => {
        const { person, id, decide } = await waiting('ok short');
        const held = await server.holdRun(id);
        try {
          await expect.poll(held.countWaiting, LOCKED).toBe(1);
          // Does not wait for the lock, which is still held.
          expect(await refusalOf(await decide('approve'))).toEqual(REFUSED);
          expect(await held.countWaiting()).toBe(1);
        } finally {
          await held.release();
        }
        await expectNoAction(person, id, [], TIMEOUT);
      });

      it('does not happen if it is stored during a shutdown', async () => {
        const { person, id, decide } = await waiting();
        const held = await server.holdRun(id);
        let restarted: Promise<void> | undefined;
        try {
          // The server may close the connection before it can answer.
          const deciding = decide('approve').catch(() => undefined);
          await expect.poll(held.countWaiting, LOCKED).toBe(1);
          restarted = server.restart();
          await expect.poll(held.countWaiting, LOCKED).toBe(2);
          await held.release();
          await deciding;
        } finally {
          await held.release();
          await restarted;
        }
        await expectNoAction(person, id, ['approved'], 'SERVER_FAILED');
      });
    });

    it('stops at its time if a stop was stored but its answer was lost', async () => {
      const { person, id, decide } = await waiting('ok soon');
      server.breakNextCommit('cancel_requested = true', 'after');
      const stop = await person.send('POST', `/runs/${id}/cancel`);
      expect(await refusalOf(stop)).toEqual(FAILED);
      expect(await refusalOf(await decide('approve'))).toEqual(REFUSED);
      const events = await person.events(id);
      expect(outcomesOf(events)).toEqual([]);
      expect(events.at(-1)?.kind).toBe('run.cancelled');
      expect(await balance(person)).toMatchObject({ reserved: 0, settled: 0 });
    });

    // Ten rounds take more than the usual 5 seconds on a busy computer.
    it(
      'is either decided or stopped if both come at the same time',
      { timeout: 30_000 },
      async () => {
        const seen = new Set<string>();
        for (let round = 0; round < 10; round += 1) {
          const { person, id, decide } = await waiting();
          const stop = () => person.json<Job>('POST', `/runs/${id}/cancel`);
          // Either one can be sent first.
          const [decision] =
            round % 2 === 0
              ? await Promise.all([decide('approve'), stop()])
              : (await Promise.all([stop(), decide('approve')])).toReversed();
          const { status } = decision as Response;
          seen.add(String(status));
          const events = await person.events(id);
          expect(outcomesOf(events)).toEqual(status === 200 ? ['approved'] : []);
          expect((await decide('approve')).status).toBe(status);
          expect(await refusalOf(await decide('deny'))).toEqual(REFUSED);
        }
        expect([...seen].every((status) => ['200', '409'].includes(status))).toBe(true);
      },
    );

    describe('when the server is killed', () => {
      const waitAndCrash = async (
        work: (send: (decision: string) => Promise<Response>) => Promise<void>,
      ) => {
        const person = await server.addPerson(100);
        let id: Uuid = '';
        let toolCallId: Uuid = '';
        const send = (decision: string) =>
          person.send('POST', `/runs/${id}/decision`, { toolCallId, decision });
        await server.crashDuring(async () => {
          ({ id } = await start(person, agent('ok')));
          ({ toolCallId } = (await eventOf(person, id, 'tool.approval_required')).payload);
          await work(send);
        }, 'stuck-engine');
        return { person, id, send };
      };

      it.each(['approve', 'deny'] as const)(
        'right after it confirmed "%s", the decision is still known',
        async (decision) => {
          const { person, id, send } = await waitAndCrash(async (decide) => {
            expect((await decide(decision)).status).toBe(200);
          });
          expect(await jobOf(person, id)).toMatchObject({
            status: 'failed',
            error: { code: 'UNKNOWN_USAGE' },
          });
          const again = await send(decision);
          expect(again.status).toBe(200);
          expect(JobSchema.parse(await again.json()).status).toBe('failed');
          const other = decision === 'approve' ? 'deny' : 'approve';
          expect(await refusalOf(await send(other))).toEqual(REFUSED);
          const events = await person.events(id);
          expect(outcomesOf(events)).toEqual([decision === 'approve' ? 'approved' : 'denied']);
          expect(stagesOf(events)).not.toContain('submitting_form');
        },
        30_000,
      );

      it('before anybody decided, nothing can be approved later', async () => {
        const { person, id, send } = await waitAndCrash(async () => undefined);
        expect(await refusalOf(await send('approve'))).toEqual(REFUSED);
        const events = await person.events(id);
        expect(outcomesOf(events)).toEqual([]);
        expect(stagesOf(events)).not.toContain('submitting_form');
      }, 30_000);
    });

    it('keeps its decision after a restart', async () => {
      const { person, id, decide } = await waiting();
      await decide('approve');
      await person.events(id);
      await server.restart();
      expect((await decide('approve')).status).toBe(200);
      expect(await refusalOf(await decide('deny'))).toEqual(REFUSED);
    });
  });

  // Last, so that it also sees what the tests above have left.
  it('stores and logs no prompt, also if a model repeats it in an error', async () => {
    const planted = 'planted-prompt-8264';
    const person = await server.addPerson(1_000);
    for (const request of [
      task(`ok ${planted}`),
      compare(`fail@${MODEL_B} ${planted}`),
      council(`throws@critique ${planted}`),
      council(`invalid@critique ${planted}`),
      task(`fail ${planted}`),
      task(`throws ${planted}`),
    ]) {
      const { id } = await start(person, request);
      const events = await person.events(id);
      expect(JSON.stringify(events)).not.toContain(planted);
    }
    const { epoch } = person.account;
    const estimate = await person.json<Estimate>('POST', '/estimates', {
      request: task(planted),
      epoch,
    });
    EstimateSchema.parse(estimate);
    const stored = await server.dump();
    expect(stored).toContain(person.account.id);
    expect(stored).toContain('text.delta');
    expect(stored).not.toContain(planted);
    expect(server.log.length).toBeGreaterThan(20);
    expect(server.log.join('\n')).not.toContain(planted);
  });
});

describe.skipIf(!canRunPostgres)('a run that takes longer than one answer may be silent', () => {
  let server: TestServer;
  beforeAll(async () => {
    // The run has to take clearly longer than the second below, also with timers that end early.
    const engine = createEngine({ pauseMs: 90 });
    server = await createTestServer({
      engine: {
        ...engine,
        quote: async (request) => {
          const quote = await engine.quote(request);
          return { ...quote, limits: { ...quote.limits, timeoutSeconds: 1 } };
        },
      },
    });
  }, 60_000);
  afterAll(() => server.stop());

  it('is not cut off', async () => {
    const person = await server.addPerson(100);
    const begin = performance.now();
    const { id } = await start(person, council('Halo'));
    const events = await person.events(id);
    expect(performance.now() - begin).toBeGreaterThan(1_000);
    expect(events.at(-1)?.kind).toBe('run.completed');
  });
});
