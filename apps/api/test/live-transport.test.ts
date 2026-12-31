import { microIdr, type RunEvent, type TaskRequest } from '@ai-hub/contracts';
import {
  createOpenAiProvider,
  createPriceCheck,
  LIVE_LIMITS,
  type LiveLimits,
  type LiveRequest,
  type PriceInputs,
} from '@ai-hub/providers/live';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  INVENTED_MODEL,
  INVENTED_TEXT,
  openAiAnswer,
  toStream,
} from '../../../packages/providers/test/invented-answers.ts';
import { pricesOf } from '../../../packages/providers/test/invented-prices.ts';
import { readKeyFile } from '../src/key-file.ts';
import { createLiveTransport, type PretendedProvider } from '../src/live-transport.ts';
import { createLiveConnection } from '../src/live.ts';
import {
  inventKey,
  issueCertificate,
  startPretendedProvider,
  type Answering,
  type RunningProvider,
} from './pretended-provider.ts';

/* Everything goes to a pretended provider on this computer. Nothing here leaves it. */

const QUESTION = 'Pertanyaan rahasia nomor 4711';
const key = inventKey();
const answer = toStream(openAiAnswer());
const answering: Answering = (response) => {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  response.end(answer);
};

let provider: RunningProvider;
let folder = '';
let keyFile = '';
beforeAll(async () => {
  provider = await startPretendedProvider(answering);
});
afterAll(() => provider.stop());
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'ai-hub-key-'));
  keyFile = join(folder, 'key');
  writeFileSync(keyFile, key, { mode: 0o600 });
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
  provider.answering = answering;
});

const real = (amount: number) =>
  ({ kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(amount) }) as const;

const makeRequest = (): TaskRequest => ({
  clientRequestId: crypto.randomUUID(),
  modelId: INVENTED_MODEL,
  mode: 'live',
  taskType: 'ask',
  prompt: QUESTION,
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(1_000_000_000) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: ['text'], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'auto' },
});

interface Ask {
  readonly target?: PretendedProvider;
  readonly signal?: AbortSignal;
  readonly limits?: Partial<LiveLimits>;
  readonly mark?: () => Promise<boolean>;
}

/** One question through the adapter, the transport and the key file, and what arrived because of it. */
const ask = async ({
  target = provider.target,
  signal = new AbortController().signal,
  limits = {},
  mark = async () => true,
}: Ask = {}) => {
  const before = provider.arrived.length;
  const adapter = createOpenAiProvider({
    transport: createLiveTransport({
      provider: 'openai',
      readKey: () => readKeyFile(keyFile),
      pretended: target,
    }),
    ...pricesOf('openai'),
    limits,
  });
  const events = await Array.fromAsync(
    adapter.stream(makeRequest(), signal, { locale: 'id', stage: null, mark }),
  );
  return { events, arrived: provider.arrived.slice(before) };
};
const endOf = (events: readonly RunEvent[]) => {
  const last = events.at(-1);
  return last?.kind === 'run.failed'
    ? { code: last.payload.error.code, cause: last.payload.error.details['cause'] }
    : last?.kind;
};
const held = (cause: string) => ({ code: 'UNKNOWN_USAGE', cause });
/** Long enough for a second request, if there ever was one. */
const moment = () => new Promise((resolve) => setTimeout(resolve, 150));

