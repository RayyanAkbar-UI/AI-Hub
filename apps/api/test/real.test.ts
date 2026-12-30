import {
  AccountExportSchema,
  CreditStatementSchema,
  ErrorSchema,
  EstimateSchema,
  JobSchema,
  LiveHeldListSchema,
  LiveStatusSchema,
  microIdr,
  RunEventSchema,
  type Estimate,
  type Job,
  type LiveStatus,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { createPool, writeRealApproval, type Pool } from '@ai-hub/storage';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  countWaiting,
  simulatedLedger,
  type TestDatabase,
} from '../../../packages/storage/test/support.ts';
import { createRealCheck } from '../src/real.ts';
import {
  createPretendedProvider,
  REAL_ABOVE,
  REAL_MODEL,
  REAL_PER_CALL,
  REAL_STEPS,
  REAL_USED,
  type PretendedProvider,
  type RealScript,
  type RealStep,
} from './pretended-adapter.ts';
import { REAL_ROUTES, ROUTES } from './routes.ts';
import { createTestServer, start, taskRequest, type Person, type TestServer } from './support.ts';

const MARK = 'rahasia-nasi-uduk-7731';

const question = (script: RealScript, changes: Partial<TaskRequest> = {}): TaskRequest =>
  taskRequest(`${script} ${MARK}`, {
    mode: 'live',
    modelId: REAL_MODEL,
    maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(REAL_PER_CALL * 2) },
    ...changes,
  });

