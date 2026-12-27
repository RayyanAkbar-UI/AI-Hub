import {
  AiHubError,
  CreditStatementSchema,
  JobSchema,
  LibrarySchema,
  ModelSuggestionSchema,
  simulatedCredits,
  type Capability,
  type Estimate,
  type Library,
  type ModelDescriptor,
  type RoutePreference,
  type RunEvent,
  type TaskRequest,
  ErrorSchema,
  type Uuid,
} from '@ai-hub/contracts';
import { mockModels } from '@ai-hub/fixtures';
import { suggestFor } from '@ai-hub/orchestrator';
import { createMockProvider, type ModelProvider } from '@ai-hub/providers';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEngine } from '../../apps/api/src/engine.ts';
import {
  createTestServer,
  start,
  taskRequest,
  type Person,
  type TestServer,
} from '../../apps/api/test/support.ts';
import type { Pool } from '../../packages/storage/src/index.ts';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import { auditLedger, openAsOwner } from './ledger-audit.ts';

/* Phase 4 through the real server, its engine and a real PostgreSQL, by the QA role (P4-05). */

const [A, B, C, D] = ['mock-model-a', 'mock-model-b', 'mock-model-c', 'mock-model-d'] as const;
/** Written down again here, so that a wrong price in the product is noticed. */
const PRICE: Readonly<Record<string, number>> = { [A]: 5, [B]: 5, [C]: 2, [D]: 12 };
const ANSWER = 'tanda-jawaban-7319';
const QUESTION = 'tanda-pertanyaan-4406';

type Trouble = 'refuses' | 'breaks' | 'hangs' | 'sends nonsense' | 'hides its usage';
interface Call {
  readonly modelId: string;
  readonly stage: string | null;
}

/** Marks every answer, notes every call, and lets a chosen one fail in a chosen way. */
const createModels = () => {
  const mock = createMockProvider({ pause: async () => undefined });
  const calls: Call[] = [];
  const state: {
    trouble: ((call: Call) => Trouble | undefined) | undefined;
    /** The first word of every answer. */
    mark: string;
  } = { trouble: undefined, mark: 'Jawaban' };
  const failure = () =>
    new AiHubError({
      code: 'PROVIDER_FAILED',
      humanMessage: `Broken ${state.mark}`,
      requestId: randomUUID(),
      retryable: true,
      details: {},
    });
  const provider: ModelProvider = {
    ...mock,
    stream: async function* (request, signal, given): AsyncGenerator<RunEvent> {
      const call = { modelId: request.modelId, stage: given?.stage ?? null };
      calls.push(call);
      const trouble = state.trouble?.(call);
      if (trouble === 'refuses') throw failure();
      let isFirst = true;
      let skipped = 0;
      for await (const event of mock.stream(request, signal, given)) {
        if (event.kind === 'usage.reported' && trouble === 'hides its usage') {
          skipped += 1;
          continue;
        }
        const seq = event.seq - skipped;
        if (event.kind !== 'text.delta') {
          yield { ...event, seq };
          continue;
        }
        const text = isFirst ? `${state.mark} ${event.payload.text}` : event.payload.text;
        isFirst = false;
        yield { ...event, seq, payload: { ...event.payload, text } };
        if (trouble === 'breaks') throw failure();
        if (trouble === 'sends nonsense') yield { kind: 'nonsense' } as never;
        if (trouble === 'hangs') {
          // The stop may have come before this moment.
          if (!signal.aborted) {
            await new Promise((resolve) => signal.addEventListener('abort', resolve));
          }
          return;
        }
      }
    },
  };
  return { provider, calls, state };
};

/** Every kind of task that asks several models, or one that another one checks. */
const SEVERAL: readonly {
  readonly name: string;
  readonly request: Partial<TaskRequest>;
  readonly calls: readonly Call[];
}[] = [
  {
    name: 'a comparison of two',
    request: { taskType: 'compare', modelId: A, additionalModelIds: [C] },
    calls: [
      { modelId: A, stage: null },
      { modelId: C, stage: null },
    ],
  },
  {
    name: 'a comparison of three',
    request: { taskType: 'compare', modelId: C, additionalModelIds: [D, B] },
    calls: [
      { modelId: C, stage: null },
      { modelId: D, stage: null },
      { modelId: B, stage: null },
    ],
  },
  {
    name: 'a council of three models',
    request: { taskType: 'council', modelId: D, additionalModelIds: [C, A] },
    calls: [
      { modelId: D, stage: 'draft' },
      { modelId: C, stage: 'critique' },
      { modelId: A, stage: 'synthesis' },
    ],
  },
  {
    name: 'an answer with a check',
    request: { taskType: 'ask', modelId: C, reviewModelId: D },
    calls: [
      { modelId: C, stage: null },
      { modelId: D, stage: 'review' },
    ],
  },
];