describe('a call to a pretended provider', () => {
  it('sends one request with the key and gives the answer', async () => {
    const connections = provider.connections();
    const { events, arrived } = await ask();
    expect(endOf(events)).toBe('run.completed');
    const text = events.map((event) => (event.kind === 'text.delta' ? event.payload.text : ''));
    expect(text.join('')).toBe(INVENTED_TEXT);
    expect(arrived).toHaveLength(1);
    expect(provider.connections() - connections).toBe(1);
    const [request] = arrived;
    expect(request).toMatchObject({ method: 'POST', url: '/v1/responses' });
    expect(request?.headers).toEqual({
      host: 'api.openai.com',
      'content-type': 'application/json',
      accept: 'text/event-stream',
      'accept-encoding': 'identity',
      'content-length': String(Buffer.byteLength(request?.body ?? '')),
      authorization: `Bearer ${key}`,
      connection: 'close',
    });
    // The key is only in the header, and the question only in the body.
    expect(request?.body).toContain(QUESTION);
    expect(request?.body).not.toContain(key);
    expect(JSON.stringify(events)).not.toContain(key);
  });

  it.each([301, 302, 303, 307, 308])('does not follow a redirect with %i', async (status) => {
    provider.answering = (response) => {
      const { port } = provider.target;
      response.writeHead(status, { location: `https://127.0.0.1:${port}/v1/responses` }).end();
    };
    const before = provider.arrived.length;
    const { events } = await ask();
    await moment();
    expect(endOf(events)).toEqual(held('PROVIDER_FAILED'));
    expect(provider.arrived).toHaveLength(before + 1);
  });

  it.each<[string, Answering, string]>([
    [
      'too many requests',
      (response) => response.writeHead(429, { 'retry-after': '0' }).end(),
      'RATE_LIMITED',
    ],
    ['a fault', (response) => response.writeHead(503).end(), 'PROVIDER_FAILED'],
    ['a cut before the answer', (response) => response.socket?.destroy(), 'PROVIDER_FAILED'],
    [
      'a cut during the answer',
      (response) => {
        response.writeHead(200).write(answer.subarray(0, 900));
        setTimeout(() => response.socket?.destroy(), 20);
      },
      'PROVIDER_FAILED',
    ],
    [
      'data after the end, and a cut',
      (response) => {
        response.writeHead(200).write(Buffer.concat([answer, Buffer.from('data: {oops\n\n')]));
        setTimeout(() => response.socket?.destroy(), 20);
      },
      'PROVIDER_INVALID_RESPONSE',
    ],
    [
      'an end during the answer',
      (response) => response.writeHead(200).end(answer.subarray(0, 900)),
      'PROVIDER_INVALID_RESPONSE',
    ],
    [
      'something else than HTTP',
      (response) => response.socket?.end('hello\r\n\r\n'),
      'PROVIDER_FAILED',
    ],
    [
      'another protocol',
      (response) => response.writeHead(101, { connection: 'upgrade', upgrade: 'websocket' }).end(),
      'PROVIDER_FAILED',
    ],
  ])('is held and sent only once after %s', async (_what, answers, cause) => {
    provider.answering = answers;
    const before = provider.arrived.length;
    const { events } = await ask();
    await moment();
    expect(endOf(events)).toEqual(held(cause));
    expect(provider.arrived).toHaveLength(before + 1);
  });

  it('knows the cost if the connection is reset after the end of the answer', async () => {
    provider.answering = (response) => {
      response.writeHead(200).write(answer);
      setTimeout(() => provider.reset(), 20);
    };
    // Longer than a test may take, so only the reset can end the call.
    const { events, arrived } = await ask({ limits: { closeMs: 60_000 } });
    await moment();
    expect(events.map(({ kind }) => kind).slice(-2)).toEqual(['usage.reported', 'run.completed']);
    expect(events.filter(({ kind }) => kind === 'usage.reported')).toHaveLength(1);
    expect(arrived).toHaveLength(1);
  });

  it('shows nothing of an error that repeats the question and the key', async () => {
    provider.answering = (response) => {
      const text = JSON.stringify({ error: { message: `Bad: ${QUESTION}, ${key}` } });
      response.writeHead(400, `Bad ${key}`, { 'x-echo': key }).end(text);
    };
    const { events } = await ask();
    expect(endOf(events)).toEqual(held('INVALID_INPUT'));
    expect(JSON.stringify(events)).not.toContain('4711');
    expect(JSON.stringify(events)).not.toContain(key);
  });

  it('tells only the number of the answer, and a fault of the listener changes nothing', async () => {
    const seen: unknown[][] = [];
    const send = (onStatus: (...told: unknown[]) => void) =>
      createLiveTransport({
        provider: 'openai',
        readKey: () => readKeyFile(keyFile),
        pretended: provider.target,
        onStatus,
      })({ path: '/v1/responses', headers: {}, body: {} }, new AbortController().signal);
    for (const status of [200, 401, 429, 500]) {
      provider.answering = (response) =>
        void response.writeHead(status, `Bad ${key}`, { 'x-echo': key }).end(QUESTION);
      const listener = (...told: unknown[]) => {
        seen.push(told);
        throw new Error('A fault of the listener');
      };
      expect((await send(listener)).status).toBe(status);
    }
    expect(seen).toEqual([[200], [401], [429], [500]]);
  });

  it('ends a connection that stays silent, before and during the answer', async () => {
    for (const start of [false, true]) {
      let isClosed = false;
      provider.answering = (response) => {
        response.once('close', () => {
          isClosed = true;
        });
        if (start) response.writeHead(200).write(answer.subarray(0, 900));
      };
      const { events, arrived } = await ask({ limits: { silenceMs: 200 } });
      expect(endOf(events)).toEqual(held('PROVIDER_TIMEOUT'));
      expect(arrived).toHaveLength(1);
      await vi.waitFor(() => expect(isClosed).toBe(true));
    }
  });

  it('reads a slow answer, and ends one that takes too long', async () => {
    provider.answering = (response) => {
      response.writeHead(200);
      let place = 0;
      const timer = setInterval(() => {
        response.write(answer.subarray(place, place + 300));
        place += 300;
        if (place < answer.length) return;
        clearInterval(timer);
        response.end();
      }, 10);
      response.once('close', () => clearInterval(timer));
    };
    expect(endOf((await ask()).events)).toBe('run.completed');
    expect(endOf((await ask({ limits: { answerMs: 40 } })).events)).toEqual(
      held('PROVIDER_TIMEOUT'),
    );
  });

  it('stops while the answer arrives', async () => {
    const stop = new AbortController();
    let isClosed = false;
    provider.answering = (response) => {
      response.once('close', () => {
        isClosed = true;
      });
      response.writeHead(200).write(answer.subarray(0, 900));
      setTimeout(() => stop.abort(), 20);
    };
    const { events, arrived } = await ask({ signal: stop.signal });
    expect(endOf(events)).toEqual(held('stopped'));
    expect(arrived).toHaveLength(1);
    await vi.waitFor(() => expect(isClosed).toBe(true));
  });

  it('sends nothing if the stop comes with the mark or right after the request was handed over', async () => {
    const before = provider.arrived.length;
    for (const isLate of [false, true]) {
      const stop = new AbortController();
      const { events } = await ask({
        signal: stop.signal,
        mark: async () => {
          // The late one comes after the hand-over, while the connection is still being made.
          if (isLate) setImmediate(() => stop.abort());
          else stop.abort();
          return true;
        },
      });
      await moment();
      expect(endOf(events)).toEqual(held('stopped'));
    }
    expect(provider.arrived).toHaveLength(before);
  });

  it('uses the key that is in the file when the request leaves', async () => {
    const newer = inventKey();
    const changed = await ask({
      mark: async () => {
        writeFileSync(keyFile, newer);
        return true;
      },
    });
    expect(changed.arrived.map(({ headers }) => headers.authorization)).toEqual([
      `Bearer ${newer}`,
    ]);
    const gone = await ask({
      mark: async () => {
        rmSync(keyFile);
        return true;
      },
    });
    expect(endOf(gone.events)).toEqual(held('PROVIDER_FAILED'));
    expect(gone.arrived).toEqual([]);
  });
});

