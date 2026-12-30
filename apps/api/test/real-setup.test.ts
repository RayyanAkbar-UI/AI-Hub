import { microIdr } from '@ai-hub/contracts';
import { readPriceInputs, readRealOverview, reserveRealRun } from '@ai-hub/storage';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  checkWith,
  finishWith,
  mark,
  MODEL,
  PER_CALL,
  prepareRealRun,
} from '../../../packages/storage/test/real-support.ts';
import {
  addPerson,
  createTestDatabase,
  simulatedLedger,
  type TestDatabase,
  type TestPerson,
} from '../../../packages/storage/test/support.ts';
import { convertBill } from '@ai-hub/providers/live';
import {
  approve,
  enterPrices,
  formatIdr,
  showBill,
  showState,
  type ApprovalInput,
  type RealSetup,
} from '../src/real-setup.ts';

/** A day in Jakarta, counted from today. */
const day = (offset: number): string =>
  new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const source = { url: 'https://example.com/tax', readOn: '2026-12-30', wording: 'Invented' };
const PRICES = {
  tax: { percent: '11', source },
  purchaseFee: { percent: '0', minimumUsd: '0', source },
  exchangeRate: { idrPerUsd: '16500.5', bufferPercent: '5', source },
  purchaseUsd: '5',
};

it('shows an amount exactly', () => {
  expect(formatIdr(microIdr(0))).toBe('Rp0');
  expect(formatIdr(microIdr(12_000_000_001))).toBe('Rp12,000.000001');
  expect(formatIdr(microIdr(1_234_567_000_000))).toBe('Rp1,234,567');
});

