import { liveOffReasonOf, microIdr, type LiveOffReason, type Uuid } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  countRealDifferences,
  deleteAccountData,
  endRealApproval,
  findRun,
  forgetExpiredEstimates,
  listRealHeld,
  listRuns,
  listUnfinishedRuns,
  markDispatched,
  pauseRuns,
  readRealOverview,
  readRealStatus,
  requestCancel,
  reserveRealRun,
  reserveRun,
  resumeRuns,
  saveRealEstimate,
  settleRealHeld,
  writePriceInputs,
  type NewRealRun,
  type RealCheck,
} from '../src/index.ts';
import { canRunPostgres } from './cluster.ts';
import {
  approveFor,
  CALL_MS,
  checkWith,
  finishWith,
  mark,
  MODEL,
  PER_CALL,
  prepareRealRun,
  realRows,
} from './real-support.ts';
import {
  addPerson,
  countWaiting,
  createTestDatabase,
  findImbalance,
  prepareRun,
  simulatedLedger,
  type TestDatabase,
  type TestPerson,
} from './support.ts';

const refused = (reason: string) => expect.objectContaining({ reason }) as Error;
const refusal = (name: string) => expect.objectContaining({ refusal: name }) as Error;
const pgError = (code: string) => expect.objectContaining({ code }) as Error;
const check = checkWith();
const USED = microIdr(18_000_003);

/**
 * ADR-027 with a real database, and without any provider. `apps/api/test/real.test.ts` has the same
 * rules with the server and a pretended one.
 */
