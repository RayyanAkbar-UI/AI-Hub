import { microIdr, type MicroIdr, type RunEvent, type Uuid } from '@ai-hub/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  finishRealRun,
  markRealRun,
  saveRealEstimate,
  writeRealApproval,
  type NewRealRun,
  type RealCheck,
  type RealMark,
  type RealResult,
} from '../src/index.ts';
import type { TestDatabase, TestPerson } from './support.ts';

export const MODEL = 'invented-model';
/** What one call reserves in these tests. */
export const PER_CALL = microIdr(12_000_000_001);
export const CALL_MS = 2_000;

/** A provider that nobody asks for anything but the price and the key. */
export const checkWith = (changes: Partial<RealCheck> = {}): RealCheck => ({
  provider: 'openai',
  callMs: CALL_MS,
  hasUsableKey: () => true,
  priceOf: () => ({ price: 'bounded', amountMicroIdr: PER_CALL, priceVersion: 'invented-1' }),
  ...changes,
});

export const approveFor = async (
  { owner }: TestDatabase,
  person: TestPerson,
  {
    limit = 1_000_000_000_000,
    maxCalls = 100,
    startsInMs = -1_000,
    endsInMs = 3_600_000,
    provider = 'openai',
  }: {
    readonly limit?: number;
    readonly maxCalls?: number;
    readonly startsInMs?: number;
    readonly endsInMs?: number;
    readonly provider?: 'openai' | 'anthropic';
  } = {},
): Promise<Uuid> => {
  const id: Uuid = randomUUID();
  await writeRealApproval(
    owner,
    {
      id,
      ownerId: person.id,
      provider,
      modelId: MODEL,
      limitMicroIdr: microIdr(limit),
      maxCalls,
      startsAt: new Date(Date.now() + startsInMs).toISOString(),
      endsAt: new Date(Date.now() + endsInMs).toISOString(),
    },
    PER_CALL,
  );
  return id;
};

export const prepareRealRun = async (
  { app }: TestDatabase,
  person: TestPerson,
  check = checkWith(),
  lifetimeSeconds = 300,
): Promise<NewRealRun> => {
  const estimateId: Uuid = randomUUID();
  const own = {
    ownerId: person.id,
    epoch: person.epoch,
    payloadHash: randomBytes(32).toString('hex'),
    modelId: MODEL,
    maxOutputTokens: 100,
    accepted: microIdr(PER_CALL * 2),
  };
  await saveRealEstimate(app, { ...own, id: estimateId, lifetimeSeconds }, check);
  return {
    ...own,
    id: randomUUID(),
    reservationId: randomUUID(),
    clientRequestId: randomUUID(),
    estimateId,
  };
};

export const mark = (
  { app }: TestDatabase,
  { ownerId, id }: NewRealRun,
  check = checkWith(),
  inputsId?: Uuid,
): Promise<RealMark> => markRealRun(app, ownerId, id, { maxOutputTokens: 100, inputsId }, check);

const failedWith = (runId: Uuid): readonly RunEvent[] => [
  {
    runId,
    seq: 1,
    timestamp: new Date().toISOString(),
    kind: 'run.failed',
    payload: {
      error: {
        code: 'UNKNOWN_USAGE',
        humanMessage: 'Test',
        requestId: runId,
        retryable: false,
        details: {},
      },
    },
  },
];

/** `null` for a cost that nobody knows. The run ends as failed, whatever happened. */
export const finishWith = (
  { app }: TestDatabase,
  { ownerId, id }: NewRealRun,
  billed: MicroIdr | null,
  options: { readonly onlyUnstarted?: boolean; readonly reported?: MicroIdr } = {},
) => {
  const { reported, ...rest } = options;
  const result: RealResult = {
    usage: billed === null ? { kind: 'unknown' } : { kind: 'known', amount: billed },
    ...(reported !== undefined && { reported }),
    endingFor: () => ({ status: 'failed', errorCode: 'UNKNOWN_USAGE', events: failedWith(id) }),
  };
  return finishRealRun(app, ownerId, id, result, rest);
};

/** All real rows as they are stored. */
export const realRows = async ({ owner }: TestDatabase) => {
  const { rows: totals } = await owner.query<{
    approval_id: Uuid;
    calls: number;
    reserved: number;
    settled: number;
  }>('SELECT approval_id, calls, reserved, settled FROM real_totals ORDER BY position');
  const { rows: entries } = await owner.query<{
    reservation_id: Uuid;
    type: string;
    amount: number;
  }>('SELECT reservation_id, type, amount FROM real_entries ORDER BY position');
  const { rows: reservations } = await owner.query<{ id: Uuid; status: string }>(
    'SELECT id, status FROM real_reservations ORDER BY created_at',
  );
  const { rows: ends } = await owner.query<{ approval_id: Uuid; reason: string }>(
    'SELECT approval_id, reason FROM real_approval_ends ORDER BY ended_at',
  );
  return { totals, entries, reservations, ends };
};
