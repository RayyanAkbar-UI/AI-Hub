import { createModelRegistry } from '@ai-hub/providers';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { completePrice, highestCost, realCost } from '../../packages/providers/src/live/cost.ts';
import type {
  Finding,
  ModelPrices,
  PriceContext,
  PriceRecord,
  Source,
} from '../../packages/providers/src/live/price-record.ts';
import { PRICE_RECORDS } from '../../packages/providers/src/live/records.ts';
import { ErrorSchema } from '../../packages/contracts/src/index.ts';
import { taskRequest } from '../../apps/api/test/support.ts';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import { allowing, createRealServer, type RealPerson, type RealServer } from './real-server.ts';

/* Ways to switch a real provider on, and the prices calculated a second time (P6-05). */

const COMMAND = join(import.meta.dirname, '../../apps/api/src/commands/start.ts');

describe.skipIf(!canRunPostgres)('the command of the server', { timeout: 60_000 }, () => {
  let server: RealServer;
  beforeAll(async () => {
    server = await createRealServer();
    await server.end('SIGKILL');
  }, 60_000);
  afterAll(() => server.stop());

  // Everything else is set as for a server that starts, so only the one setting can be the reason.
  it.each([
    ['AI_HUB_MODE', 'live', 'MODE_NOT_AVAILABLE'],
    ['AI_HUB_MODE', 'LIVE', 'UNKNOWN_MODE'],
    ['AI_HUB_MODE', ' live', 'UNKNOWN_MODE'],
    ['AI_HUB_MODE', 'mock,live', 'UNKNOWN_MODE'],
    ['AI_HUB_MODE', 'local', 'MODE_NOT_AVAILABLE'],
    // Since P7-06, a server can be started for real calls, but not without a file with a key.
    ['AI_HUB_LIVE_ENABLED', 'true', 'INVALID_LIVE_KEY_FILE'],
    ['AI_HUB_LIVE_ENABLED', 'TRUE', 'INVALID_LIVE_FLAG'],
    ['AI_HUB_LIVE_ENABLED', '1', 'INVALID_LIVE_FLAG'],
    ['AI_HUB_LIVE_ENABLED', 'yes', 'INVALID_LIVE_FLAG'],
    ['AI_HUB_LIVE_ENABLED', 'false ', 'INVALID_LIVE_FLAG'],
    ['BETTER_AUTH_TELEMETRY', '1', 'BETTER_AUTH_TELEMETRY must not be set'],
    ['AI_HUB_API_HOST', '0.0.0.0', 'AI_HUB_API_HOST can only be 127.0.0.1'],
  ])('does not start with %s=%o, because of %s', (name, value, reason) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [COMMAND], {
      env: { ...server.environment, [name]: value },
      timeout: 20_000,
      encoding: 'utf8',
    });
    expect(status).toBe(1);
    expect(stdout).not.toContain('server.started');
    expect(stderr).toContain(reason);
  });

  it('starts with the same settings without that one', async () => {
    await server.begin();
    expect((await fetch(`${server.origin}/api/v1/me`)).status).toBe(401);
  });
});

describe.skipIf(!canRunPostgres)('a running server', { timeout: 60_000 }, () => {
  let server: RealServer;
  let person: RealPerson;
  beforeAll(async () => {
    server = await createRealServer();
    person = await server.addPerson();
  }, 60_000);
  afterAll(() => server.stop());

  const real = { kind: 'real', currency: 'IDR', amountMicroIdr: 1_000_000 };
  it.each<readonly [string, object, string]>([
    ['the mode live', { mode: 'live' }, 'MODE_DISABLED'],
    ['the mode local', { mode: 'local' }, 'MODE_DISABLED'],
    ['live and real money', { mode: 'live', maxCharge: real }, 'MODE_DISABLED'],
    ['real money', { maxCharge: real }, 'INVALID_INPUT'],
    ['a list of modes', { mode: ['mock', 'live'] }, 'INVALID_INPUT'],
    ['a second field', { mode: 'mock', live: true }, 'INVALID_INPUT'],
    ['a real model', { modelId: 'gpt-6-luna' }, 'CAPABILITY_UNAVAILABLE'],
    ['another real model', { modelId: 'claude-haiku-5-5' }, 'CAPABILITY_UNAVAILABLE'],
  ])('refuses %s for the estimate and the start', async (_name, change, code) => {
    const request = {
      ...taskRequest('Halo', allowing('ask', 'text')),
      ...change,
    };
    const { epoch } = person.account;
    const estimateId = crypto.randomUUID();
    const estimate = await person.send('POST', '/estimates', { request, epoch });
    expect(ErrorSchema.parse(await estimate.json()).code).toBe(code);
    const run = await person.send('POST', '/runs', { request, estimateId, epoch });
    expect(run.ok).toBe(false);
    if (code !== 'CAPABILITY_UNAVAILABLE') {
      expect(ErrorSchema.parse(await run.json()).code).toBe(code);
    }
    const allowed = taskRequest('Halo', allowing('ask', 'text'));
    expect((await person.send('POST', '/estimates', { request: allowed, epoch })).status).toBe(201);
    const { rowCount } = await server.owner.query('SELECT FROM runs');
    expect(rowCount).toBe(0);
  });

  it('shows no model of a provider, and has no address to change that', async () => {
    const list = JSON.stringify(await person.json('GET', '/models'));
    expect(list).not.toMatch(/"mode":"live"|gpt-|claude-|gemini/);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      for (const one of [person, server.admin]) {
        expect((await one.send(method, '/models', { mode: 'live', enabled: true })).ok).toBe(false);
      }
    }
  });
});