describe('the address', () => {
  const plain: LiveRequest = { path: '/v1/responses', headers: {}, body: { a: 1 } };

  it.each<[string, () => ReturnType<typeof issueCertificate>]>([
    ['for another name', () => issueCertificate('api.openai.com.example')],
    ['that has ended', () => issueCertificate('api.openai.com', 0)],
  ])('has to have a good certificate, and not one %s', async (_what, issue) => {
    const other = await startPretendedProvider(answering, issue());
    try {
      expect(endOf((await ask({ target: other.target })).events)).toEqual(held('PROVIDER_FAILED'));
      expect(other.connections()).toBe(1);
      expect(other.arrived).toEqual([]);
    } finally {
      await other.stop();
    }
  });

  it('has to have a certificate of a known issuer', async () => {
    const { ca } = issueCertificate();
    const { events, arrived } = await ask({ target: { ...provider.target, ca } });
    expect(endOf(events)).toEqual(held('PROVIDER_FAILED'));
    expect(arrived).toEqual([]);
  });

  it('is only the real one without a pretended provider, and tests cannot reach it', async () => {
    const readKey = vi.fn(() => key);
    const transport = createLiveTransport({ provider: 'openai', readKey });
    const error: unknown = await transport(plain, new AbortController().signal).catch(
      (reason: unknown) => reason,
    );
    // The guard of the tests names the address that the transport wanted.
    expect(String(error)).toContain('Blocked outbound network access to api.openai.com.');
    expect(inspect(error, { depth: 9, showHidden: true })).not.toContain(key);
  });

  it('takes no other path and nothing after a stop, and then reads no key', async () => {
    const readKey = vi.fn(() => key);
    const transport = createLiveTransport({
      provider: 'openai',
      readKey,
      pretended: provider.target,
    });
    const before = provider.connections();
    await expect(
      transport({ ...plain, path: '/v1/messages' }, new AbortController().signal),
    ).rejects.toThrow('failed');
    await expect(transport(plain, AbortSignal.abort())).rejects.toThrow('failed');
    expect(readKey).not.toHaveBeenCalled();
    expect(provider.connections()).toBe(before);
  });

  it('is written once in the program, and no setting is read there', () => {
    const source = (name: string) =>
      readFileSync(join(import.meta.dirname, '../src', name), 'utf8');
    expect(source('live-transport.ts').match(/api\.openai\.com/g)).toHaveLength(1);
    for (const name of ['live-transport.ts', 'live.ts']) {
      expect(source(name)).not.toMatch(/process\.|console|\blog\b/);
    }
    for (const name of ['commands/start.ts', 'server.ts', 'config.ts']) {
      expect(source(name)).not.toMatch(/pretended|rehearsal/i);
    }
  });

  it('allows a call that lasts as long as the contract of the adapter says', () => {
    const adapter = createOpenAiProvider({
      transport: async () => Promise.reject(new Error('Not used')),
      ...pricesOf('openai'),
    });
    expect(adapter.callMs).toBe(LIVE_LIMITS.answerMs);
  });
});