describe.skipIf(!canRunPostgres)('real answers', { timeout: 60_000 }, () => {
  let server: TestServer;
  let owner: Pool;
  let pretended: PretendedProvider;
  let person: Person;
  let other: Person;
  let before: string;

  beforeAll(async () => {
    pretended = createPretendedProvider();
    server = await createTestServer({ real: pretended.connection, maintenanceMs: 50 });
    owner = createPool({ url: server.cluster.ownerUrl, maxConnections: 2 });
    person = await server.addPerson(1_000);
    other = await server.addPerson(1_000);
    await other.events((await start(other, taskRequest('answer'))).id);
  }, 60_000);
  afterAll(async () => {
    await owner.end();
    await server.stop();
  });
  beforeEach(async () => {
    pretended.arrived.length = 0;
    pretended.at = () => undefined;
    pretended.hasKey = true;
    await owner.query('DELETE FROM auth.rate_limits');
    before = await simulatedLedger(owner);
  });
  afterEach(async () => {
    expect(await simulatedLedger(owner)).toBe(before);
    const { rows } = await owner.query<{ count: number }>('SELECT real_differences() AS count');
    expect(rows).toEqual([{ count: 0 }]);
  });

  const approve = (changes: { limit?: number; maxCalls?: number; endsInMs?: number } = {}) => {
    const { limit = REAL_PER_CALL * 50, maxCalls = 100, endsInMs = 3_600_000 } = changes;
    return writeRealApproval(
      owner,
      {
        id: randomUUID(),
        ownerId: person.account.id,
        provider: 'openai',
        modelId: REAL_MODEL,
        limitMicroIdr: microIdr(limit),
        maxCalls,
        startsAt: new Date(Date.now() - 1_000).toISOString(),
        endsAt: new Date(Date.now() + endsInMs).toISOString(),
      },
      REAL_PER_CALL,
    );
  };
  const status = async (who: Person = person): Promise<LiveStatus> =>
    LiveStatusSchema.parse(await who.json('GET', '/real'));
  const estimate = async (request: TaskRequest): Promise<Estimate> =>
    EstimateSchema.parse(
      await person.json('POST', '/real/estimates', { request, epoch: person.account.epoch }),
    );
  const send = (request: TaskRequest, estimateId: Uuid, who = person) =>
    who.send('POST', '/real/runs', { request, estimateId, epoch: who.account.epoch });
  const ask = async (script: RealScript): Promise<Job> => {
    const request = question(script);
    const { estimateId } = await estimate(request);
    return JobSchema.parse(await (await send(request, estimateId)).json());
  };
  const jobOf = async ({ id }: Job): Promise<Job> =>
    JobSchema.parse(await person.json('GET', `/runs/${id}`));
  const finish = async (job: Job) => {
    const events = (await person.events(job.id)).map((event) => RunEventSchema.parse(event));
    expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
    return { job: await jobOf(job), events, last: events.at(-1), status: await status() };
  };
  const refusalOf = async (response: Response) => {
    const { code, details, retryable } = ErrorSchema.parse(await response.json());
    return [response.status, code, details.reason, retryable];
  };
  /** Holds every call at this step. */
  const holdAt = (step: RealStep) => {
    const reached = Promise.withResolvers<undefined>();
    const released = Promise.withResolvers<undefined>();
    pretended.at = (now) => {
      if (now !== step) return undefined;
      reached.resolve(undefined);
      return released.promise;
    };
    return { reached: reached.promise, release: () => released.resolve(undefined) };
  };
  const chargedIn = (events: readonly RunEvent[]) =>
    events.flatMap((event) =>
      event.kind === 'usage.reported' ? [event.payload.usage.totalCharge] : [],
    );

  it('answer one question, with its exact cost in rupiah', async () => {
    await approve();
    const request = question('answer');
    const quoted = await estimate(request);
    expect(quoted).toMatchObject({
      mode: 'live',
      worstCaseCharge: { kind: 'real', amountMicroIdr: REAL_PER_CALL },
      limits: { maxSteps: 1, timeoutSeconds: 5 },
    });
    const response = await send(request, quoted.estimateId);
    expect(response.status).toBe(201);
    const started = JobSchema.parse(await response.json());
    expect(started).toMatchObject({ mode: 'live', type: 'ask' });
    const { job, events, last, status: after } = await finish(started);
    expect(job.status).toBe('completed');
    expect(events.map(({ kind }) => kind)).toEqual([
      'run.started',
      'text.delta',
      'usage.reported',
      'run.completed',
    ]);
    expect(events[0]?.payload).toEqual({ modelId: REAL_MODEL, mode: 'live' });
    expect(chargedIn(events)).toEqual([
      { kind: 'real', currency: 'IDR', amountMicroIdr: REAL_USED },
    ]);
    expect(last?.payload).toEqual({
      messageId: job.resultRefs.map((ref) => 'messageId' in ref && ref.messageId)[0],
    });
    expect(after).toMatchObject({
      offReason: null,
      calls: 1,
      settledMicroIdr: REAL_USED,
      reservedMicroIdr: 0,
    });
    // The adapter is told what was reserved, and not the higher amount that the person agreed to.
    expect(pretended.arrived).toEqual([{ prompt: request.prompt, accepted: REAL_PER_CALL }]);
  });

  describe('book', () => {
    beforeEach(() => approve());
    const known: readonly [RealScript, Job['status'], string | undefined, number][] = [
      ['cut-off', 'completed', undefined, REAL_USED],
      ['refused', 'failed', 'PROVIDER_FAILED', REAL_USED],
      ['above', 'completed', undefined, REAL_ABOVE],
    ];
    it.each(known)('the exact cost of "%s"', async (script, how, code, amount) => {
      const { job, events, last, status: after } = await finish(await ask(script));
      expect([job.status, job.error?.code]).toEqual([how, code]);
      expect(chargedIn(events)).toEqual([
        { kind: 'real', currency: 'IDR', amountMicroIdr: amount },
      ]);
      expect(after).toMatchObject({ calls: 1, settledMicroIdr: amount, reservedMicroIdr: 0 });
      const cutOff = last?.kind === 'run.completed' ? last.payload.cutOff : undefined;
      expect(cutOff).toBe(script === 'cut-off' ? 'output_limit' : undefined);
      expect(after.offReason).toBe(script === 'above' ? 'ledger_mismatch' : null);
      if (script === 'above') {
        const request = question('answer');
        const body = { request, epoch: person.account.epoch };
        expect(await refusalOf(await person.send('POST', '/real/estimates', body))).toEqual([
          403,
          'MODE_DISABLED',
          'ledger_mismatch',
          false,
        ]);
      }
    });

    // The second part is what an administrator sees of a report that nobody may book by itself.
    const unknown: readonly [RealScript, number | null][] = [
      ['throw', null],
      ['two-reports', null],
      ['no-report', null],
      ['report-taken-back', REAL_USED],
      ['text-after-report', REAL_USED],
      ['simulated-report', null],
      ['invalid-event', null],
      // No end, or one that does not fit.
      ['report-without-end', REAL_USED],
      ['report-then-throw', REAL_USED],
      ['another-message', REAL_USED],
      // More after the end.
      ['end-twice', REAL_USED],
      ['end-then-failure', REAL_USED],
      ['end-then-report', REAL_USED],
      ['end-then-throw', REAL_USED],
      ['end-then-silence', REAL_USED],
    ];
    it.each(unknown)('nothing and hold everything after "%s"', async (script, reported) => {
      const { job, events, status: after } = await finish(await ask(script));
      expect([job.status, job.error?.code]).toEqual(['failed', 'UNKNOWN_USAGE']);
      // Neither an event nor a number may look like a cost of zero.
      expect(chargedIn(events)).toEqual([]);
      expect(after).toMatchObject({
        calls: 1,
        settledMicroIdr: 0,
        reservedMicroIdr: REAL_PER_CALL,
        held: { count: 1, amountMicroIdr: REAL_PER_CALL },
      });
      expect(pretended.arrived).toHaveLength(1);
      const { reservations } = LiveHeldListSchema.parse(
        await server.admin.json('GET', '/real/held'),
      );
      expect(reservations.at(-1)?.reportedMicroIdr).toBe(reported);
      // It stays so: neither the regular work nor a restart sends, books or ends it again.
      const entries = await owner.query('SELECT * FROM real_entries ORDER BY position');
      await server.restart();
      expect((await owner.query('SELECT * FROM real_entries ORDER BY position')).rows).toEqual(
        entries.rows,
      );
      expect((await finish(job)).events).toEqual(events);
      expect(pretended.arrived).toHaveLength(1);
    });

    it('nothing and free everything if nothing was sent', async () => {
      const { job, status: after } = await finish(await ask('nothing-sent'));
      expect([job.status, job.error?.code]).toEqual(['failed', 'INVALID_INPUT']);
      expect(after).toMatchObject({ calls: 0, settledMicroIdr: 0, reservedMicroIdr: 0 });
    });
  });

  describe('a stop', () => {
    beforeEach(() => approve());
    const cancel = (job: Job) => person.json<Job>('POST', `/runs/${job.id}/cancel`);
    const resume = () => server.admin.json('POST', '/admin/beta/pause', { isPaused: false });
    const nothing = async () => undefined;
    const ways: readonly [string, (job: Job) => Promise<unknown>, () => Promise<unknown>][] = [
      ['of the person', cancel, nothing],
      ['of the approval', () => server.admin.json('POST', '/real/stop'), nothing],
      [
        'by the pause for everyone',
        () => server.admin.json('POST', '/admin/beta/pause', { isPaused: true }),
        resume,
      ],
      ['of all tasks', () => server.admin.json('POST', '/admin/beta/stop'), resume],
      ['of the server', () => server.restart(), nothing],
    ];

    describe.each(ways)('%s', (way, stop, goOn) => {
      it.each(REAL_STEPS)('while a call stands still at "%s"', async (step) => {
        const hold = holdAt(step);
        const job = await ask('wait');
        // The answer of "wait" never comes that far.
        if (step === 'answered') pretended.at = () => undefined;
        else await hold.reached;
        if (step === 'answered') await expect.poll(() => pretended.arrived.length).toBe(1);
        const stopping = stop(job);
        // The end of the approval and the pause do not wait for the call, but its signal is set.
        await stopping;
        const sentAtAnswer = pretended.arrived.length;
        hold.release();
        await expect.poll(async () => (await jobOf(job)).finishedAt).not.toBeNull();
        await goOn();
        const isSent = step === 'sent' || step === 'answered';
        expect(sentAtAnswer).toBe(isSent ? 1 : 0);
        expect(pretended.arrived).toHaveLength(sentAtAnswer);
        const { job: ended, events, status: after } = await finish(job);
        const isHeld = step !== 'before-mark';
        expect(after).toMatchObject({
          calls: isHeld ? 1 : 0,
          settledMicroIdr: 0,
          reservedMicroIdr: isHeld ? REAL_PER_CALL : 0,
          held: { count: isHeld ? 1 : 0 },
        });
        if (isHeld) expect(ended.error?.code).toBe('UNKNOWN_USAGE');
        else expect(ended.error?.code).not.toBe('UNKNOWN_USAGE');
        expect(chargedIn(events)).toEqual([]);
        // The stop of all tasks sets the signal before it asks for the end of each task. A call that
        // ends in between was never asked, and both orders are right.
        if (way !== 'of all tasks') expect(ended.cancelRequested).toBe(way === 'of the person');
      });
    });

    it('waits a short time for the cost, and books it', async () => {
      const job = await ask('late-bill');
      await expect.poll(() => pretended.arrived.length).toBe(1);
      await cancel(job);
      const { job: ended, events, status: after } = await finish(job);
      expect(ended.status).toBe('cancelled');
      expect(events.slice(-2).map(({ kind }) => kind)).toEqual(['usage.reported', 'run.cancelled']);
      expect(after).toMatchObject({ settledMicroIdr: REAL_USED, reservedMicroIdr: 0 });
    });

    it('between the report and the end holds the money', async () => {
      const job = await ask('report-then-silence');
      await expect.poll(() => pretended.arrived.length).toBe(1);
      await cancel(job);
      const { job: ended, events, status: after } = await finish(job);
      expect(ended).toMatchObject({ cancelRequested: true, error: { code: 'UNKNOWN_USAGE' } });
      expect(chargedIn(events)).toEqual([]);
      expect(after).toMatchObject({ settledMicroIdr: 0, reservedMicroIdr: REAL_PER_CALL });
      expect(pretended.arrived).toHaveLength(1);
    });

    it('does not wait for a provider that ignores it', async () => {
      const job = await ask('ignore-stop');
      await expect.poll(() => pretended.arrived.length).toBe(1);
      const begun = performance.now();
      await cancel(job);
      expect(performance.now() - begun).toBeLessThan(4_000);
      expect((await finish(job)).job.error?.code).toBe('UNKNOWN_USAGE');
    });

    it('shows the administrator what the provider said, without booking it', async () => {
      const job = await ask('wait');
      await expect.poll(() => pretended.arrived.length).toBe(1);
      await cancel(job);
      const { reservations } = LiveHeldListSchema.parse(
        await server.admin.json('GET', '/real/held'),
      );
      const { status: after } = await finish(job);
      expect(reservations.at(-1)).toMatchObject({
        approvalId: after.approval?.id,
        amountMicroIdr: REAL_PER_CALL,
        reportedMicroIdr: REAL_USED,
      });
      expect(JSON.stringify(reservations)).not.toContain(person.account.id);
      expect(JSON.stringify(reservations)).not.toContain(job.id);
    });

    it('comes too late for an answer that is complete and paid', async () => {
      const { job } = await finish(await ask('answer'));
      expect((await cancel(job)).status).toBe('completed');
      await server.admin.json('POST', '/real/stop');
      expect((await status()).settledMicroIdr).toBe(REAL_USED);
    });
  });

  it.each(REAL_STEPS)('do not let a new approval begin while a call is at "%s"', async (step) => {
    await approve();
    const hold = holdAt(step);
    const job = await ask('answer');
    await hold.reached;
    await expect(approve()).rejects.toMatchObject({ reason: 'busy' });
    hold.release();
    expect((await finish(job)).job.status).toBe('completed');
    await approve();
  });

  it('stop a call that takes longer than it may', async () => {
    const slow = createPretendedProvider({ callMs: 1_000 });
    const second = await createTestServer({ real: slow.connection });
    const pool = createPool({ url: second.cluster.ownerUrl, maxConnections: 1 });
    try {
      const { admin } = second;
      const { id: ownerId, epoch } = admin.account;
      const approval = {
        id: randomUUID() as Uuid,
        ownerId,
        provider: 'openai',
        modelId: REAL_MODEL,
        limitMicroIdr: REAL_PER_CALL,
        maxCalls: 1,
        startsAt: new Date(Date.now() - 1_000).toISOString(),
        endsAt: new Date(Date.now() + 60_000).toISOString(),
      } as const;
      await writeRealApproval(pool, approval, REAL_PER_CALL);
      const request = question('ignore-stop');
      const { estimateId } = await admin.json<Estimate>('POST', '/real/estimates', {
        request,
        epoch,
      });
      const { id } = await admin.json<Job>('POST', '/real/runs', { request, estimateId, epoch });
      const events = await admin.events(id);
      expect(events.at(-1)).toMatchObject({ payload: { error: { code: 'UNKNOWN_USAGE' } } });
    } finally {
      await pool.end();
      await second.stop();
    }
  });

  describe('30 starts at once', () => {
    it('never pass the number of calls or the amount', async () => {
      await approve({ limit: REAL_PER_CALL * 2, maxCalls: 2 });
      const requests = await Promise.all(
        Array.from({ length: 30 }, async () => {
          const request = question('no-report');
          return { request, estimateId: (await estimate(request)).estimateId };
        }),
      );
      const seen = new Set<unknown>();
      for (let round = 0; round < 4; round += 1) {
        await owner.query('DELETE FROM auth.rate_limits');
        const answers = await Promise.all(
          requests.map(({ request, estimateId }) => send(request, estimateId)),
        );
        for (const answer of answers) {
          if (answer.ok) await finish((await answer.json()) as Job);
          else seen.add((await refusalOf(answer)).join(' '));
        }
      }
      expect(pretended.arrived).toHaveLength(2);
      expect(seen).toContain('402 QUOTA_EXCEEDED calls_used false');
      expect(await status()).toMatchObject({ calls: 2, reservedMicroIdr: REAL_PER_CALL * 2 });
    });

    it('with the same ID send one request', async () => {
      await approve();
      const request = question('answer');
      const { estimateId } = await estimate(request);
      const answers = await Promise.all(
        Array.from({ length: 30 }, () => send(request, estimateId)),
      );
      const jobs = await Promise.all(answers.map(async (one) => (await one.json()) as Job));
      expect(new Set(jobs.map(({ id }) => id)).size).toBe(1);
      expect(
        answers
          .map(({ status: code }) => code)
          .toSorted()
          .at(-1),
      ).toBe(201);
      await finish(jobs[0] as Job);
      // Also after its end, and although another question may not have its ID.
      expect((await send(request, estimateId)).status).toBe(200);
      const changed = await send({ ...request, prompt: 'answer lain' }, estimateId);
      expect(await refusalOf(changed)).toEqual([409, 'INVALID_INPUT', 'request_changed', false]);
      expect(pretended.arrived).toHaveLength(1);
    });
  });

  describe('a fault', () => {
    beforeEach(() => approve());

    it.each([
      ['before-mark', false],
      ['after-mark', true],
      ['sent', true],
      ['answered', true],
    ] as const)('that kills the server at "%s"', async (step, isHeld) => {
      let job: Job | undefined;
      await server.crashDuring(
        async () => {
          job = await ask('answer');
          await expect
            .poll(async () => (await jobOf(job as Job)).status)
            .toBe(isHeld ? 'running' : 'queued');
          // The rest of the way to the step has nothing that the database could show.
          await new Promise((resolve) => setTimeout(resolve, 300));
        },
        undefined,
        step,
      );
      const { job: ended, status: after } = await finish(job as Job);
      expect(ended.error?.code).toBe(isHeld ? 'UNKNOWN_USAGE' : 'SERVER_FAILED');
      expect(after).toMatchObject({
        offReason: null,
        calls: isHeld ? 1 : 0,
        settledMicroIdr: 0,
        reservedMicroIdr: isHeld ? REAL_PER_CALL : 0,
        held: { count: isHeld ? 1 : 0 },
      });
      expect(pretended.arrived).toEqual([]);
    });

    it('at the commit of the mark sends nothing, and only a stored mark holds the money', async () => {
      const MARKING = 'SET sent_at = clock_timestamp()';
      server.breakNextCommit(MARKING, 'before');
      const lost = await finish(await ask('answer'));
      expect(lost.status).toMatchObject({ calls: 0, reservedMicroIdr: 0 });
      server.breakNextCommit(MARKING, 'after');
      const stored = await finish(await ask('answer'));
      expect(stored.job.error?.code).toBe('UNKNOWN_USAGE');
      expect(stored.status).toMatchObject({ calls: 1, held: { count: 1 } });
      expect(pretended.arrived).toEqual([]);
    });

    it.each(['before', 'after'] as const)(
      'at the commit of the result (%s) books it once all the same',
      async (moment) => {
        server.breakNextCommit("SET status = 'settled'", moment);
        const { job, status: after } = await finish(await ask('answer'));
        expect(job.status).toBe('completed');
        expect(after).toMatchObject({ calls: 1, settledMicroIdr: REAL_USED, reservedMicroIdr: 0 });
        expect(pretended.arrived).toHaveLength(1);
      },
    );

    it('at the commit of the reservation can be repeated without a second call', async () => {
      const request = question('answer');
      const { estimateId } = await estimate(request);
      server.breakNextCommit('INSERT INTO real_reservations', 'after');
      expect((await send(request, estimateId)).status).toBe(500);
      const again = await send(request, estimateId);
      expect(again.status).toBe(200);
      await finish((await again.json()) as Job);
      expect(pretended.arrived).toHaveLength(1);
    });

    it('that leaves a reservation behind gives it back, but never one with a mark', async () => {
      const request = question('answer');
      const { estimateId } = await estimate(request);
      server.breakNextCommit('INSERT INTO real_reservations', 'after');
      expect((await send(request, estimateId)).status).toBe(500);
      // Nobody repeats it, so the regular work ends it.
      await expect.poll(async () => (await status()).reservedMicroIdr).toBe(0);
      expect((await status()).calls).toBe(0);
    });
  });

  describe('a changed fact', () => {
    beforeEach(() => approve());

    it('between the reservation and the mark sends nothing and names the reason', async () => {
      const hold = holdAt('before-mark');
      const job = await ask('answer');
      await hold.reached;
      pretended.hasKey = false;
      hold.release();
      const { last, status: after } = await finish(job);
      expect(last).toMatchObject({
        kind: 'run.failed',
        payload: { error: { code: 'MODE_DISABLED', details: { reason: 'not_configured' } } },
      });
      expect(after).toMatchObject({ offReason: 'not_configured', calls: 0, reservedMicroIdr: 0 });
      expect(pretended.arrived).toEqual([]);
    });

    it('in the amounts stops the call that goes on, and no simulated task', async () => {
      const job = await ask('wait');
      await expect.poll(() => pretended.arrived.length).toBe(1);
      await owner.query('UPDATE real_totals SET settled = settled + 1');
      // The comparison of the day is due.
      await owner.query("UPDATE reconciliations SET checked_at = now() - interval '2 days'");
      await expect.poll(async () => (await jobOf(job)).finishedAt).not.toBeNull();
      expect((await status()).offReason).toBe('ledger_mismatch');
      expect(server.log.some((line) => line.includes('real.mismatch'))).toBe(true);
      await owner.query('UPDATE real_totals SET settled = settled - 1');
      expect(CreditStatementSchema.parse(await other.json('GET', '/credits')).isPaused).toBe(false);
    });
  });

  describe('held money', () => {
    const heldId = async (): Promise<Uuid> => {
      const { reservations } = LiveHeldListSchema.parse(
        await server.admin.json('GET', '/real/held'),
      );
      const id = reservations.at(-1)?.id;
      if (!id) throw new Error('Nothing is held');
      return id;
    };
    const settle = (id: Uuid, billedMicroIdr: number, who: Person = server.admin) =>
      who.send('POST', `/real/held/${id}/settle`, { billedMicroIdr });

    it('is booked by an administrator, once', async () => {
      await approve();
      await finish(await ask('no-report'));
      const id = await heldId();
      const list = LiveHeldListSchema.parse(await (await settle(id, REAL_USED)).json());
      expect(list.reservations.some((one) => one.id === id)).toBe(false);
      expect((await settle(id, REAL_USED)).status).toBe(200);
      expect((await settle(id, REAL_USED + 1)).status).toBe(409);
      expect(await status()).toMatchObject({ settledMicroIdr: REAL_USED, reservedMicroIdr: 0 });
    });

    it('that was billed above its reservation stops the call that goes on', async () => {
      await approve();
      await finish(await ask('no-report'));
      const id = await heldId();
      const job = await ask('wait');
      await expect.poll(() => pretended.arrived.length).toBe(2);
      expect((await settle(id, REAL_ABOVE)).status).toBe(200);
      await expect.poll(async () => (await jobOf(job)).finishedAt).not.toBeNull();
      expect(await status()).toMatchObject({
        offReason: 'ledger_mismatch',
        settledMicroIdr: REAL_ABOVE,
        held: { count: 1 },
      });
    });
  });

  describe('for others', () => {
    it('do not exist on a server without live mode', async () => {
      const plain = await createTestServer();
      try {
        for (const [method, path] of REAL_ROUTES) {
          const { admin } = plain;
          const body = method === 'GET' ? undefined : {};
          expect((await admin.send(method, path.replace(':id', randomUUID()), body)).status).toBe(
            404,
          );
        }
      } finally {
        await plain.stop();
      }
    });

    it('are all known to these tests', async () => {
      const { createApp } = await import('../src/app.ts');
      const app = createApp({ hosts: [], real: pretended.connection } as never);
      const found = app.routes
        .filter(({ method }) => method !== 'ALL')
        .map(({ method, path }) => `${method} ${path}`);
      expect(found.toSorted()).toEqual(
        [...ROUTES, ...REAL_ROUTES].map(([method, path]) => `${method} /api/v1${path}`).toSorted(),
      );
    });

    it('are refused on every route, and tell nothing', async () => {
      await approve();
      const request = question('answer');
      const { estimateId } = await estimate(request);
      const { epoch } = other.account;
      const bodies: Record<string, object> = {
        '/real/estimates': { request, epoch },
        '/real/runs': { request, estimateId, epoch },
        '/real/held/:id/settle': { billedMicroIdr: 0 },
      };
      for (const [method, path, kind] of REAL_ROUTES) {
        const address = path.replace(':id', randomUUID());
        const body = method === 'GET' ? undefined : (bodies[path] ?? {});
        const nobody = await server.browser().send(method, address, body);
        expect([path, ...(await refusalOf(nobody))]).toEqual([
          path,
          401,
          'NOT_SIGNED_IN',
          undefined,
          false,
        ]);
        const answer = await other.send(method, address, body);
        const text = await answer.clone().text();
        const reason = kind === 'admin' ? undefined : 'other_account';
        expect([path, ...(await refusalOf(answer))]).toEqual([
          path,
          403,
          'FORBIDDEN',
          reason,
          false,
        ]);
        for (const secret of [person.account.id, REAL_MODEL, String(REAL_PER_CALL)]) {
          expect(text).not.toContain(secret);
        }
      }
      expect(pretended.arrived).toEqual([]);
    });

    it('are the same numbers for an administrator, who still cannot ask', async () => {
      await approve();
      const { job } = await finish(await ask('answer'));
      expect(await status(server.admin)).toEqual(await status());
      const { admin } = server;
      const request = question('answer');
      const body = { request, epoch: admin.account.epoch };
      expect(await refusalOf(await admin.send('POST', '/real/estimates', body))).toEqual([
        403,
        'FORBIDDEN',
        'other_account',
        false,
      ]);
      for (const who of [admin, other]) {
        for (const [method, path] of [
          ['GET', `/runs/${job.id}`],
          ['GET', `/runs/${job.id}/events`],
          ['POST', `/runs/${job.id}/cancel`],
        ] as const) {
          expect((await who.send(method, path, method === 'POST' ? {} : undefined)).status).toBe(
            404,
          );
        }
      }
    });
  });

  it('refuse everything that is more than one question', async () => {
    await approve();
    const { epoch } = person.account;
    const wrong: Partial<TaskRequest>[] = [
      { taskType: 'compare', additionalModelIds: ['b'] },
      { prompt: 'x'.repeat(2_001) },
      { maxOutputTokens: 1_501 },
      { toolPolicy: { allowedCapabilities: ['tools'], requireApproval: true } },
      { reviewModelId: 'b' },
      { projectId: randomUUID() },
      { isTemporary: true },
      { maxCharge: taskRequest('x').maxCharge },
      { mode: 'mock', maxCharge: taskRequest('x').maxCharge },
    ];
    for (const changes of wrong) {
      const request = question('answer', changes);
      const answer = await person.send('POST', '/real/estimates', { request, epoch });
      expect((await refusalOf(answer)).slice(0, 2), JSON.stringify(changes)).toEqual([
        400,
        'INVALID_INPUT',
      ]);
    }
    // The routes for simulated tasks go on refusing live mode.
    const request = question('answer');
    for (const [path, body] of [
      ['/estimates', { request, epoch }],
      ['/runs', { request, estimateId: randomUUID(), epoch }],
    ] as const) {
      expect((await refusalOf(await person.send('POST', path, body))).slice(0, 2)).toEqual([
        403,
        'MODE_DISABLED',
      ]);
    }
  });

  it('say which reason passes by itself', async () => {
    await approve();
    const first = question('wait');
    const second = question('answer');
    const estimates = [await estimate(first), await estimate(second)] as const;
    const job = JobSchema.parse(await (await send(first, estimates[0].estimateId)).json());
    await expect.poll(() => pretended.arrived.length).toBe(1);
    expect(await refusalOf(await send(second, estimates[1].estimateId))).toEqual([
      429,
      'RATE_LIMITED',
      'busy',
      true,
    ]);
    expect((await status()).offReason).toBe('busy');
    await person.json('POST', `/runs/${job.id}/cancel`);
  });

  it('end with the access of the person', async () => {
    const saved = person;
    person = await server.addPerson(10);
    before = await simulatedLedger(owner);
    try {
      await approve();
      const job = await ask('wait');
      await expect.poll(() => pretended.arrived.length).toBe(1);
      await owner.query('UPDATE accounts SET access_ends_at = now() WHERE id = $1', [
        person.account.id,
      ]);
      await expect.poll(async () => (await jobOf(job)).finishedAt).not.toBeNull();
      expect(await jobOf(job)).toMatchObject({
        cancelRequested: true,
        error: { code: 'UNKNOWN_USAGE' },
      });
      const request = question('answer');
      const body = { request, epoch: person.account.epoch };
      expect(await refusalOf(await person.send('POST', '/real/estimates', body))).toEqual([
        403,
        'FORBIDDEN',
        'access_ended',
        false,
      ]);
      expect((await person.send('GET', '/real')).status).toBe(200);
    } finally {
      person = saved;
    }
  });

  it('do not use up the unfinished simulated tasks of a person', async () => {
    await approve();
    const job = await ask('wait');
    await expect.poll(() => pretended.arrived.length).toBe(1);
    const simulated = [];
    for (let index = 0; index < 3; index += 1) {
      simulated.push(await start(person, taskRequest('wait kopi')));
    }
    await expect(start(person, taskRequest('wait'))).rejects.toThrow('open_runs');
    for (const { id } of [...simulated, job]) await person.json('POST', `/runs/${id}/cancel`);
    before = await simulatedLedger(owner);
  });

  describe('in the export', () => {
    const exportWith = async (query = '') => person.send('GET', `/me/data${query}`);
    const modesIn = async (response: Response) => {
      const { runs } = AccountExportSchema.parse(await response.json());
      return new Set(runs.map(({ job }) => job.mode));
    };

    it('are there only if the page asks for them', async () => {
      await approve();
      await person.events((await start(person, taskRequest('answer'))).id);
      before = await simulatedLedger(owner);
      await finish(await ask('cut-off'));
      const plain = await exportWith();
      expect(await plain.clone().text()).not.toContain('cutOff');
      expect(await modesIn(plain)).toEqual(new Set(['mock']));
      expect(await modesIn(await exportWith('?include=feedback-explanation'))).toEqual(
        new Set(['mock']),
      );
      for (const query of [
        '?include=real-runs',
        '?include=real-runs&include=feedback-explanation',
      ]) {
        expect(await modesIn(await exportWith(query))).toEqual(new Set(['mock', 'live']));
      }
      for (const query of ['?include=real-runs&include=real-runs', '?include=other']) {
        expect((await exportWith(query)).status).toBe(400);
      }
    });

    it('have no question, and no cost where nobody knows it', async () => {
      await approve();
      const { job } = await finish(await ask('no-report'));
      const { runs } = AccountExportSchema.parse(
        await (await exportWith('?include=real-runs')).json(),
      );
      const found = runs.find((run) => run.job.id === job.id);
      expect(chargedIn(found?.events ?? [])).toEqual([]);
      expect(JSON.stringify(runs)).not.toContain(MARK);
    });
  });

  it('leave no question in the log, the database or an error', async () => {
    await approve();
    await finish(await ask('throw'));
    await finish(await ask('refused'));
    const dump = await server.dump();
    for (const text of [MARK, 'Foreign text']) {
      expect(dump).not.toContain(text);
      expect(server.log.join('\n')).not.toContain(text);
    }
  });

  it('need a longest duration that is a positive number', () => {
    for (const callMs of [0, -1, Number.NaN, Infinity, 1.5]) {
      expect(() => createRealCheck({ ...pretended.connection, callMs })).toThrow(RangeError);
    }
  });

  it('wait for nothing in the database after a test', async () => {
    expect(await countWaiting({ owner } as TestDatabase)).toBe(0);
  });
});