describe('the registry', () => {
  it('cannot be tricked by a list that changes after it was looked at', async () => {
    let looks = 0;
    const modes = new Proxy(['mock'], {
      get: (target, key, receiver) => {
        looks += 1;
        const list = looks > 1 ? ['mock', 'live'] : target;
        return Reflect.get(list, key, key === 'length' ? list : receiver) as unknown;
      },
    }) as unknown as readonly 'mock'[];
    const registry = createModelRegistry({ sources: [], modes, prices: [] });
    await expect(
      registry.select({
        mode: 'live',
        modelIds: ['x'],
        capabilities: ['text'],
        maxOutputTokens: 1,
      }),
    ).rejects.toMatchObject({ data: { code: 'MODE_DISABLED' } });
  });
});

/** Whole numbers of 10^-12 dollars for one token, so there is nothing to round before the end. */
const perToken = (rate: string): bigint => {
  const [whole = '0', places = ''] = rate.split('.');
  return BigInt(whole + places.padEnd(6, '0'));
};
const source: Source = {
  url: 'https://prices.example/x',
  readOn: '2026-12-27',
  wording: 'Invented for a test',
};
const verified = <T>(value: T): Finding<T> => ({ state: 'verified', value, source });
const context: PriceContext = {
  at: new Date('2026-12-30T12:00:00.000Z'),
  callMs: 600_000,
  exchangeRate: { idrPerUsd: '18442', bufferPercent: '5', source },
  purchaseUsd: '100',
};
/** What is missing is invented here, only to calculate. The prices stay the ones of the record. */
const filled = (record: PriceRecord): PriceRecord => ({
  ...record,
  tax: verified('11'),
  purchaseFee: verified({ percent: '0', minimumUsd: '0' }),
  commercialUse: verified('allowed'),
  indonesia: verified('available'),
  training: verified('never'),
  retentionDays: verified(30),
  spendingCap: verified('delayed'),
  reasoning: verified('part_of_output'),
  ...(record.limits.state === 'verified' && { limits: verified(record.limits.value) }),
});
/** 18,442 x 1.05 x 1.11 rupiah, in micro-rupiah, times 10^4 to stay whole. */
const RATE = 18_442n * 105n * 111n * 1_000_000n;
const inMicroIdr = (picoUsd: bigint): number => {
  const top = picoUsd * RATE;
  const bottom = 10_000n * 1_000_000_000_000n;
  return Number(top / bottom + (top % bottom === 0n ? 0n : 1n));
};

describe('the recorded prices', () => {
  const records = PRICE_RECORDS.filter(
    ({ prices, validFrom }) => prices.state === 'verified' && validFrom === null,
  );
  const pricesOf = ({ prices }: PriceRecord): ModelPrices => {
    if (prices.state !== 'verified') throw new Error('Not verified');
    return prices.value;
  };

  it('are all incomplete today, whatever is passed in', () => {
    for (const { provider, modelId } of PRICE_RECORDS) {
      expect(completePrice(PRICE_RECORDS, provider, modelId, context).state).toBe('incomplete');
    }
  });

  it.each(records.map((record) => [record.version, record] as const))(
    'give the same costs in a second calculation, %s',
    (_version, record) => {
      const result = completePrice([filled(record)], record.provider, record.modelId, context);
      if (result.state !== 'complete') throw new Error(JSON.stringify(result.gaps));
      const { price } = result;
      const { tiers } = pricesOf(record);
      const kinds = Object.keys(tiers[0]?.rates.cacheWrites ?? {});
      const edges = tiers.flatMap(({ upToPromptTokens: edge }) => [edge - 1, edge, edge + 1]);
      const prompts = [1, 7, 1_000, 60_000, ...edges].filter(
        (count) => count <= price.maxInputTokens,
      );
      for (const [index, prompt] of prompts.entries()) {
        const cachedInput = Math.floor(prompt / 3);
        const written = kinds.length > 0 ? Math.floor(prompt / 5) : 0;
        const kind = kinds[index % Math.max(1, kinds.length)] ?? '';
        const input = prompt - cachedInput - written;
        const output = 1 + index * 977;
        const tier = tiers.find(({ upToPromptTokens }) => prompt <= upToPromptTokens);
        if (!tier) throw new Error('No tier');
        const { rates } = tier;
        const pico =
          BigInt(input) * perToken(rates.input) +
          BigInt(cachedInput) * perToken(rates.cachedInput) +
          BigInt(output) * perToken(rates.output) +
          (written ? BigInt(written) * perToken(rates.cacheWrites[kind] ?? '') : 0n);
        const cacheWrites: Record<string, number> = written ? { [kind]: written } : {};
        const usage = { input, cachedInput, cacheWrites, output, reasoning: 0, other: {} };
        expect(realCost(price, usage)).toEqual({
          state: 'known',
          amountMicroIdr: inMicroIdr(pico),
        });
        const most = highestCost(price, { maxInputTokens: prompt, maxOutputTokens: output });
        if (most.state !== 'bounded') throw new Error(most.reason);
        expect(most.amountMicroIdr).toBeGreaterThanOrEqual(inMicroIdr(pico));
      }
    },
  );
});