describe.skipIf(!canRunPostgres)('real money', { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let person: TestPerson;
  let other: TestPerson;
  let admin: TestPerson;
  let before: string;

  beforeAll(async () => {
    database = await createTestDatabase();
    person = await addPerson(database, 100);
    other = await addPerson(database, 100);
    admin = await addPerson(database, 100, 'admin');
    // So that there is something that could change.
    await reserveRun(database.app, await prepareRun(database, person, 10));
  }, 60_000);
  afterAll(() => database.stop());
  beforeEach(async () => {
    before = await simulatedLedger(database.owner);
  });
  afterEach(async () => {
    // Whatever a test did, no simulated credit has moved and every real amount fits its entries.
    expect(await simulatedLedger(database.owner)).toBe(before);
    expect(await findImbalance(database)).toBeUndefined();
    expect(await countRealDifferences(database.app)).toBe(0);
    // Nothing of a test may stand in the way of the next one.
    for (const { runId, ownerId, mode } of await listUnfinishedRuns(database.app)) {
      if (mode === 'live') await finishWith(database, { id: runId, ownerId } as NewRealRun, null);
    }
  });

  const reserve = async (using = check): Promise<NewRealRun> => {
    const run = await prepareRealRun(database, person, using);
    await reserveRealRun(database.app, run, using);
    return run;
  };
  const sent = async (): Promise<NewRealRun> => {
    const run = await reserve();
    expect(await mark(database, run)).toEqual({ isMarked: true });
    return run;
  };
  const status = (using = check) => readRealStatus(database.app, person.id, using);
  const entriesOf = async ({ reservationId }: NewRealRun) =>
    (await realRows(database)).entries
      .filter(({ reservation_id: id }) => id === reservationId)
      .map(({ type, amount }) => [type, amount]);

  describe('a call', () => {
    beforeEach(() => approveFor(database, person));

    it('is reserved, marked, booked with its exact cost, and frees the rest', async () => {
      const run = await sent();
      expect(await status()).toMatchObject({
        offReason: 'busy',
        calls: 1,
        reservedMicroIdr: PER_CALL,
      });
      await finishWith(database, run, USED);
      expect(await entriesOf(run)).toEqual([
        ['reserve', PER_CALL],
        ['send', 0],
        ['settle', USED],
        ['release', PER_CALL - USED],
      ]);
      expect(await status()).toMatchObject({
        offReason: null,
        calls: 1,
        settledMicroIdr: USED,
        reservedMicroIdr: 0,
        held: { count: 0, amountMicroIdr: 0 },
      });
    });

    it('is booked once, whatever comes second', async () => {
      const run = await sent();
      const results = await Promise.all([
        finishWith(database, run, USED),
        finishWith(database, run, null),
        finishWith(database, run, microIdr(5)),
      ]);
      expect(results.filter(({ isFirst }) => isFirst)).toHaveLength(1);
      expect((await entriesOf(run)).filter(([type]) => type === 'send')).toHaveLength(1);
    });

    it('is held without a known cost once it has its mark', async () => {
      const run = await sent();
      const { booking } = await finishWith(database, run, null, { reported: USED });
      expect(booking).toEqual({ kind: 'held' });
      expect(await status()).toMatchObject({
        offReason: null,
        settledMicroIdr: 0,
        reservedMicroIdr: PER_CALL,
        held: { count: 1, amountMicroIdr: PER_CALL },
      });
      expect((await listRealHeld(database.app, admin.id)).at(-1)).toMatchObject({
        id: run.reservationId,
        amountMicroIdr: PER_CALL,
        reportedMicroIdr: USED,
      });
    });

    it('is given back without its mark, and does not count', async () => {
      const run = await reserve();
      const { booking } = await finishWith(database, run, null);
      expect(booking).toEqual({ kind: 'released' });
      expect(await entriesOf(run)).toEqual([
        ['reserve', PER_CALL],
        ['release', PER_CALL],
      ]);
      expect(await status()).toMatchObject({ offReason: null, calls: 0, reservedMicroIdr: 0 });
    });

    it('gets its mark once', async () => {
      const run = await reserve();
      const marks = await Promise.all(Array.from({ length: 5 }, () => mark(database, run)));
      expect(marks.filter(({ isMarked }) => isMarked)).toHaveLength(1);
      expect((await status()).calls).toBe(1);
    });

    it('cannot be marked after it has ended, nor ended as free after its mark', async () => {
      const first = await reserve();
      await finishWith(database, first, null, { onlyUnstarted: true });
      expect(await mark(database, first)).toEqual({ isMarked: false });

      const second = await sent();
      const late = await finishWith(database, second, null, { onlyUnstarted: true });
      expect(late).toMatchObject({ isFirst: false, booking: undefined });
      expect((await findRun(database.app, person.id, second.id)).finishedAt).toBeNull();
    });

    it('counts and is booked even if somebody billed it without its mark', async () => {
      const run = await reserve();
      await finishWith(database, run, USED);
      expect(await status()).toMatchObject({
        calls: 1,
        settledMicroIdr: USED,
        reservedMicroIdr: 0,
      });
    });

    it('is never started or counted by the code for simulated tasks', async () => {
      const run = await reserve();
      expect(await markDispatched(database.app, person.id, run.id)).toBe(false);
      expect((await status()).calls).toBe(0);
    });

    it('does not begin after the person has stopped it', async () => {
      const run = await reserve();
      expect((await requestCancel(database.app, person.id, run.id)).cancelRequested).toBe(true);
      expect(await mark(database, run)).toEqual({ isMarked: false });
    });
  });

  describe('30 starts at once', () => {
    it('let one call through, and never pass the amount or the number of calls', async () => {
      await approveFor(database, person, { limit: PER_CALL * 3, maxCalls: 3 });
      const runs = await Promise.all(
        Array.from({ length: 30 }, () => prepareRealRun(database, person)),
      );
      let begun = 0;
      for (let round = 0; round < 5; round += 1) {
        const results = await Promise.allSettled(
          runs.map((run) => reserveRealRun(database.app, run, check)),
        );
        const started = runs.filter((_, index) => {
          const result = results[index];
          return result?.status === 'fulfilled' && result.value.isNew;
        });
        expect(started.length).toBeLessThanOrEqual(1);
        for (const run of started) {
          begun += 1;
          expect(await mark(database, run)).toEqual({ isMarked: true });
          await finishWith(database, run, null);
        }
      }
      expect(begun).toBe(3);
      expect(await status()).toMatchObject({
        offReason: 'calls_used',
        calls: 3,
        reservedMicroIdr: PER_CALL * 3,
      });
    });

    it('with the same ID make one run', async () => {
      await approveFor(database, person);
      const run = await prepareRealRun(database, person);
      const results = await Promise.all(
        Array.from({ length: 30 }, () =>
          reserveRealRun(
            database.app,
            { ...run, id: randomUUID(), reservationId: randomUUID() },
            check,
          ),
        ),
      );
      expect(results.filter(({ isNew }) => isNew)).toHaveLength(1);
      expect(new Set(results.map(({ run: { id } }) => id)).size).toBe(1);
      expect((await status()).reservedMicroIdr).toBe(PER_CALL);
    });
  });

  describe('a limit', () => {
    it('takes a call that fits exactly, and not one micro-rupiah less', async () => {
      const billed = microIdr(PER_CALL - 7);
      await approveFor(database, person, { limit: PER_CALL + billed });
      await finishWith(database, await sent(), billed);
      await finishWith(database, await sent(), billed);

      await approveFor(database, person, { limit: PER_CALL + billed - 1 });
      await finishWith(database, await sent(), billed);
      expect((await status()).offReason).toBeNull();
      await expect(prepareRealRun(database, person)).rejects.toEqual(refused('above_remaining'));
    });

    it('takes the last call and not the next one', async () => {
      await approveFor(database, person, { maxCalls: 2 });
      await finishWith(database, await sent(), USED);
      await finishWith(database, await sent(), USED);
      expect((await status()).offReason).toBe('calls_used');
      await expect(prepareRealRun(database, person)).rejects.toEqual(refused('calls_used'));
    });

    it('is not used by a call that was never sent', async () => {
      await approveFor(database, person, { maxCalls: 1 });
      await finishWith(database, await reserve(), null);
      expect((await status()).offReason).toBeNull();
    });
  });

  describe('a call is refused', () => {
    it.each<[LiveOffReason, Partial<RealCheck>]>([
      ['not_configured', { hasUsableKey: () => false }],
      ['price_incomplete', { priceOf: () => ({ price: 'incomplete' }) }],
      ['cost_not_bounded', { priceOf: () => ({ price: 'not_bounded' }) }],
      ['outside_period', { callMs: 3_700_000 }],
      ['outside_period', { callMs: Number.NaN }],
      ['outside_period', { callMs: Infinity }],
    ])('for the reason %s, also after its reservation', async (reason, changes) => {
      await approveFor(database, person);
      const changed = checkWith(changes);
      const run = await prepareRealRun(database, person);
      expect((await status(changed)).offReason).toBe(reason);
      await expect(reserveRealRun(database.app, run, changed)).rejects.toEqual(refused(reason));
      await reserveRealRun(database.app, run, check);
      expect(await mark(database, run, changed)).toEqual({ isMarked: false, reason });
      expect((await finishWith(database, run, null)).booking).toEqual({ kind: 'released' });
    });

    it('if the approval names another provider, model or account', async () => {
      await approveFor(database, person, { provider: 'anthropic' });
      expect((await status()).offReason).toBe('not_configured');
      await approveFor(database, person);
      const run = await prepareRealRun(database, person);
      const { epoch } = other;
      await expect(
        reserveRealRun(database.app, { ...run, modelId: 'another' }, check),
      ).rejects.toEqual(refused('other_model'));
      for (const using of [check, checkWith({ hasUsableKey: () => false })]) {
        await expect(
          reserveRealRun(database.app, { ...run, ownerId: other.id, epoch }, using),
        ).rejects.toEqual(refused('other_account'));
      }
    });

    it('if it costs more than the person accepted, or more than the estimate said', async () => {
      await approveFor(database, person);
      const run = await prepareRealRun(database, person);
      const own = { ...run, id: randomUUID(), lifetimeSeconds: 60 };
      await expect(
        saveRealEstimate(database.app, { ...own, accepted: microIdr(PER_CALL - 1) }, check),
      ).rejects.toEqual(refused('above_accepted'));
      const dearer = checkWith({
        priceOf: () => ({
          price: 'bounded',
          amountMicroIdr: microIdr(PER_CALL + 1),
          priceVersion: 'invented-2',
        }),
      });
      await expect(reserveRealRun(database.app, run, dearer)).rejects.toEqual(
        refused('above_accepted'),
      );
      await reserveRealRun(database.app, run, check);
      expect(await mark(database, run, dearer)).toEqual({
        isMarked: false,
        reason: 'above_accepted',
      });
    });

    it('with an estimate that is expired, unknown, of another question or of another account', async () => {
      await approveFor(database, person);
      const expired = await prepareRealRun(database, person, check, 0);
      await expect(reserveRealRun(database.app, expired, check)).rejects.toEqual(
        refusal('estimate_expired'),
      );
      const run = await prepareRealRun(database, person);
      for (const changes of [{ estimateId: randomUUID() }, { payloadHash: 'a'.repeat(64) }]) {
        await expect(reserveRealRun(database.app, { ...run, ...changes }, check)).rejects.toEqual(
          refusal('estimate_mismatch'),
        );
      }
      await expect(
        reserveRealRun(database.app, { ...run, epoch: randomUUID() }, check),
      ).rejects.toEqual(refusal('epoch_replaced'));
    });

    it('if the prices were entered again between the reservation and the mark', async () => {
      await approveFor(database, person);
      const run = await reserve();
      await writePriceInputs(database.owner, 'openai', { id: randomUUID(), inputs: {} });
      expect(await mark(database, run)).toEqual({ isMarked: false, reason: 'price_incomplete' });
      await database.owner.query('ALTER TABLE real_price_inputs DISABLE TRIGGER USER');
      await database.owner.query('DELETE FROM real_price_inputs');
      await database.owner.query('ALTER TABLE real_price_inputs ENABLE TRIGGER USER');
    });
  });

  describe('the last day', () => {
    it('has to be after the longest duration of the call', async () => {
      await approveFor(database, person, { endsInMs: CALL_MS - 500 });
      expect((await status()).offReason).toBe('outside_period');
      await approveFor(database, person, { startsInMs: 60_000 });
      expect((await status()).offReason).toBe('outside_period');
    });

    it('is checked again at the mark, and does not lose a call that has it', async () => {
      await approveFor(database, person, { endsInMs: CALL_MS + 1_500 });
      const first = await reserve();
      await new Promise((resolve) => setTimeout(resolve, 1_700));
      expect(await mark(database, first)).toEqual({ isMarked: false, reason: 'outside_period' });
      await finishWith(database, first, null);

      const quick = checkWith({ callMs: 100 });
      const second = await reserve(quick);
      expect(await mark(database, second, quick)).toEqual({ isMarked: true });
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      expect((await status(quick)).offReason).toBe('outside_period');
      expect((await finishWith(database, second, USED)).booking).toEqual({
        kind: 'settled',
        isAbove: false,
      });
    });
  });

  describe('a stop', () => {
    const stops: readonly [LiveOffReason, () => Promise<void>, () => Promise<void>][] = [
      ['stopped', () => endRealApproval(database.app, admin.id), async () => undefined],
      ['paused', () => pauseRuns(database.app, admin.id), () => resumeRuns(database.app, admin.id)],
    ];
    it.each(stops)('%s before the mark means that nothing is sent', async (reason, stop, goOn) => {
      await approveFor(database, person);
      const run = await reserve();
      const waiting = await prepareRealRunOrNothing();
      await stop();
      expect(await mark(database, run)).toEqual({ isMarked: false, reason });
      await finishWith(database, run, null);
      expect(await status()).toMatchObject({ offReason: reason, calls: 0, reservedMicroIdr: 0 });
      if (waiting) {
        await expect(reserveRealRun(database.app, waiting, check)).rejects.toEqual(refused(reason));
      }
      await goOn();
    });
    /** An estimate from before the stop. Only possible while no call is going on. */
    const prepareRealRunOrNothing = () => prepareRealRun(database, person).catch(() => undefined);

    it.each(stops)('%s after the mark leaves the money held', async (_reason, stop, goOn) => {
      await approveFor(database, person);
      const run = await sent();
      await stop();
      await finishWith(database, run, null);
      expect((await status()).held).toEqual({ count: 1, amountMicroIdr: PER_CALL });
      await goOn();
    });

    it('and a mark in the same moment have one order', async () => {
      for (let round = 0; round < 10; round += 1) {
        await approveFor(database, person);
        const run = await reserve();
        const [marked] = await Promise.all([
          mark(database, run),
          endRealApproval(database.app, admin.id),
        ]);
        const { booking } = await finishWith(database, run, null);
        expect(booking).toEqual({ kind: marked.isMarked ? 'held' : 'released' });
      }
    });

    it('is final, and only for an administrator', async () => {
      const id = await approveFor(database, person);
      await expect(endRealApproval(database.app, person.id)).rejects.toEqual(
        refusal('not_an_admin'),
      );
      await endRealApproval(database.app, admin.id);
      await endRealApproval(database.app, admin.id);
      expect((await realRows(database)).ends.filter((end) => end.approval_id === id)).toEqual([
        { approval_id: id, reason: 'administrator' },
      ]);
      expect((await status()).offReason).toBe('stopped');
    });
  });

  describe('a new approval', () => {
    it('is refused during a call, also before its mark', async () => {
      await approveFor(database, person);
      const run = await reserve();
      await expect(approveFor(database, person)).rejects.toEqual(refused('busy'));
      await mark(database, run);
      await expect(approveFor(database, person)).rejects.toEqual(refused('busy'));
    });

    it('waits for a step that is not stored yet', async () => {
      await approveFor(database, person);
      const run = await prepareRealRun(database, person);
      const client = await database.owner.connect();
      await client.query('BEGIN');
      await client.query('SELECT FROM real_totals FOR UPDATE');
      const reserving = reserveRealRun(database.app, run, check);
      await expect.poll(() => countWaiting(database)).toBe(1);
      const approving = approveFor(database, person);
      const outcome = expect(approving).rejects.toEqual(refused('busy'));
      await expect.poll(() => countWaiting(database)).toBe(2);
      await client.query('ROLLBACK');
      client.release();
      await reserving;
      await outcome;
    });

    it('ends the one before, and begins with nothing used', async () => {
      const first = await approveFor(database, person);
      await finishWith(database, await sent(), null);
      const second = await approveFor(database, person);
      expect((await realRows(database)).ends).toContainEqual({
        approval_id: first,
        reason: 'replaced',
      });
      expect(await status()).toMatchObject({
        offReason: null,
        approval: { id: second },
        calls: 0,
        reservedMicroIdr: 0,
        held: { count: 0, amountMicroIdr: 0 },
      });
      const { held } = await readRealOverview(database.owner);
      expect(held.find(({ approvalId }) => approvalId === first)).toEqual({
        approvalId: first,
        count: 1,
        amountMicroIdr: PER_CALL,
      });
    });

    it('is refused if it is too small, too late, too long or for nobody', async () => {
      const wrong = [
        [{ limit: PER_CALL - 1 }, 'too_small'],
        [{ startsInMs: -5_000, endsInMs: -1_000 }, 'too_late'],
      ] as const;
      for (const [changes, reason] of wrong) {
        await expect(approveFor(database, person, changes)).rejects.toEqual(refused(reason));
      }
      await expect(approveFor(database, person, { endsInMs: 32 * 86_400_000 })).rejects.toEqual(
        pgError('23514'),
      );
      await expect(approveFor(database, person, { maxCalls: 101 })).rejects.toEqual(
        pgError('23514'),
      );
      await expect(approveFor(database, { id: randomUUID(), epoch: randomUUID() })).rejects.toEqual(
        refused('unknown_account'),
      );
    });
  });

  describe('a bill above the reservation', () => {
    const above = microIdr(PER_CALL + 5);

    it('is booked in full and ends the approval', async () => {
      await approveFor(database, person);
      const run = await sent();
      expect((await finishWith(database, run, above)).booking).toEqual({
        kind: 'settled',
        isAbove: true,
      });
      expect(await entriesOf(run)).toEqual([
        ['reserve', PER_CALL],
        ['send', 0],
        ['excess', 5],
        ['settle', above],
      ]);
      expect(await status()).toMatchObject({
        offReason: 'ledger_mismatch',
        settledMicroIdr: above,
        reservedMicroIdr: 0,
      });
      await expect(prepareRealRun(database, person)).rejects.toEqual(refused('ledger_mismatch'));
      await approveFor(database, person);
      expect((await status()).offReason).toBeNull();
    });

    it('may pass the whole amount of the approval', async () => {
      await approveFor(database, person, { limit: PER_CALL });
      const billed = microIdr(PER_CALL * 3);
      await finishWith(database, await sent(), billed);
      expect((await status()).settledMicroIdr).toBe(billed);
    });

    it('of an earlier approval ends the one that is current, and is booked at its own', async () => {
      const first = await approveFor(database, person);
      const run = await sent();
      await finishWith(database, run, null);
      const second = await approveFor(database, person);
      const { reservationId } = run;
      expect(await settleRealHeld(database.app, admin.id, reservationId, above)).toEqual({
        isAbove: true,
      });
      const { totals, ends } = await realRows(database);
      const of = (id: Uuid) => totals.find(({ approval_id: found }) => found === id);
      expect(of(first)).toMatchObject({ reserved: 0, settled: above });
      expect(of(second)).toMatchObject({ reserved: 0, settled: 0, calls: 0 });
      expect(ends).toContainEqual({ approval_id: second, reason: 'bill_above_reservation' });
      expect((await status()).offReason).toBe('ledger_mismatch');
    });
  });

  describe('a held call', () => {
    const held = async (): Promise<Uuid> => {
      const run = await sent();
      await finishWith(database, run, null);
      return run.reservationId;
    };
    beforeEach(() => approveFor(database, person));

    it('is booked once by two administrators at the same time', async () => {
      const second = await addPersonOutside();
      const id = await held();
      const results = await Promise.allSettled([
        settleRealHeld(database.app, admin.id, id, USED),
        settleRealHeld(database.app, second.id, id, microIdr(9)),
      ]);
      expect(results.filter(({ status: how }) => how === 'fulfilled')).toHaveLength(1);
      const { settledMicroIdr, reservedMicroIdr } = await status();
      expect([USED, 9]).toContain(settledMicroIdr);
      expect(reservedMicroIdr).toBe(0);
      // The same amount again changes nothing.
      const amount = microIdr(settledMicroIdr);
      await settleRealHeld(database.app, admin.id, id, amount);
      expect((await status()).settledMicroIdr).toBe(settledMicroIdr);
    });
    /** A new account changes the simulated ledger, and that is not what the test is about. */
    const addPersonOutside = async (): Promise<TestPerson> => {
      const added = await addPerson(database, 1, 'admin');
      before = await simulatedLedger(database.owner);
      return added;
    };

    it('can turn out to be free', async () => {
      await settleRealHeld(database.app, admin.id, await held(), microIdr(0));
      expect(await status()).toMatchObject({ settledMicroIdr: 0, reservedMicroIdr: 0, calls: 1 });
    });

    it('of an earlier approval never frees or uses money of the newer one', async () => {
      const id = await held();
      await approveFor(database, person, { limit: PER_CALL + 1 });
      const running = await sent();
      await settleRealHeld(database.app, admin.id, id, USED);
      expect(await status()).toMatchObject({
        calls: 1,
        settledMicroIdr: 0,
        reservedMicroIdr: PER_CALL,
        held: { count: 0, amountMicroIdr: 0 },
      });
      await finishWith(database, running, USED);
    });

    it('is not listed or booked for anybody else, and a call that goes on cannot be booked', async () => {
      const id = await held();
      const running = await sent();
      for (const { id: accountId } of [person, other]) {
        await expect(listRealHeld(database.app, accountId)).rejects.toEqual(
          refusal('not_an_admin'),
        );
        await expect(settleRealHeld(database.app, accountId, id, USED)).rejects.toEqual(
          refusal('not_an_admin'),
        );
      }
      for (const wrong of [running.reservationId, randomUUID()]) {
        await expect(settleRealHeld(database.app, admin.id, wrong, USED)).rejects.toEqual(
          refusal('not_found'),
        );
      }
    });

    it('stays held after the content of the person is deleted, and can still be booked', async () => {
      const leaving = await addPersonOutside();
      await approveFor(database, leaving);
      const run = await prepareRealRun(database, leaving);
      await reserveRealRun(database.app, run, check);
      await expect(deleteAccountData(database.app, leaving.id)).rejects.toEqual(
        refusal('unfinished_runs'),
      );
      await mark(database, run);
      await finishWith(database, run, null);
      await prepareRealRun(database, leaving);
      await deleteAccountData(database.app, leaving.id);
      const count = async (table: string) =>
        (await database.owner.query(`SELECT FROM ${table} WHERE owner_id = $1`, [leaving.id]))
          .rowCount;
      expect(await count('runs')).toBe(0);
      expect(await count('run_events')).toBe(0);
      expect(await count('real_estimates')).toBe(0);
      expect(await count('real_entries')).toBe(2);
      await settleRealHeld(database.app, admin.id, run.reservationId, USED);
      expect(await count('real_entries')).toBe(4);
    });
  });

  describe('what others see', () => {
    it('is nothing for an account that is not named, and the numbers for an administrator', async () => {
      const id = await approveFor(database, person);
      await expect(readRealStatus(database.app, other.id, check)).rejects.toEqual(
        refused('other_account'),
      );
      expect(await readRealStatus(database.app, admin.id, check)).toEqual(await status());
      const client = await database.app.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.account_id', $1, true)", [other.id]);
        const { rows } = await client.query<Record<string, unknown>>('SELECT * FROM real_facts()');
        expect(Object.entries(rows[0] ?? {}).filter(([, value]) => value !== null)).toEqual([
          ['is_named', false],
        ]);
        expect((await client.query('SELECT FROM real_held()')).rowCount).toBe(0);
        expect((await client.query('SELECT FROM real_approvals')).rowCount).toBe(0);
        await expect(client.query('SELECT * FROM real_state()')).rejects.toEqual(pgError('42501'));
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
      expect((await status()).approval?.id).toBe(id);
    });

    it('is not a run of a real model, unless it is asked for', async () => {
      await approveFor(database, person);
      const run = await sent();
      await finishWith(database, run, USED);
      const ids = async (withReal?: boolean) =>
        (await listRuns(database.app, person.id, withReal ? { withReal } : {})).map(
          ({ run: { id } }) => id,
        );
      expect(await ids()).not.toContain(run.id);
      expect(await ids(true)).toContain(run.id);
    });
  });

  describe('the database', () => {
    it('lets the server write no approval or price, and change no entry or mode', async () => {
      await approveFor(database, person);
      await finishWith(database, await sent(), USED);
      const client = await database.app.connect();
      try {
        for (const sql of [
          `INSERT INTO real_approvals (id, owner_id, provider, model_id, limit_micro_idr, max_calls,
             starts_at, ends_at)
           VALUES (gen_random_uuid(), current_account(), 'openai', 'x', 1, 1, now(), now() + '1 day')`,
          'UPDATE real_approvals SET limit_micro_idr = 9000000000000000',
          "UPDATE real_approvals SET ends_at = ends_at + interval '1 day'",
          'DELETE FROM real_approvals',
          'DELETE FROM real_approval_ends',
          "UPDATE real_approval_ends SET reason = 'replaced'",
          "INSERT INTO real_price_inputs (id, provider, inputs) VALUES (gen_random_uuid(), 'openai', '{}')",
          'UPDATE real_entries SET amount = 0',
          'DELETE FROM real_entries',
          'DELETE FROM real_reservations',
          'UPDATE real_reservations SET amount = 1',
          'UPDATE real_totals SET position = 1',
          "UPDATE runs SET mode = 'mock'",
        ]) {
          await client.query('BEGIN');
          await client.query("SELECT set_config('app.account_id', $1, true)", [person.id]);
          await expect(client.query(sql), sql).rejects.toEqual(pgError('42501'));
          await client.query('ROLLBACK');
        }
      } finally {
        client.release();
      }
      for (const table of [
        'real_approvals',
        'real_approval_ends',
        'real_price_inputs',
        'real_entries',
      ]) {
        await expect(database.owner.query(`DELETE FROM ${table}`), table).rejects.toEqual(
          pgError('23001'),
        );
      }
    });

    it('lets nobody but an administrator end an approval, or release a call with its mark', async () => {
      const approvalId = await approveFor(database, person);
      const run = await sent();
      const client = await database.app.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.account_id', $1, true)", [person.id]);
        await client.query('SAVEPOINT try');
        await expect(
          client.query("INSERT INTO real_approval_ends VALUES ($1, 'administrator')", [approvalId]),
        ).rejects.toEqual(pgError('42501'));
        await client.query('ROLLBACK TO try');
        await expect(
          client.query("UPDATE real_reservations SET status = 'released' WHERE id = $1", [
            run.reservationId,
          ]),
        ).rejects.toEqual(pgError('23514'));
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });

    it('finds every counter and call that does not fit, and then no call starts', async () => {
      await approveFor(database, person);
      const run = await prepareRealRun(database, person);
      const { owner, app } = database;
      for (const change of [
        'calls = calls + 1',
        'reserved = reserved + 1',
        'settled = settled + 1',
      ]) {
        const back = change.replace('+', '-');
        await owner.query(`UPDATE real_totals SET ${change}`);
        expect(await countRealDifferences(app)).toBeGreaterThan(0);
        expect((await status()).offReason).toBe('ledger_mismatch');
        await expect(reserveRealRun(app, run, check)).rejects.toEqual(refused('ledger_mismatch'));
        await expect(approveFor(database, person)).rejects.toEqual(refused('ledger_mismatch'));
        await owner.query(`UPDATE real_totals SET ${back}`);
      }
      await reserveRealRun(app, run, check);
      await owner.query('UPDATE real_reservations SET sent_at = now() WHERE id = $1', [
        run.reservationId,
      ]);
      expect(await countRealDifferences(app)).toBe(1);
      await owner.query('UPDATE real_reservations SET sent_at = NULL WHERE id = $1', [
        run.reservationId,
      ]);
    });

    it('forgets what an expired estimate was for', async () => {
      await approveFor(database, person);
      const { estimateId, payloadHash } = await prepareRealRun(database, person, check, 0);
      await forgetExpiredEstimates(database.app);
      const { rows } = await database.owner.query<{ payload_hash: string }>(
        'SELECT payload_hash FROM real_estimates WHERE id = $1',
        [estimateId],
      );
      expect(rows[0]?.payload_hash).not.toBe(payloadHash);
    });
  });

  it('is off for the same reason that the contract gives', async () => {
    await approveFor(database, person);
    const { approval, ...rest } = await status();
    expect(approval).toMatchObject({ provider: 'openai', modelId: MODEL, maxCalls: 100 });
    expect(
      liveOffReasonOf({
        ...rest,
        approval,
        isConfigured: true,
        isStopped: false,
        isLedgerSound: true,
        isPaused: false,
        now: new Date(),
        callMs: CALL_MS,
        price: 'bounded',
      }),
    ).toBe(rest.offReason);
  });
});

describe.skipIf(!canRunPostgres)('real money without any approval', () => {
  it('is off for everybody, and the reason says so', async () => {
    const database = await createTestDatabase();
    try {
      const person = await addPerson(database, 1);
      expect(await readRealStatus(database.app, person.id, check)).toEqual({
        offReason: 'not_approved',
        approval: null,
        calls: 0,
        settledMicroIdr: 0,
        reservedMicroIdr: 0,
        held: { count: 0, amountMicroIdr: 0 },
      });
      await expect(prepareRealRun(database, person)).rejects.toEqual(refused('not_approved'));
      expect((await readRealOverview(database.owner)).approval).toBeUndefined();
    } finally {
      await database.stop();
    }
  }, 60_000);
});
