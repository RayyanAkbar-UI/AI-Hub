import {
  EstimateSchema,
  JobSchema,
  LiveHeldListSchema,
  LiveStatusSchema,
  microIdr,
  type Job,
  type RunEvent,
  type TaskRequest,
} from '@ai-hub/contracts';
import { convertBill, createPriceCheck } from '@ai-hub/providers/live';
import { createPool, type Pool } from '@ai-hub/storage';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  INVENTED_TEXT,
  openAiAnswer,
  openAiUsage,
  toStream,
  type Invented,
} from '../../../packages/providers/test/invented-answers.ts';
import { simulatedLedger } from '../../../packages/storage/test/support.ts';
import { createLiveConnection } from '../src/live.ts';
import { approve, enterPrices, showBill, showState, type RealSetup } from '../src/real-setup.ts';
import {
  inventKey,
  startPretendedProvider,
  type Answering,
  type RunningProvider,
} from './pretended-provider.ts';
import { createTestServer, start, taskRequest, type Person, type TestServer } from './support.ts';

/*
 * The whole way of a real call: the commands, the approval, the ledger, the engine, the adapter, the
 * transport and the key file of the product. Only the provider is pretended. It runs on this computer,
 * and the key is invented. Nothing here shows that a real provider answers in the same way.
 */

const MODEL = 'gpt-6-luna';
const QUESTION = 'Pertanyaan rahasia 8842: kapan pasar buka?';
/** The records of the prices are old after 30 days, so the prices are checked on this day. */
const TODAY = new Date('2026-12-30T12:00:00.000Z');
const source = { url: 'https://example.com/invented', readOn: '2026-12-30', wording: 'Invented' };
const INPUTS = {
  tax: { percent: '11', source },
  purchaseFee: { percent: '0', minimumUsd: '0', source },
  exchangeRate: { idrPerUsd: '20000', bufferPercent: '5', source },
  purchaseUsd: '5',
};
/**
 * Calculated by hand, in millionths of a dollar: 922,000 tokens at 0.50 and 1,500 at 0.75, times
 * 1.11 for the tax, times 21,000 rupiah.
 */
const PER_CALL = 10_772_133_750;
/** 60 tokens at 0.10, 40 from the cache at 0.01 and 30 at 0.50, in the same way. */
const USED = 498_834;