describe.skipIf(!canRunPostgres)('the commands for real money', { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let person: TestPerson;
  const lines: string[] = [];
  const questions: string[] = [];
  let answer = 'APPROVE';
  let setup: RealSetup;

  beforeAll(async () => {
    database = await createTestDatabase();
    person = await addPerson(database, 10);
    setup = {
      owner: database.owner,
      print: (line) => lines.push(line),
      ask: async (question) => {
        questions.push(question);
        return answer;
      },
      highestCostOf: (_provider, inputs) =>
        inputs
          ? { price: 'bounded', amountMicroIdr: PER_CALL, priceVersion: 'invented-1' }
          : { price: 'incomplete' },
      convertBill,
    };
  }, 60_000);
  afterAll(() => database.stop());
  beforeEach(() => {
    lines.length = 0;
    questions.length = 0;
    answer = 'APPROVE';
  });

  const input = (changes: Partial<ApprovalInput> = {}): ApprovalInput => ({
    provider: 'openai',
    model: MODEL,
    account: person.id,
    amount: '50000',
    calls: '20',
    firstDay: day(0),
    lastDay: day(6),
    ...changes,
  });
  const simulatedAndReal = async () =>
    (await simulatedLedger(database.owner)) +
    JSON.stringify(await readRealOverview(database.owner));
  const newest = async () => (await readRealOverview(database.owner)).approval;

  it('store nothing while the price is not complete', async () => {
    await expect(approve(setup, input())).rejects.toThrow('missing or too old');
    expect(await newest()).toBeUndefined();
    expect(questions).toEqual([]);
    await showState(setup);
    expect(lines.join('\n')).toContain('There never was an approval');
    expect(lines).toContain('Tax, fee and exchange rate for openai: never entered');
    await expect(showBill(setup, 'openai', '1')).rejects.toThrow('never entered');
  });

  it('store tax, fee and exchange rate only as a whole, and after one question', async () => {
    answer = 'SAVE';
    for (const wrong of [
      { ...PRICES, tax: { percent: '11' } },
      { ...PRICES, purchaseUsd: 5 },
      { ...PRICES, tax: { percent: '11%', source } },
      { ...PRICES, tax: { percent: '11', source: { ...source, url: 'http://example.com' } } },
      { ...PRICES, extra: 1 },
      null,
    ]) {
      await expect(enterPrices(setup, 'openai', wrong)).rejects.toThrow('not complete');
    }
    expect(questions).toEqual([]);
    answer = 'no';
    expect(await enterPrices(setup, 'openai', PRICES)).toBe(false);
    expect(await readPriceInputs(database.owner, 'openai')).toBeUndefined();
    answer = 'SAVE';
    expect(await enterPrices(setup, 'openai', PRICES)).toBe(true);
    expect((await readPriceInputs(database.owner, 'openai'))?.inputs).toEqual(PRICES);
    expect(lines.join('\n')).toContain('Tax: 11%, read on 2026-12-30 at https://example.com/tax');
  });

  it('show a dollar bill in rupiah, and store nothing', async () => {
    const before = await simulatedAndReal();
    // 1 × 1.11 × 16,500.5 × 1.05
    await showBill(setup, 'openai', '1');
    expect(lines).toContain('1 US dollars are Rp19,231.332750');
    expect(lines).toContain('To book it: { "billedMicroIdr": 19231332750 }');
    expect(lines.join('\n')).toContain('Exchange rate: 16500.5 rupiah');
    await showBill(setup, 'openai', '0.000000000001');
    expect(lines).toContain('To book it: { "billedMicroIdr": 1 }');
    for (const wrong of ['', '-1', '1e3', '1,5', '$1', '999999999999']) {
      await expect(showBill(setup, 'openai', wrong)).rejects.toThrow('not a plain number');
    }
    expect(questions).toEqual([]);
    expect(await simulatedAndReal()).toBe(before);
  });

  it('show everything, ask once and store what was shown', async () => {
    expect(await approve(setup, input())).toBe(true);
    const shown = lines.join('\n');
    for (const text of [
      'openai',
      MODEL,
      person.id,
      'Rp50,000',
      'at most 20',
      'One call reserves Rp12,000.000001',
      'Held from calls with an unknown cost: nothing',
    ]) {
      expect(shown).toContain(text);
    }
    expect(questions).toHaveLength(1);
    const stored = await newest();
    expect(stored).toMatchObject({ limitMicroIdr: 50_000_000_000, maxCalls: 20, endReason: null });
    // From the start of the first day to the end of the last one, in Jakarta.
    expect(stored?.startsAt).toBe(`${day(-1)}T17:00:00.000Z`);
    expect(stored?.endsAt).toBe(`${day(6)}T17:00:00.000Z`);
  });

  it('store nothing without the exact word', async () => {
    const before = await newest();
    for (const typed of ['', 'yes', 'approve', 'APPROVED']) {
      answer = typed;
      expect(await approve(setup, input())).toBe(false);
    }
    expect(await newest()).toEqual(before);
  });

  it('show what earlier approvals still hold', async () => {
    const run = await prepareRealRun(database, person);
    const inputs = await readPriceInputs(database.owner, 'openai');
    await reserveRealRun(database.app, run, checkWith());
    // Refused under the lock, although nothing was wrong when it was shown.
    await expect(approve(setup, input())).rejects.toThrow('A real call is going on');
    expect(await mark(database, run, checkWith(), inputs?.id)).toEqual({ isMarked: true });
    await finishWith(database, run, null);
    const earlier = await newest();
    lines.length = 0;
    expect(await approve(setup, input({ amount: '20000' }))).toBe(true);
    const held = `Held under approval ${earlier?.id}: Rp12,000.000001 for 1 call(s)`;
    expect(lines).toContain(held);
    expect(lines.join('\n')).toContain('ends the current approval');
    lines.length = 0;
    await showState(setup);
    expect(lines).toContain(held);
    expect(lines).toContain('Calls: 0 of 20');
    expect(lines).toContain('All amounts fit their entries');
  });

  it.each([
    [{ amount: '12000' }, 'too small'],
    [{ amount: '0' }, 'whole number'],
    [{ amount: '1.5' }, 'whole number'],
    [{ amount: '-5' }, 'whole number'],
    [{ calls: '101' }, 'at most 100 calls'],
    [{ lastDay: day(31) }, '31 days'],
    [{ lastDay: day(-1) }, 'Not possible'],
    [{ firstDay: day(-3), lastDay: day(-1) }, 'last day is over'],
    [{ lastDay: '2027-02-30' }, 'not a day'],
    [{ firstDay: 'tomorrow' }, 'not a day'],
    [{ provider: 'other' }, 'provider'],
    [{ account: 'x' }, 'no active account'],
    [{ account: randomUUID() }, 'no active account'],
  ])('refuse %o', async (changes, message) => {
    const before = await newest();
    await expect(approve(setup, input(changes))).rejects.toThrow(message);
    expect(await newest()).toEqual(before);
  });

  it('take exactly the amount of one call', async () => {
    const whole = {
      ...setup,
      highestCostOf: () =>
        ({
          price: 'bounded',
          amountMicroIdr: microIdr(12_000_000_000),
          priceVersion: 'x',
        }) as const,
    };
    expect(
      await approve(whole, input({ amount: '12000', firstDay: day(0), lastDay: day(30) })),
    ).toBe(true);
  });

  describe('as a program', () => {
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [join(import.meta.dirname, '../src/commands/real.ts'), ...args], {
        env: { PATH: process.env['PATH'], AI_HUB_OWNER_DATABASE_URL: database.cluster.ownerUrl },
        encoding: 'utf8',
        input: 'APPROVE\n',
      });

    it('show the state', () => {
      const { status, stdout, stderr } = run('status');
      expect([status, stderr]).toEqual([0, '']);
      expect(stdout).toContain('Newest approval');
    });

    it('approve nothing for a model without a price record', async () => {
      const before = await newest();
      const { status, stderr } = run(
        ...['approve', '--provider', 'openai', '--model', MODEL, '--account', person.id],
        ...['--amount', '50000', '--calls', '1', '--first-day', day(0), '--last-day', day(1)],
      );
      expect(status).toBe(1);
      expect(stderr).toContain('missing or too old');
      expect(await newest()).toEqual(before);
    });

    it('calculate a bill', () => {
      const { status, stdout } = run('bill', '--provider', 'openai', '--usd', '1');
      expect(status).toBe(0);
      expect(stdout).toContain('19231332750');
    });

    it('say what is missing', () => {
      expect(run('approve').stderr).toContain('--provider is missing');
      expect(run().stderr).toContain('real status');
    });
  });
});