describe.skipIf(!canRunPostgres)('Phase 4 on the server', { timeout: 120_000 }, () => {
  const models = createModels();
  let server: TestServer;
  let owner: Pool;
  beforeAll(async () => {
    server = await createTestServer({
      engine: createEngine({ provider: models.provider, pauseMs: 1 }),
      periodCredits: 1_000_000,
    });
    owner = openAsOwner(server.cluster.ownerUrl);
  }, 60_000);
  afterEach(() => {
    models.state.trouble = undefined;
    models.state.mark = 'Jawaban';
    models.calls.length = 0;
  });
  afterAll(async () => {
    await owner.end();
    await server.stop();
  });

  const quote = (person: Person, request: TaskRequest): Promise<Estimate> =>
    person.json('POST', '/estimates', { request, epoch: person.account.epoch });
  const balanceOf = async (person: Person) =>
    CreditStatementSchema.parse(await person.json('GET', '/credits')).balance;
  const finished = () =>
    expect
      .poll(
        async () => (await owner.query('SELECT FROM runs WHERE finished_at IS NULL')).rowCount ?? 0,
        { timeout: 60_000 },
      )
      .toBe(0);
  const expectBooked = async (): Promise<void> => {
    expect((await auditLedger(owner)).problems).toEqual([]);
  };
  const consent = (person: Person, granted: boolean, memoryRevision: number, version = 'test-1') =>
    person.send('PUT', '/consents/project-memory', {
      granted,
      consentVersion: version,
      displayedLocale: 'id',
      memoryRevision,
      epoch: person.account.epoch,
    });
  const instruct = (person: Person, memoryRevision: number, text = 'Jawab singkat') => {
    const id = randomUUID();
    const { epoch } = person.account;
    const body = { title: 'Gaya', text, isDefault: false, memoryRevision, epoch };
    return person.send('PUT', `/instructions/${id}`, body).then(({ status }) => ({ id, status }));
  };

  describe.each(SEVERAL)('$name', ({ request: parts, calls }) => {
    const cost = (list: readonly Call[]) =>
      list.reduce((sum, { modelId }) => sum + (PRICE[modelId] ?? NaN), 0);

    it('names every answer, and its cost is the sum of the prices', async () => {
      const person = await server.addPerson(500);
      const request = taskRequest('Halo', parts);
      const { worstCaseCharge, breakdown } = await quote(person, request);
      expect(worstCaseCharge).toMatchObject({ simulatedCredits: cost(calls) });
      expect(breakdown).toMatchObject(calls.map(({ modelId }) => ({ modelId })));
      const job = await start(person, request);
      const events = await person.events(job.id);
      const started = events.flatMap((event) =>
        event.kind === 'answer.started' ? [event.payload] : [],
      );
      expect(started.map(({ modelId, stage }) => ({ modelId, stage }))).toEqual(calls);
      const paid = events.flatMap((event) =>
        event.kind === 'answer.completed' ? [event.payload.charge] : [],
      );
      expect(paid).toHaveLength(calls.length);
      expect(models.calls).toEqual(calls);
      expect(await balanceOf(person)).toMatchObject({ settled: cost(calls), reserved: 0 });
      await expectBooked();
    });

    const failures = calls.flatMap((_call, index) =>
      (['refuses', 'breaks', 'sends nonsense', 'hides its usage'] as const).map((trouble) => ({
        index,
        trouble,
        named: `answer ${index + 1} of ${calls.length} ${trouble}`,
      })),
    );
    it.each(failures)(
      'shows it, keeps the others and repeats nothing if $named',
      async ({ index, trouble }) => {
        const person = await server.addPerson(500);
        const broken = calls[index];
        models.state.trouble = (call) =>
          call.modelId === broken?.modelId && call.stage === broken.stage ? trouble : undefined;
        const before = await quote(person, taskRequest('Halo', parts));
        const job = await start(person, taskRequest('Halo', parts));
        const events = await person.events(job.id);

        // Without the first answer there is nothing to discuss or to check.
        const endsAll = index === 0 && parts.taskType !== 'compare';
        const asked = endsAll ? calls.slice(0, 1) : calls;
        expect(models.calls).toEqual(asked);
        const idOf = new Map(
          events.flatMap((event) =>
            event.kind === 'answer.started'
              ? [[event.payload.messageId, event.payload] as const]
              : [],
          ),
        );
        const failed = events.flatMap((event) =>
          event.kind === 'answer.failed' ? [idOf.get(event.payload.messageId)] : [],
        );
        expect(failed).toMatchObject([broken]);
        const completed = events.flatMap((event) =>
          event.kind === 'answer.completed' ? [idOf.get(event.payload.messageId)] : [],
        );
        const others = asked.filter((_one, other) => other !== index);
        expect(completed).toHaveLength(others.length);
        expect(completed).toEqual(
          expect.arrayContaining(others.map((one): unknown => expect.objectContaining(one))),
        );
        // The text of a fault can repeat anything, so it is never handed on.
        const faults = events.filter(({ kind }) => kind.endsWith('failed'));
        expect(JSON.stringify(faults)).not.toContain('Broken');

        const { settled, reserved } = await balanceOf(person);
        const isUnknown = trouble === 'sends nonsense' || trouble === 'hides its usage';
        const { worstCaseCharge } = before;
        const limit = worstCaseCharge.kind === 'simulated' ? worstCaseCharge.simulatedCredits : 0;
        if (isUnknown) {
          // Nobody can say what it used, so everything stays held and nothing is guessed.
          expect({ settled, reserved }).toEqual({ settled: 0, reserved: limit });
        } else {
          expect({ settled, reserved }).toEqual({ settled: cost(others), reserved: 0 });
        }
        // One failure among several does not end the task. An unknown usage does, and says so.
        const end = events.at(-1);
        expect(end?.kind).toBe(endsAll || isUnknown ? 'run.failed' : 'run.completed');
        if (isUnknown) expect(end?.payload).toMatchObject({ error: { code: 'UNKNOWN_USAGE' } });
        expect(settled + reserved).toBeLessThanOrEqual(limit);
        await expectBooked();
      },
    );
  });

  /** One of every kind, each as a temporary one. */
  const TEMPORARY: readonly Partial<TaskRequest>[] = [
    { taskType: 'ask', modelId: A },
    ...SEVERAL.map(({ request }) => request),
  ];
  const isKept = (dump: string) => [QUESTION, ANSWER].filter((text) => dump.includes(text));

  it('never stores a temporary question, and forgets every answer however it ended', async () => {
    models.state.mark = ANSWER;
    const person = await server.addPerson(5_000);
    for (const parts of TEMPORARY) {
      for (const trouble of [undefined, 'refuses', 'breaks', 'sends nonsense', 'stop'] as const) {
        const last = SEVERAL.find(({ request }) => request === parts)?.calls.at(-1);
        models.state.trouble = (call) => {
          if (trouble === undefined) return undefined;
          if (last && (call.modelId !== last.modelId || call.stage !== last.stage))
            return undefined;
          return trouble === 'stop' ? 'hangs' : trouble;
        };
        const where = `${parts.taskType} ${trouble}`;
        const request = taskRequest(`Halo ${QUESTION}`, { ...parts, isTemporary: true });
        await quote(person, request);
        const job = await start(person, request);
        if (trouble === 'stop') {
          await expect
            .poll(async () => isKept(await server.dump()), { timeout: 10_000 })
            .toEqual([ANSWER]);
          await expect
            .poll(() => models.calls.length)
            .toBe(SEVERAL.find(({ request: one }) => one === parts)?.calls.length ?? 1);
          await person.json('POST', `/runs/${job.id}/cancel`);
        }
        const events = await person.events(job.id);
        // The failing call is the last one, so the others still count, unless its usage is unknown.
        const isLost = trouble === 'sends nonsense' || (trouble !== undefined && !last);
        const end = trouble === 'stop' ? 'cancelled' : isLost ? 'failed' : 'completed';
        expect(events.at(-1)?.kind, where).toBe(`run.${end}`);
        // The question is nowhere, not even while the answer still is.
        const kept = isKept(await server.dump());
        expect(kept, where).not.toContain(QUESTION);
        if (last || trouble === undefined || trouble === 'stop')
          expect(kept, where).toEqual([ANSWER]);
        expect((await person.send('DELETE', `/runs/${job.id}/content`)).status, where).toBe(204);
        expect(isKept(await server.dump()), where).toEqual([]);
        expect(isKept(JSON.stringify(await person.json('GET', '/me/data'))), where).toEqual([]);
        models.calls.length = 0;
      }
    }
    expect(isKept(server.log.join('\n'))).toEqual([]);
    await expectBooked();
  });

  it('would notice a gap or a wrong end in the events, except where text was deleted', async () => {
    const person = await server.addPerson(100);
    const runs: string[] = [];
    for (const kind of [{}, { isTemporary: true }, { isTemporary: true }] as const) {
      const { id } = await start(person, taskRequest('Halo', { modelId: A, ...kind }));
      await person.events(id);
      runs.push(id);
    }
    expect((await person.send('DELETE', `/runs/${runs[2]}/content`)).status).toBe(204);
    await expectBooked();

    /** What the audit says about one change, which is taken back afterwards. */
    const problemsAfter = async (sql: string, id: string) => {
      const client = await owner.connect();
      try {
        await client.query('BEGIN');
        const { rowCount } = await client.query(sql, [id]);
        expect(rowCount, sql).toBe(1);
        return (await auditLedger(client)).problems;
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    };
    const LOSE_TEXT = `DELETE FROM run_events WHERE run_id = $1 AND seq = 2`;
    const LOSE_END = `DELETE FROM run_events WHERE run_id = $1
      AND seq = (SELECT max(seq) FROM run_events WHERE run_id = $1)`;
    const DOUBLE_END = `INSERT INTO run_events (run_id, owner_id, seq, event)
      SELECT run_id, owner_id, seq + 1, event FROM run_events WHERE run_id = $1
      ORDER BY seq DESC LIMIT 1`;
    for (const id of runs.slice(0, 2)) {
      expect(await problemsAfter(LOSE_TEXT, id)).toEqual([expect.stringContaining(id)]);
    }
    for (const id of runs) {
      expect(await problemsAfter(LOSE_END, id)).toEqual([expect.stringContaining(id)]);
      expect(await problemsAfter(DOUBLE_END, id)).toEqual([expect.stringContaining(id)]);
    }
    await expectBooked();
  });

  it('leaves nothing of a temporary task whose account is deleted meanwhile', async () => {
    models.state.mark = ANSWER;
    let refusals = 0;
    for (const isHanging of [false, false, true, true]) {
      const person = await server.addPerson(100);
      models.state.trouble = () => (isHanging ? 'hangs' : undefined);
      const request = taskRequest(`Halo ${QUESTION}`, { modelId: A, isTemporary: true });
      const job = await start(person, request);
      const erase = async () => (await person.send('DELETE', '/me/data')).status;
      if (isHanging) {
        // An account is not deleted below a running task. The page stops it first.
        expect(await erase()).toBe(409);
        refusals += 1;
        void person.send('POST', `/runs/${job.id}/cancel`);
      }
      await expect.poll(erase, { interval: 1 }).toBe(204);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(isKept(await server.dump())).toEqual([]);
      expect((await person.send('GET', `/runs/${job.id}/events`)).status).toBe(401);
      expect(await server.count('runs', person)).toBe(0);
    }
    expect(refusals).toBe(2);
    await expectBooked();
  });

  it('keeps a temporary task and its price when the memory consent is withdrawn', async () => {
    models.state.mark = ANSWER;
    const person = await server.addPerson(100);
    expect((await consent(person, true, 0)).status).toBe(200);
    expect((await instruct(person, 1)).status).toBe(200);
    const job = await start(
      person,
      taskRequest(`Halo ${QUESTION}`, { modelId: A, isTemporary: true }),
    );
    expect((await consent(person, false, 1)).status).toBe(200);
    const events = await person.events(job.id);
    // It was given nothing of what is deleted, so it goes on.
    expect(events.at(-1)?.kind).toBe('run.completed');
    expect(await balanceOf(person)).toMatchObject({ settled: 5, reserved: 0 });
    await person.send('DELETE', `/runs/${job.id}/content`);
    expect(isKept(await server.dump())).toEqual([]);
  });

  describe('a new consent text', () => {
    const libraryOf = async (person: Person): Promise<Library> =>
      LibrarySchema.parse(await person.json('GET', '/library'));

    it('is one decision at a time against withdrawals, uploads and other tabs', async () => {
      let kept = 0;
      let gone = 0;
      for (let round = 0; round < 25; round += 1) {
        const person = await server.addPerson(0);
        const { epoch } = person.account;
        const projectId = randomUUID();
        await person.json('POST', '/projects', { id: projectId, title: 'Proyek', epoch });
        await consent(person, true, 0, 'project-memory-1');
        const old = await instruct(person, 1);
        expect(old.status).toBe(200);
        const upload = (memoryRevision: number) =>
          person
            .send('POST', `/projects/${projectId}/files`, {
              id: randomUUID(),
              name: 'data.txt',
              contentBase64: Buffer.from(`isi ${round}`).toString('base64'),
              memoryRevision,
              epoch,
            })
            .then(({ status }) => status);
        // Two tabs agree, one withdraws, and others save, all from what they saw before or guess.
        const work = [
          () => consent(person, true, 1, 'project-memory-2').then(({ status }) => status),
          () => consent(person, true, 1, 'project-memory-2').then(({ status }) => status),
          () => consent(person, false, 1).then(({ status }) => status),
          () => upload(1),
          () => upload(2),
          () => instruct(person, 1).then(({ status }) => status),
          () => instruct(person, 2).then(({ status }) => status),
        ];
        // Another one begins in every round.
        const turn = round % work.length;
        const order = [...work.slice(turn), ...work.slice(0, turn)];
        const answers = await Promise.all(order.map((act) => act()));
        expect(answers.every((status) => [200, 403, 409].includes(status))).toBe(true);

        const library = await libraryOf(person);
        const active = library.memoryConsents.filter(({ revokedAt }) => revokedAt === null);
        // Exactly one of the two decisions was taken. The other one was about something old.
        expect(library.memoryRevision).toBe(2);
        if (active.length === 1) {
          kept += 1;
          expect(active[0]?.consentVersion).toBe('project-memory-2');
          expect(library.instructions.map(({ id }) => id)).toContain(old.id);
          expect(library.memoryConsents.map(({ consentVersion }) => consentVersion)).toEqual([
            'project-memory-1',
            'project-memory-2',
          ]);
        } else {
          gone += 1;
          expect(active).toEqual([]);
          expect([library.notes, library.files, library.instructions]).toEqual([[], [], []]);
          expect(library.memoryConsents).toHaveLength(1);
          // Agreeing again brings nothing back.
          await consent(person, true, 2, 'project-memory-2');
          expect((await libraryOf(person)).instructions).toEqual([]);
        }
      }
      // Both outcomes were really seen.
      expect([kept > 0, gone > 0]).toEqual([true, true]);
    });
  });

  it('keeps every balance right while one person does everything at once', async () => {
    const person = await server.addPerson(90);
    await consent(person, true, 0);
    const { id: instructionId } = await instruct(person, 1);
    const kinds: readonly Partial<TaskRequest>[] = [
      ...TEMPORARY,
      ...TEMPORARY.map((parts) => ({ ...parts, isTemporary: true as const })),
      { modelId: B, instructionId, memoryRevision: 1 },
      { modelId: C, routePreference: 'economy' },
      { modelId: D, routePreference: 'frontier' },
      {
        modelId: A,
        taskType: 'create',
        outputFormat: 'pdf',
        toolPolicy: { allowedCapabilities: ['tools'], requireApproval: true },
      },
    ];
    let refused = 0;
    let accepted = 0;
    for (let round = 0; round < 3; round += 1) {
      // The limit for starts in a minute must not end them before the credits do.
      await owner.query('DELETE FROM auth.rate_limits');
      const startTwice = async (parts: Partial<TaskRequest>, index: number) => {
        const request = taskRequest(`Halo ${QUESTION}`, parts);
        const { epoch } = person.account;
        const { estimateId } = await quote(person, request);
        const body = { request, estimateId, epoch };
        // Two tabs send the same request.
        const answers = await Promise.all([
          person.send('POST', '/runs', body),
          person.send('POST', '/runs', body),
        ]);
        const reasons: unknown[] = [];
        const found = await Promise.all(
          answers.map(async (answer) => {
            if (answer.ok) return JobSchema.parse(await answer.json()).id;
            const { code, details } = ErrorSchema.parse(await answer.json());
            expect(code).toBe('QUOTA_EXCEEDED');
            reasons.push(details.reason);
            return undefined;
          }),
        );
        const [first, second] = found;
        const id = first ?? second;
        if (id === undefined) {
          // For the credits, and not because of too many unfinished tasks.
          expect(reasons).toEqual([undefined, undefined]);
          refused += 1;
        } else {
          accepted += 1;
          if (first !== undefined && second !== undefined) expect(first).toBe(second);
          if (index % 4 === round) await person.json('POST', `/runs/${id}/cancel`);
          await person.events(id);
        }
        jobs.push(id);
      };
      // As many at the same time as one person may have, and the next one as soon as one ends.
      const waiting = [...kinds.entries()];
      const jobs: (Uuid | undefined)[] = [];
      const line = async () => {
        for (let next = waiting.shift(); next; next = waiting.shift()) {
          await startTwice(next[1], next[0]);
        }
      };
      await Promise.all([line(), line(), line()]);
      await finished();
      await expectBooked();
      const { available, reserved } = await balanceOf(person);
      expect(available).toBeGreaterThanOrEqual(0);
      expect(reserved).toBe(0);
      await Promise.all(
        jobs.map(async (id) => {
          if (id !== undefined) await person.send('DELETE', `/runs/${id}/content`);
        }),
      );
    }
    // The credits really ran out on the way.
    expect(refused).toBeGreaterThan(0);
    expect(accepted).toBeGreaterThan(kinds.length / 2);
    expect(isKept(await server.dump())).not.toContain(QUESTION);
    await expectBooked();
  });
});

describe('a suggestion', () => {
  /** The rule of ADR-019, written again without the code of the product. */
  const expected = (
    list: readonly ModelDescriptor[],
    preference: RoutePreference,
    needs: { readonly capability: Capability; readonly maxOutputTokens: number },
  ): string | null => {
    let best: ModelDescriptor | undefined;
    for (const model of list) {
      const charge = model.answerCharge;
      if (!model.enabled || model.mode !== 'mock' || charge?.kind !== 'simulated') continue;
      if (model.tier === undefined || model.maxOutputTokens < needs.maxOutputTokens) continue;
      if (!model.capabilities.includes('text')) continue;
      if (!model.capabilities.includes(needs.capability)) continue;
      if (preference !== 'economy' && model.tier !== preference) continue;
      const other = best?.answerCharge;
      const price = other?.kind === 'simulated' ? other.simulatedCredits : Infinity;
      const isCheaper = charge.simulatedCredits < price;
      const isFirst = charge.simulatedCredits === price && best && model.id < best.id;
      if (isCheaper || isFirst) best = model;
    }
    return best?.id ?? null;
  };

  it('follows the rule for every combination of tier, ability, price and switch', () => {
    const [sample] = mockModels;
    if (!sample) throw new Error('There is no simulated model');
    /** The same numbers in every run. */
    let seed = 20_261_226;
    const pick = <T>(items: readonly T[]): T => {
      seed = (seed * 48_271) % 2_147_483_647;
      return items[seed % items.length] as T;
    };
    const TASKS = [
      { taskType: 'ask', capability: 'text' },
      { taskType: 'create', capability: 'tools' },
      { taskType: 'research', capability: 'search' },
      { taskType: 'code', capability: 'code' },
    ] as const;
    const seen = { some: 0, none: 0 };
    for (let round = 0; round < 4_000; round += 1) {
      const list = Array.from({ length: pick([0, 1, 2, 4, 6]) }, (_, index): ModelDescriptor => {
        const { tier: _tier, answerCharge: _charge, ...plain } = sample;
        const tier = pick(['economy', 'balanced', 'frontier', undefined] as const);
        const price = pick([0, 1, 2, 2, 5, 12, undefined]);
        const enabled = pick([true, true, true, false]);
        return {
          ...plain,
          id: `model-${pick(['a', 'b', 'c', 'd', 'e'])}-${index}`,
          capabilities: pick([
            ['text', 'tools', 'search', 'code'],
            ['text'],
            ['text', 'tools'],
            ['search'],
          ]),
          maxOutputTokens: pick([256, 1_024]),
          enabled,
          unavailableReason: enabled ? null : 'not_verified',
          ...(tier && { tier }),
          ...(price !== undefined && {
            answerCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(price) },
          }),
        };
      });
      const { taskType, capability } = pick(TASKS);
      const maxOutputTokens = pick([100, 512]);
      const preference = pick(['economy', 'balanced', 'frontier'] as const);
      const answer = ModelSuggestionSchema.parse(
        suggestFor(list, { preference, mode: 'mock', taskType, maxOutputTokens }),
      );
      const model = expected(list, preference, { capability, maxOutputTokens });
      expect(answer.modelId, JSON.stringify({ list, preference, taskType })).toBe(model);
      const listed = list.find(({ id }) => id === model);
      expect(answer.answerCharge).toEqual(listed?.answerCharge ?? null);
      seen[model === null ? 'none' : 'some'] += 1;
    }
    expect(Math.min(seen.some, seen.none)).toBeGreaterThan(500);
  });
});
