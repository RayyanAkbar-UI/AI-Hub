import {
  AiHubError,
  microIdr,
  type Account,
  type ErrorCode,
  type LiveStatus,
} from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import { createRealAnswers, isRealRefusal } from '../src/real.ts';

/* What the page learns about real calls, from a service that only answers as it is told. */

const uuid = (n: number): string => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOTHING: LiveStatus = {
  offReason: 'not_approved',
  approval: null,
  calls: 0,
  settledMicroIdr: microIdr(0),
  reservedMicroIdr: microIdr(0),
  held: { count: 0, amountMicroIdr: microIdr(0) },
};
const ON: LiveStatus = {
  ...NOTHING,
  offReason: null,
  approval: {
    id: uuid(9),
    provider: 'openai',
    modelId: 'invented-model',
    limitMicroIdr: microIdr(50_000_000_000),
    maxCalls: 20,
    startsAt: '2026-12-30T04:00:00.000Z',
    endsAt: '2027-01-06T17:00:00.000Z',
  },
};
const refusal = (code: ErrorCode, reason?: string): AiHubError =>
  new AiHubError({
    code,
    humanMessage: 'Refused by the test',
    requestId: uuid(3),
    retryable: false,
    details: reason ? { reason } : {},
  });

const open = (answer: () => unknown, role: Account['role'] = 'tester') => {
  const requests: string[] = [];
  const real = createRealAnswers({
    http: {
      send: (async (method: string, path: string, { body }: { body?: unknown } = {}) => {
        requests.push(`${method} ${path}${body === undefined ? '' : ` ${JSON.stringify(body)}`}`);
        return answer();
      }) as never,
    },
    account: { role, epoch: uuid(4) } as Account,
    once: (work) => work(),
    repeat: (work) => work(),
    prepare: async ({ request }) => request,
    start: () => Promise.reject(new Error('unused')),
  });
  return { real, requests };
};
const fails = (error: Error) => (): never => {
  throw error;
};

describe('the state of real calls', () => {
  it.each([
    ['without real calls', refusal('INVALID_INPUT')],
    ['for another account', refusal('FORBIDDEN', 'other_account')],
  ])('is nothing %s, and is not asked for again', async (_name, error) => {
    const { real, requests } = open(fails(error));
    await real.refresh();
    await real.refresh();
    expect(real.status.get()).toBeNull();
    expect(requests).toEqual(['GET /real']);
  });

  it('shows a missing approval only to an administrator', async () => {
    const tester = open(() => NOTHING);
    await tester.real.refresh();
    expect(tester.real.status.get()).toBeNull();
    const admin = open(() => NOTHING, 'admin');
    await admin.real.refresh();
    expect(admin.real.status.get()).toEqual(NOTHING);
  });

  it('stays after a fault, and is asked for again', async () => {
    let answer: () => unknown = () => ON;
    const { real, requests } = open(() => answer());
    await real.refresh();
    answer = fails(new TypeError('Failed to fetch'));
    await real.refresh();
    expect(real.status.get()).toEqual(ON);
    await expect(real.read()).rejects.toThrow('Failed to fetch');
    answer = () => ({ ...ON, offReason: 'paused' });
    await real.refresh();
    expect(real.status.get()?.offReason).toBe('paused');
    expect(requests).toHaveLength(4);
  });

  it('takes the newest answer, also if an older one is late', async () => {
    const late = Promise.withResolvers<LiveStatus>();
    const answers: unknown[] = [late.promise, { ...ON, offReason: 'stopped' }];
    const { real } = open(() => answers.shift());
    const first = real.refresh();
    await real.refresh();
    late.resolve(ON);
    await first;
    expect(real.status.get()?.offReason).toBe('stopped');
  });
});

describe('the administration of real calls', () => {
  it('exists only for an administrator, and has nothing that starts or raises an approval', () => {
    expect(open(() => ON).real.administration).toBeUndefined();
    const { administration } = open(() => ON, 'admin').real;
    expect(Object.keys(administration ?? {}).toSorted()).toEqual(['end', 'readHeld', 'settle']);
  });

  it('ends the approval and shows it at once', async () => {
    const { real, requests } = open(() => ({ ...ON, offReason: 'stopped' }), 'admin');
    await real.administration?.end();
    expect(real.status.get()?.offReason).toBe('stopped');
    expect(requests).toEqual(['POST /real/stop']);
  });

  it('books the exact amount', async () => {
    const { real, requests } = open(() => ({ ...ON, reservations: [] }), 'admin');
    await expect(real.administration?.settle(uuid(7), microIdr(18_250_001))).resolves.toEqual([]);
    expect(requests[0]).toBe(`POST /real/held/${uuid(7)}/settle {"billedMicroIdr":18250001}`);
  });
});

it('knows the refusals that prove that a question was not sent', () => {
  expect(isRealRefusal(refusal('RATE_LIMITED', 'busy'))).toBe(true);
  expect(isRealRefusal(refusal('RATE_LIMITED'))).toBe(false);
  expect(isRealRefusal(refusal('FORBIDDEN', 'access_ended'))).toBe(false);
  expect(isRealRefusal(new Error('busy'))).toBe(false);
});