describe('the connection for the server', () => {
  const now = () => new Date('2026-12-30T12:00:00.000Z');
  const source = {
    url: 'https://prices.example/x',
    readOn: '2026-12-30',
    wording: 'Invented for a test',
  };
  const inputs: PriceInputs = {
    tax: { percent: '11', source },
    purchaseFee: { percent: '0', minimumUsd: '0', source },
    exchangeRate: { idrPerUsd: '20000', bufferPercent: '5', source },
    purchaseUsd: '5',
  };
  const connect = () => {
    const connection = createLiveConnection({ keyFile }, { pretended: provider.target, now });
    if (!connection) throw new Error('No connection');
    return connection;
  };

  it('answers with the recorded price and what was entered', async () => {
    provider.answering = (response) => {
      response.writeHead(200).end(toStream(openAiAnswer({ model: 'gpt-6-luna' })));
    };
    const { createProvider, callMs } = connect();
    expect(callMs).toBe(LIVE_LIMITS.answerMs);
    const adapter = createProvider(inputs);
    const highest = adapter.highestCostOf('gpt-6-luna', 100);
    if (highest.price !== 'bounded') throw new Error(highest.price);
    const events = await Array.fromAsync(
      adapter.stream(
        {
          ...makeRequest(),
          modelId: 'gpt-6-luna',
          maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: highest.amountMicroIdr },
        },
        new AbortController().signal,
        { locale: 'id', stage: null, mark: async () => true },
      ),
    );
    expect(endOf(events)).toBe('run.completed');
    // 60 x $0.10 + 40 x $0.01 + 30 x $0.50 for a million tokens, at Rp20,000 x 1.05 x 1.11.
    expect(events.find((event) => event.kind === 'usage.reported')?.payload.usage).toMatchObject({
      totalCharge: { kind: 'real', amountMicroIdr: 498_834 },
      priceVersion: 'openai-gpt-6-luna-2026-12-30',
    });
  });

  const text = 'Isi rahasia yang tidak boleh keluar';
  const question = { ...makeRequest(), modelId: 'gpt-6-luna', maxCharge: real(1_000_000_000_000) };
  const playQuestion = async (request: object, hints: object) => {
    const before = provider.connections();
    const mark = vi.fn(async () => true);
    provider.answering = (response) => {
      response.writeHead(200).end(toStream(openAiAnswer({ model: 'gpt-6-luna' })));
    };
    const events = await Array.fromAsync(
      connect()
        .createProvider(inputs)
        .stream({ ...question, ...request }, new AbortController().signal, {
          locale: 'id',
          stage: null,
          mark,
          ...hints,
        }),
    );
    return { events, mark, connections: provider.connections() - before };
  };

  it.each<[string, object, object]>([
    ['a note', {}, { given: [{ source: 'note', text, isPartial: false }] }],
    ['a file', {}, { given: [{ source: 'file', text, isPartial: true }] }],
    ['an empty list of notes', {}, { given: [] }],
    ['an instruction', {}, { instruction: text }],
    ['a page', {}, { sources: [{ role: 'data', url: 'https://page.example/', title: '', text }] }],
    ['an earlier answer', {}, { earlier: [{ role: 'data', stage: 'draft', text }] }],
    ['a stage', {}, { stage: 'critique' }],
    ['a failed critique', {}, { critiqueFailed: true }],
    ['a file to make', {}, { makesFile: true }],
    ['the end of an action', {}, { outcome: 'approved' }],
    ['something new', {}, { anything: text }],
    ['another language', {}, { locale: text }],
    ['a comparison', { taskType: 'compare' }, {}],
    ['a council', { taskType: 'council' }, {}],
    ['research with pages', { taskType: 'research' }, { sources: [] }],
    ['a file task', { taskType: 'create' }, {}],
    ['a simulated task', { mode: 'mock' }, {}],
    ['a tool', { toolPolicy: { allowedCapabilities: ['search'], requireApproval: true } }, {}],
    ['an attachment', { attachmentIds: [crypto.randomUUID()] }, {}],
    ['a memory', { memoryScope: 'project' }, {}],
    ['a project', { projectId: crypto.randomUUID() }, {}],
    ['a stored instruction', { instructionId: crypto.randomUUID() }, {}],
    ['a review', { reviewModelId: 'gpt-6-luna' }, {}],
    ['a long question', { prompt: 'x'.repeat(2_001) }, {}],
    ['a long answer', { maxOutputTokens: 1_501 }, {}],
    ['an unknown field', { extra: text }, {}],
  ])('refuses %s before the start is stored, and sends nothing', async (_what, request, hints) => {
    const { events, mark, connections } = await playQuestion(request, hints);
    expect(events.map(({ kind }) => kind)).toEqual(['run.failed']);
    expect(endOf(events)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(JSON.stringify(events)).not.toContain(text);
    expect(mark).not.toHaveBeenCalled();
    expect(connections).toBe(0);
  });

  it('sends the question, the fixed rules and nothing else', async () => {
    const { events, mark, connections } = await playQuestion({}, {});
    expect(endOf(events)).toBe('run.completed');
    expect(mark).toHaveBeenCalledTimes(1);
    expect(connections).toBe(1);
    const { input, instructions, ...rest } = JSON.parse(
      provider.arrived.at(-1)?.body ?? '',
    ) as Record<string, unknown>;
    expect(input).toEqual([
      {
        role: 'user',
        content: [
          { type: 'input_text', text: JSON.stringify({ kind: 'question', text: QUESTION }) },
        ],
      },
    ]);
    expect(instructions).toMatch(/^You answer inside AI Hub/);
    expect(instructions).not.toContain(question.clientRequestId);
    expect(rest).toEqual({
      model: 'gpt-6-luna',
      max_output_tokens: 100,
      stream: true,
      store: false,
      service_tier: 'default',
      prompt_cache_options: { mode: 'explicit' },
    });
  });

  it('has the same highest cost as the check without a key', () => {
    const check = createPriceCheck('openai', inputs, now);
    expect(check.highestCostOf('gpt-6-luna', 1_500)).toEqual(
      connect().createProvider(inputs).highestCostOf('gpt-6-luna', 1_500),
    );
    expect(check.highestCostOf('gpt-6-luna', 1_500).price).toBe('bounded');
    expect(Object.keys(check)).toEqual(['highestCostOf']);
    // Others are still not allowed by their terms, whatever was entered.
    const other = createPriceCheck('anthropic', inputs, now);
    expect(other.highestCostOf('claude-haiku-5-5', 1_500).price).toBe('incomplete');
  });

  it.each<[string, PriceInputs | null]>([
    ['nothing', null],
    [
      'an old exchange rate',
      {
        ...inputs,
        exchangeRate: { ...inputs.exchangeRate, source: { ...source, readOn: '2026-12-20' } },
      },
    ],
    [
      'an old tax',
      { ...inputs, tax: { percent: '11', source: { ...source, readOn: '2026-11-20' } } },
    ],
    ['a tax without a number', { ...inputs, tax: { percent: '11%', source } }],
    [
      'a fee without a page',
      { ...inputs, purchaseFee: { percent: '0', minimumUsd: '0', source: { ...source, url: '' } } },
    ],
  ])('has no complete price with %s', (_what, entered) => {
    const { price } = connect().createProvider(entered).highestCostOf('gpt-6-luna', 1_500);
    expect(price).toBe('incomplete');
  });
});

