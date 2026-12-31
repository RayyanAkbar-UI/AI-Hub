import { microIdr } from '@ai-hub/contracts';
import { convertBill } from '@ai-hub/providers/live';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approve, showAccounts, showBill, showState } from '../../apps/api/src/real-setup.ts';
import { parseRupiah } from '../../apps/web-demo/src/real-money.ts';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import {
  answers,
  auditReal,
  costOf,
  createStage,
  EXTRA,
  highestOf,
  inputsOf,
  MODEL,
  QUESTION,
  rupiahOf,
  stopsHalfway,
  TOKENS,
  type Behaviour,
  type Stage,
} from './phase7-support.ts';

/*
 * P7-08: a small approval as an example, on a bad day, and what the commands and the log say about it.
 * The amount approves and proposes nothing. The provider is pretended, and the prices are invented.
 */

const LIMIT = 40_000_000_000;
/** Another invented rate. The other parts are those of the tests. */
const PRICE = { ...EXTRA, rate: '21500' };

const refuses =
  (status: number): Behaviour =>
  (response) => {
    response
      .writeHead(status, { 'content-type': 'application/json', 'x-request-id': 'foreign-words' })
      .end(JSON.stringify({ error: { message: `foreign-words ${QUESTION}` } }));
  };

describe('the amount of a small approval', () => {
  it('has room for a question after two of unknown cost, also if the dollar rises', () => {
    expect(Number(highestOf(PRICE)) * 3).toBeLessThan(LIMIT);
    // Up to this rate three reservations fit. One rupiah more, and they do not.
    const extra = (rate: number) => ({ ...PRICE, rate: String(rate) });
    expect(Number(highestOf(extra(24_755))) * 3).toBeLessThanOrEqual(LIMIT);
    expect(Number(highestOf(extra(24_756))) * 3).toBeGreaterThan(LIMIT);
  });
});

describe.skipIf(!canRunPostgres)('a small approval on a bad day', { timeout: 60_000 }, () => {
  let stage: Stage;
  const highest = microIdr(Number(highestOf(PRICE)));
  beforeAll(async () => {
    stage = await createStage();
    await stage.enter(inputsOf(PRICE));
  }, 60_000);
  afterAll(() => stage.stop());

  const ask = async (behaviour: Behaviour) => {
    stage.provider.behaviour = behaviour;
    const maxCharge = { kind: 'real', currency: 'IDR', amountMicroIdr: highest } as const;
    const body = await stage.prepare(stage.question({ maxCharge }));
    return stage.person.json<Awaited<ReturnType<Stage['ask']>>>('POST', '/real/runs', body);
  };
  const setup = () => {
    const printed: string[] = [];
    return {
      printed,
      commands: {
        owner: stage.owner,
        print: (line: string) => void printed.push(line),
        ask: async () => 'APPROVE',
        highestCostOf: () =>
          ({ price: 'bounded', amountMicroIdr: highest, priceVersion: 'invented' }) as const,
        convertBill,
      },
    };
  };

  it('goes on after one fault and one stop, and ends before the limit is passed', async () => {
    const day = (offset: number) =>
      new Date(Date.now() + (7 + offset * 24) * 3_600_000).toISOString().slice(0, 10);
    const { commands, printed } = setup();
    await approve(commands, {
      provider: 'openai',
      model: MODEL,
      account: stage.person.account.id,
      amount: '40000',
      calls: '20',
      firstDay: day(0),
      lastDay: day(6),
    });
    expect(printed.join('\n')).toContain('Amount: Rp40,000');
    const cost = costOf(TOKENS, PRICE);

    await stage.ended(await ask(answers()));
    await stage.ended(await ask(refuses(401)));
    const stopped = await ask(stopsHalfway);
    await expect.poll(() => stage.provider.questions.length).toBe(3);
    await stage.person.send('POST', `/runs/${stopped.id}/cancel`);
    await stage.ended(stopped);
    expect(await stage.status()).toMatchObject({
      offReason: null,
      calls: 3,
      settledMicroIdr: cost,
      reservedMicroIdr: highest * 2,
      held: { count: 2, amountMicroIdr: highest * 2 },
    });

    // Room for the next one. With a third unknown cost, nothing more may start.
    await stage.ended(await ask(answers()));
    await stage.ended(await ask(refuses(500)));
    const before = stage.provider.questions.length;
    const maxCharge = { kind: 'real', currency: 'IDR', amountMicroIdr: highest } as const;
    await expect(stage.prepare(stage.question({ maxCharge }))).rejects.toThrow('above_remaining');
    expect(stage.provider.questions).toHaveLength(before);
    const { settledMicroIdr, reservedMicroIdr } = await stage.status();
    expect(settledMicroIdr + reservedMicroIdr).toBe(cost * 2 + highest * 3);
    expect(settledMicroIdr + reservedMicroIdr).toBeLessThanOrEqual(LIMIT);
    expect(await auditReal(stage.owner)).toEqual([]);
  });

  it('has only the number of an answer in its log', () => {
    const ends = stage.server.log
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter(({ event }) => event === 'real.call_ended');
    expect(ends.map(({ providerStatus }) => providerStatus)).toEqual([200, 401, 200, 200, 500]);
    for (const end of ends) {
      expect(Object.keys(end).toSorted()).toEqual(
        ['code', 'event', 'milliseconds', 'providerStatus', 'runId', 'time'].toSorted(),
      );
    }
    const log = stage.server.log.join('\n');
    for (const secret of [stage.key, QUESTION, 'foreign-words']) expect(log).not.toContain(secret);
  });

  it('says in the commands what to do, and who has an account', async () => {
    const { commands, printed } = setup();
    await showState(commands);
    expect(printed.join('\n')).toContain('Ask nothing more');
    printed.length = 0;
    await showAccounts(commands);
    const { person, server } = stage;
    expect(printed).toContain(`${person.account.id}  ${person.email}  tester`);
    expect(printed).toContain(`${server.admin.account.id}  ${server.admin.email}  admin`);
    expect(printed).toHaveLength(2);
  });

  it('prints a bill as the page reads it, in both languages', async () => {
    for (const usd of ['0', '0.0000001', '0.0012', '0.05', '0.0505', '1', '4.999999']) {
      const { commands, printed } = setup();
      await showBill(commands, 'openai', usd);
      const expected = Number(rupiahOf([[1, usd, 1]], PRICE));
      for (const [locale, name] of [
        ['id', 'Indonesian'],
        ['en', 'English'],
      ] as const) {
        const start = `To type on the page in ${name}: `;
        const typed = printed.find((line) => line.startsWith(start))?.slice(start.length) ?? '';
        expect(parseRupiah(locale, typed), `${usd} ${locale}`).toBe(expected);
      }
    }
  });
});