describe.skipIf(!canRunPostgres)('a rehearsal of real calls', { timeout: 60_000 }, () => {
  const key = inventKey();
  const folder = mkdtempSync(join(tmpdir(), 'ai-hub-rehearsal-'));
  const keyFile = join(folder, 'key');
  const printed: string[] = [];
  let provider: RunningProvider;
  let server: TestServer;
  let owner: Pool;
  let person: Person;
  let setup: RealSetup;
  let before: string;

  const writeKey = () => writeFileSync(keyFile, key, { mode: 0o600 });
  const answerWith =
    (changes: Invented = {}): Answering =>
    (response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end(toStream(openAiAnswer({ model: MODEL, ...changes })));
    };
  /** The first words, and then silence. */
  const answerHalf: Answering = (response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write(toStream(openAiAnswer({ model: MODEL }).slice(0, 5)));
  };

  beforeAll(async () => {
    writeKey();
    provider = await startPretendedProvider(answerWith());
    const connection = createLiveConnection(
      { keyFile },
      { pretended: provider.target, now: () => TODAY },
    );
    if (!connection) throw new Error('There is no connection');
    server = await createTestServer({
      real: connection,
      maintenanceMs: 50,
      separateEnv: {
        AI_HUB_LIVE_ENABLED: 'true',
        AI_HUB_LIVE_KEY_FILE: keyFile,
        TEST_REHEARSAL: JSON.stringify({ target: provider.target, now: TODAY.toISOString() }),
      },
    });
    owner = createPool({ url: server.cluster.ownerUrl, maxConnections: 2 });
    person = await server.addPerson(1_000);
    await person.events((await start(person, taskRequest('answer'))).id);
    setup = {
      owner,
      print: (line) => printed.push(line),
      ask: async (question) => (question.includes('SAVE') ? 'SAVE' : 'APPROVE'),
      highestCostOf: (name, inputs, modelId, maxOutputTokens) =>
        createPriceCheck(name, inputs, () => TODAY).highestCostOf(modelId, maxOutputTokens),
      convertBill,
    };
  }, 60_000);
  afterAll(async () => {
    await owner.end();
    await server.stop();
    await provider.stop();
    rmSync(folder, { recursive: true, force: true });
  });
  beforeEach(async () => {
    writeKey();
    provider.answering = answerWith();
    await owner.query('DELETE FROM auth.rate_limits');
    before = await simulatedLedger(owner);
  });
  afterEach(async () => {
    expect(await simulatedLedger(owner)).toBe(before);
    const { rows } = await owner.query<{ count: number }>('SELECT real_differences() AS count');
    expect(rows).toEqual([{ count: 0 }]);
  });

  const day = (offset: number): string =>
    new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
  const approveCalls = (changes: { amount?: string; calls?: string } = {}) =>
    approve(setup, {
      provider: 'openai',
      model: MODEL,
      account: person.account.id,
      amount: '100000',
      calls: '20',
      firstDay: day(0),
      lastDay: day(1),
      ...changes,
    });
  const question = (): TaskRequest =>
    taskRequest(QUESTION, {
      mode: 'live',
      modelId: MODEL,
      maxOutputTokens: 1_500,
      maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(PER_CALL) },
    });
  const epochOf = () => person.account.epoch;
  const prepare = async () => {
    const request = question();
    const { estimateId } = EstimateSchema.parse(
      await person.json('POST', '/real/estimates', { request, epoch: epochOf() }),
    );
    return { request, estimateId, epoch: epochOf() };
  };
  const ask = async (): Promise<Job> =>
    JobSchema.parse(await person.json('POST', '/real/runs', await prepare()));
  const status = async () => LiveStatusSchema.parse(await person.json('GET', '/real'));
  const finish = async ({ id }: Job) => {
    const events = await person.events(id);
    const job = JobSchema.parse(await person.json('GET', `/runs/${id}`));
    return { events, job, status: await status() };
  };
  const textOf = (events: readonly RunEvent[]) =>
    events.map((event) => (event.kind === 'text.delta' ? event.payload.text : '')).join('');
  /** What arrived at the provider while `work` ran. */
  const arrivedDuring = async (work: () => Promise<unknown>): Promise<number> => {
    const { length } = provider.arrived;
    await work();
    return provider.arrived.length - length;
  };
  const HELD = {
    settledMicroIdr: 0,
    reservedMicroIdr: PER_CALL,
    held: { count: 1, amountMicroIdr: PER_CALL },
  };

  it('needs the entered prices, then an approval, then a question of a person', async () => {
    await expect(approveCalls()).rejects.toThrow('missing or too old');
    expect((await status().catch(() => null))?.approval ?? null).toBeNull();
    expect(await enterPrices(setup, 'openai', INPUTS)).toBe(true);
    await expect(approveCalls({ amount: '10772' })).rejects.toThrow('too small');
    expect(await approveCalls({ amount: '10773' })).toBe(true);
    expect(printed.join('\n')).toContain('One call reserves Rp10,772.13375');
    expect(provider.connections()).toBe(0);

    const arrived = await arrivedDuring(async () => {
      const { events, job, status: after } = await finish(await ask());
      expect(job.status).toBe('completed');
      expect(textOf(events)).toBe(INVENTED_TEXT);
      const report = events.find((event) => event.kind === 'usage.reported');
      expect(report?.payload.usage).toMatchObject({
        inputTokens: 100,
        outputTokens: 30,
        totalCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: USED },
      });
      // What is left is no longer enough for the highest cost of another call.
      expect(after).toMatchObject({
        calls: 1,
        settledMicroIdr: USED,
        reservedMicroIdr: 0,
      });
      // Rp0.87 more than one call was approved, so the third one no longer fits.
      await finish(await ask());
      await expect(prepare()).rejects.toThrow('above_remaining');
    });
    expect(arrived).toBe(2);
    const request = provider.arrived.at(-1);
    expect(request?.headers.authorization).toBe(`Bearer ${key}`);
    expect(request?.body).toContain(QUESTION);
    expect(request?.body).not.toContain(person.account.id);
    expect(request?.body).not.toContain(person.email);
  });

  describe('with an approval', () => {
    beforeEach(async () => {
      await approveCalls();
    });

    it('shows an answer that was cut off, with its cost', async () => {
      provider.answering = answerWith({
        status: 'incomplete',
        incomplete_details: { reason: 'max_output_tokens' },
      });
      const { events, status: after } = await finish(await ask());
      expect(events.at(-1)).toMatchObject({
        kind: 'run.completed',
        payload: { cutOff: 'output_limit' },
      });
      expect(after).toMatchObject({ settledMicroIdr: USED, reservedMicroIdr: 0 });
    });

    it.each<[string, Answering]>([
      ['refuses the key', (response) => void response.writeHead(401).end(QUESTION)],
      ['has too much to do', (response) => void response.writeHead(429).end(QUESTION)],
      ['breaks the connection', () => provider.reset()],
      ['names no usage', answerWith({ usage: null })],
      ['names another model', answerWith({ model: 'gpt-6.2-sol' })],
    ])('holds the whole amount if the provider %s', async (_what, answering) => {
      provider.answering = answering;
      const arrived = await arrivedDuring(async () => {
        const { job, status: after } = await finish(await ask());
        expect(job.error?.code).toBe('UNKNOWN_USAGE');
        expect(after).toMatchObject({ ...HELD, calls: 1 });
      });
      expect(arrived).toBe(1);
    });

    it.each([401, 429, 500])('logs the number %i, and no word of the answer', async (status) => {
      const { length } = server.log;
      provider.answering = (response) => {
        const text = JSON.stringify({
          error: { code: 'invented_code', message: `Bad: ${QUESTION}, ${key}` },
        });
        response.writeHead(status, `Bad ${key}`, { 'x-echo': key }).end(text);
      };
      const { events } = await finish(await ask());
      expect(events.at(-1)?.payload).toMatchObject({ error: { code: 'UNKNOWN_USAGE' } });
      const added = server.log.slice(length);
      const ended = added.filter((line) => line.includes('real.call_ended'));
      expect(ended.map((line) => JSON.parse(line) as unknown)).toEqual([
        {
          time: expect.any(String) as string,
          event: 'real.call_ended',
          runId: expect.any(String) as string,
          code: 'unknown',
          milliseconds: expect.any(Number) as number,
          providerStatus: status,
        },
      ]);
      for (const secret of ['8842', key, 'invented_code', 'Bad']) {
        expect(added.join('\n').includes(secret)).toBe(false);
      }
    });

    it('logs no number if nothing answered', async () => {
      const { length } = server.log;
      provider.answering = (response) => void response.destroy();
      await finish(await ask());
      const ended = server.log.slice(length).filter((line) => line.includes('real.call_ended'));
      expect(ended).toHaveLength(1);
      expect(ended[0]).not.toContain('providerStatus');
    });

    it('shows an impossible report to the administrator, who books the bill', async () => {
      provider.answering = answerWith({
        usage: openAiUsage({ output_tokens: 1_501, total_tokens: 1_601 }),
      });
      await finish(await ask());
      const held = LiveHeldListSchema.parse(await server.admin.json('GET', '/real/held'));
      const one = held.reservations.at(-1);
      // 6.4 for the input and 1,501 tokens at 0.50, times 1.11 and 21,000.
      expect(one).toMatchObject({ amountMicroIdr: PER_CALL, reportedMicroIdr: 17_643_339 });
      // The same usage as in the first answer: 21.4 millionths of a dollar.
      await showBill(setup, 'openai', '0.0000214');
      expect(printed.at(-2)).toBe(`To book it: { "billedMicroIdr": ${USED} }`);
      await server.admin.json('POST', `/real/held/${one?.id}/settle`, { billedMicroIdr: USED });
      expect(await status()).toMatchObject({ settledMicroIdr: USED, reservedMicroIdr: 0 });
    });

    it.each<[string, (job: Job) => Promise<unknown>]>([
      ['the person', (job) => person.json('POST', `/runs/${job.id}/cancel`)],
      ['an administrator', () => server.admin.json('POST', '/real/stop')],
      ['the end of the server', () => server.restart()],
    ])('closes the connection after a stop by %s, and holds the amount', async (_who, stop) => {
      let isClosed = false;
      provider.answering = (response, request) => {
        response.once('close', () => (isClosed = true));
        answerHalf(response, request);
      };
      const arrived = await arrivedDuring(async () => {
        const { length } = provider.arrived;
        const job = await ask();
        await expect.poll(() => provider.arrived.length).toBe(length + 1);
        await stop(job);
        await expect.poll(() => isClosed).toBe(true);
        const { job: ended, status: after } = await finish(job);
        expect(ended.error?.code).toBe('UNKNOWN_USAGE');
        expect(after).toMatchObject(HELD);
      });
      expect(arrived).toBe(1);
    });

    it('sends nothing after a key was deleted, and nothing is held', async () => {
      const prepared = await prepare();
      rmSync(keyFile);
      const arrived = await arrivedDuring(async () => {
        const refused = await person.send('POST', '/real/runs', prepared);
        expect(refused.status).toBe(403);
        expect(await refused.json()).toMatchObject({ details: { reason: 'not_configured' } });
      });
      expect(arrived).toBe(0);
      expect(await status()).toMatchObject({ offReason: 'not_configured', reservedMicroIdr: 0 });
    });

    it('sends one of 30 equal requests, and one of 30 different ones at a time', async () => {
      const same = await prepare();
      const sentOnce = await arrivedDuring(async () => {
        const answers = await Promise.all(
          Array.from({ length: 30 }, () => person.json<Job>('POST', '/real/runs', same)),
        );
        expect(new Set(answers.map(({ id }) => id)).size).toBe(1);
        await finish(answers[0] as Job);
      });
      expect(sentOnce).toBe(1);

      await owner.query('DELETE FROM auth.rate_limits');
      const others = await Promise.all(Array.from({ length: 30 }, prepare));
      await owner.query('DELETE FROM auth.rate_limits');
      provider.answering = answerHalf;
      const arrived = await arrivedDuring(async () => {
        const answers = await Promise.all(
          others.map((body) => person.send('POST', '/real/runs', body)),
        );
        const begun = answers.filter(({ ok }) => ok);
        expect(begun).toHaveLength(1);
        const job = (await begun[0]?.json()) as Job;
        await expect.poll(async () => (await status()).calls).toBe(2);
        await person.json('POST', `/runs/${job.id}/cancel`);
        await finish(job);
      });
      expect(arrived).toBeLessThanOrEqual(1);
    });

    it('is not sent again after the server was killed during an answer', async () => {
      provider.answering = answerHalf;
      const arrived = await arrivedDuring(async () => {
        const { length } = provider.arrived;
        let job: Job | undefined;
        await server.crashDuring(async () => {
          job = await ask();
          await expect.poll(() => provider.arrived.length).toBe(length + 1);
        });
        const { job: ended, status: after } = await finish(job as Job);
        expect(ended.error?.code).toBe('UNKNOWN_USAGE');
        expect(after).toMatchObject({ ...HELD, calls: 1 });
      });
      expect(arrived).toBe(1);
    });
  });

  it('leaves neither the key nor the question anywhere, also after failures', async () => {
    await showState(setup);
    const exported = await person.send(
      'GET',
      '/me/data?include=real-runs&include=feedback-explanation',
    );
    const places = {
      log: server.log.join('\n'),
      database: await server.dump(),
      export: await exported.text(),
      state: JSON.stringify(await status()),
      held: JSON.stringify(await server.admin.json('GET', '/real/held')),
      commands: printed.join('\n'),
    };
    // Otherwise the search itself would find nothing.
    expect(places.database).toContain('Halo');
    expect(places.export).toContain('"live"');
    expect(places.log).toContain('real.');
    const secrets = [key, key.slice(10, 30), QUESTION, 'rahasia 8842', keyFile, 'Bearer'];
    for (const [place, text] of Object.entries(places)) {
      for (const secret of secrets) {
        expect(text.includes(secret), `${place} has ${secrets.indexOf(secret)}`).toBe(false);
      }
    }
    // The answer belongs to the person alone.
    for (const place of ['log', 'state', 'held', 'commands'] as const) {
      expect(places[place]).not.toContain('Halo');
    }
  });

  /** There is no approval in this database, so the command of the product cannot send anything. */
  it.each([
    ['has no route for real calls when it is started normally', false],
    ['has the routes when it is started for real calls, and is off without an approval', true],
  ])('the start command %s', async (_what, isLive) => {
    const plain = await createTestServer({
      usesStartCommand: true,
      ...(isLive && {
        separateEnv: { AI_HUB_LIVE_ENABLED: 'true', AI_HUB_LIVE_KEY_FILE: keyFile },
      }),
    });
    try {
      await plain.crashDuring(async () => {
        const answer = await plain.admin.send('GET', '/real');
        expect(answer.status).toBe(isLive ? 200 : 404);
        if (isLive) {
          const off = LiveStatusSchema.parse(await answer.json());
          expect(off).toMatchObject({ offReason: 'not_approved', approval: null });
        }
      });
    } finally {
      await plain.stop();
    }
  });
});