/** A program of its own, because Node reads these settings when it starts. */
const SCRIPT = `
import { createLiveTransport } from ${JSON.stringify(join(import.meta.dirname, '../src/live-transport.ts'))};
const { KEY: key, PORT: port, CA: ca } = process.env;
const transport = createLiveTransport({
  provider: 'openai',
  readKey: () => key,
  pretended: { host: '127.0.0.1', port: Number(port), ca },
});
try {
  const { status, body } = await transport(
    { path: '/v1/responses', headers: {}, body: { a: 1 } },
    new AbortController().signal,
  );
  for await (const _ of body);
  console.log('status', status);
} catch (error) {
  console.log(String(error));
}
`;

describe('the settings of Node', () => {
  const run = async (target: PretendedProvider, env: Readonly<Record<string, string>>) => {
    const child = spawn(process.execPath, ['--input-type=module', '--eval', SCRIPT], {
      env: {
        PATH: process.env['PATH'],
        KEY: key,
        PORT: String(target.port),
        CA: target.ca,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (piece: Buffer) => (output += piece.toString('utf8')));
    }
    await once(child, 'close');
    return output;
  };

  it('lead to no proxy', async () => {
    let visits = 0;
    const proxy = createServer((socket) => {
      visits += 1;
      socket.destroy();
    }).listen(0, '127.0.0.1');
    await once(proxy, 'listening');
    const address = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    try {
      const output = await run(provider.target, {
        NODE_USE_ENV_PROXY: '1',
        HTTPS_PROXY: address,
        https_proxy: address,
        ALL_PROXY: address,
        NO_PROXY: '',
      });
      expect(output).toContain('status 200');
      expect(visits).toBe(0);
    } finally {
      proxy.close();
    }
  });

  it('do not switch the check of the certificate off', async () => {
    const before = provider.arrived.length;
    const { ca } = issueCertificate();
    const output = await run({ ...provider.target, ca }, { NODE_TLS_REJECT_UNAUTHORIZED: '0' });
    expect(output).toContain('The connection to the provider failed');
    expect(provider.arrived).toHaveLength(before);
  });

  it('can show the key with NODE_DEBUG, which is why the server refuses that one', async () => {
    expect(await run(provider.target, {})).toBe('status 200\n');
    expect(await run(provider.target, { NODE_DEBUG: 'http,https,net,tls' })).toContain(key);
  });
});
