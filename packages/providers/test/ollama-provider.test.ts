import {
  AiHubError,
  isTerminalEvent,
  microIdr,
  RunEventSchema,
  type RunEvent,
  type TaskRequest,
} from '@ai-hub/contracts';
import { execFile } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createOllamaProvider,
  type OllamaLimits,
  type OllamaProviderOptions,
} from '../src/ollama-provider.ts';
import type { ModelCall } from '../src/index.ts';
import {
  ANSWER,
  LOCAL_MODEL,
  SECOND_MODEL,
  startFakeOllama,
  type FakeBehavior,
  type FakeOllama,
} from './fake-ollama.ts';

let fake: FakeOllama;
beforeEach(async () => {
  fake = await startFakeOllama();
});
afterEach(() => fake.close());

const makeRequest = (changes: Partial<TaskRequest> = {}): TaskRequest => ({
  clientRequestId: '10000000-0000-4000-8000-000000000001',
  modelId: LOCAL_MODEL,
  mode: 'local',
  taskType: 'ask',
  prompt: 'Halo',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(0) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'auto' },
  ...changes,
});

const create = (limits: Partial<OllamaLimits> = {}, options: OllamaProviderOptions = {}) =>
  createOllamaProvider({ baseUrl: fake.baseUrl, limits, ...options });

const play = async (
  request = makeRequest(),
  limits: Partial<OllamaLimits> = {},
  call?: ModelCall,
): Promise<readonly RunEvent[]> => {
  const events = await Array.fromAsync(
    create(limits).stream(request, new AbortController().signal, call),
  );
  for (const [index, event] of events.entries()) {
    expect(RunEventSchema.parse(event)).toEqual(event);
    expect(event.seq).toBe(index + 1);
  }
  expect(events.filter(isTerminalEvent)).toEqual([events.at(-1)]);
  return events;
};
const textOf = (events: readonly RunEvent[]): string =>
  events.map((event) => (event.kind === 'text.delta' ? event.payload.text : '')).join('');
const errorOf = (events: readonly RunEvent[]) => {
  const last = events.at(-1);
  return last?.kind === 'run.failed' ? last.payload.error : undefined;
};
const paths = (): readonly string[] => fake.requests.map(({ path }) => path);
const failureOf = async (promise: Promise<unknown>): Promise<string> => {
  const error: unknown = await promise.catch((reason: unknown) => reason);
  return error instanceof AiHubError ? error.data.code : String(error);
};

describe('the address of Ollama', () => {
  it.each([
    'http://127.0.0.1:11434',
    'http://127.0.0.1:11434/',
    'http://127.8.8.8',
    'http://[::1]:11434',
    // The parser turns all of these into 127.0.0.1.
    'http://127.1:11434',
    'http://0x7f000001:11434',
  ])('accepts %s', (baseUrl) => {
    expect(() => createOllamaProvider({ baseUrl })).not.toThrow();
  });

  it.each([
    'http://localhost:11434',
    'http://0.0.0.0:11434',
    'http://192.168.1.2:11434',
    'http://[::ffff:127.0.0.1]:11434',
    'http://[::]:11434',
    'http://127.0.0.1.example:11434',
    'http://ollama.com',
    'https://127.0.0.1:11434',
    'http://user:secret@127.0.0.1:11434',
    'http://127.0.0.1:11434/api',
    'http://127.0.0.1:11434/?x=1',
    'http://127.0.0.1:11434/#x',
    'file:///127.0.0.1',
    '127.0.0.1:11434',
    '',
  ])('refuses "%s" and does not repeat it', (baseUrl) => {
    expect(() => createOllamaProvider({ baseUrl })).toThrow(/^Ollama must be at http:/);
  });
});

describe('the list of local models', () => {
  it('shows the real name, "local", and the limits that are really used', async () => {
    expect(await create().listModels()).toEqual(
      [LOCAL_MODEL, SECOND_MODEL].map((name) => ({
        id: name,
        provider: 'Ollama',
        displayName: name,
        mode: 'local',
        capabilities: ['text'],
        contextLimitTokens: 8_192,
        maxOutputTokens: 1_024,
        priceVersion: 'local-no-charge-1',
        enabled: true,
        unavailableReason: null,
      })),
    );
  });

  it('keeps to the limit of a small model', async () => {
    const info = { 'general.architecture': 'contoh', 'contoh.context_length': 2_048 };
    fake.models = [{ name: LOCAL_MODEL, show: { model_info: info } }];
    const [model] = await create().listModels();
    expect(model).toMatchObject({ contextLimitTokens: 2_048, maxOutputTokens: 512 });
  });

  it('switches off every model that Ollama would run on its own servers', async () => {
    fake.models = [
      { name: 'besar:cloud' },
      { name: 'besar:120b-cloud' },
      { name: 'samaran:1b', tags: { remote_host: 'https://ollama.com:443' } },
      { name: 'samaran:2b', tags: { remote_model: 'besar' } },
      { name: 'samaran:3b', show: { remote_host: 'https://ollama.com:443' } },
    ];
    const models = await create().listModels();
    expect(models.map(({ unavailableReason }) => unavailableReason)).toEqual(
      fake.models.map(() => 'not_authorized'),
    );
    for (const { name } of fake.models) {
      const error = errorOf(await play(makeRequest({ modelId: name })));
      expect(error?.code).toBe('CAPABILITY_UNAVAILABLE');
    }
    expect(paths()).not.toContain('/api/chat');
  });

  it('switches off a model it knows too little about, and leaves out one that cannot chat', async () => {
    fake.models = [
      { name: 'tanpa-keterangan:1b', show: null },
      { name: 'tanpa-kemampuan:1b', show: { capabilities: undefined } },
      { name: 'tanpa-batas:1b', show: { model_info: {} } },
      { name: 'vektor:1b', show: { capabilities: ['embedding'] } },
      { name: LOCAL_MODEL },
    ];
    const models = await create().listModels();
    expect(models.map(({ id, unavailableReason }) => [id, unavailableReason])).toEqual([
      ['tanpa-keterangan:1b', 'not_verified'],
      ['tanpa-kemampuan:1b', 'not_verified'],
      ['tanpa-batas:1b', 'not_verified'],
      [LOCAL_MODEL, null],
    ]);
  });

  it('refuses names that Ollama could not have', async () => {
    fake.models = [{ name: 'nama\u202Eterbalik' }];
    expect(await failureOf(create().listModels())).toBe('PROVIDER_INVALID_RESPONSE');
  });

  it('refuses a list that is too large', async () => {
    const list = create({ metadataBytes: 20 }).listModels();
    expect(await failureOf(list)).toBe('PROVIDER_INVALID_RESPONSE');
  });

  it('says that Ollama is unavailable if nothing listens there', async () => {
    const { baseUrl } = fake;
    await fake.close();
    const provider = createOllamaProvider({ baseUrl });
    expect(await failureOf(provider.listModels())).toBe('CAPABILITY_UNAVAILABLE');
    const events = await Array.fromAsync(
      provider.stream(makeRequest(), new AbortController().signal),
    );
    expect(errorOf(events)?.code).toBe('CAPABILITY_UNAVAILABLE');
  });

  it('goes past a proxy that the computer has set for Node', async () => {
    let proxied = 0;
    const proxy = http.createServer((_request, response) => {
      proxied += 1;
      response.end('{}');
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const address = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    // Another process, because Node reads these settings when it starts. All of it is loopback.
    const run = (code: string) =>
      promisify(execFile)(process.execPath, ['--input-type=module', '--eval', code], {
        env: { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: address, NO_PROXY: '' },
      });
    const adapter = JSON.stringify(new URL('../src/ollama-provider.ts', import.meta.url).href);
    const url = JSON.stringify(fake.baseUrl);
    const { stdout } = await run(
      `const { createOllamaProvider } = await import(${adapter});
       console.log((await createOllamaProvider({ baseUrl: ${url} }).listModels()).length);`,
    );
    expect({ stdout: stdout.trim(), proxied }).toEqual({ stdout: '2', proxied: 0 });
    // Proves that the setting works, so that the line above means something.
    await run(`await fetch(${url} + '/api/tags');`);
    expect(proxied).toBe(1);
    await new Promise((resolve) => proxy.close(resolve));
  });

  it('does not wait forever for a server that never answers', async () => {
    const silent = http.createServer(() => undefined);
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const { port } = silent.address() as AddressInfo;
    const provider = createOllamaProvider({
      baseUrl: `http://127.0.0.1:${port}`,
      limits: { metadataMs: 50 },
    });
    expect(await failureOf(provider.listModels())).toBe('PROVIDER_TIMEOUT');
    silent.closeAllConnections();
    await new Promise((resolve) => silent.close(resolve));
  });
});

describe('an answer of a local model', () => {
  it('sends the text as it arrives, then the usage, and costs nothing', async () => {
    const events = await play();
    expect(textOf(events)).toBe(ANSWER.join(''));
    expect(events[0]).toMatchObject({ payload: { modelId: LOCAL_MODEL, mode: 'local' } });
    expect(events.at(-2)).toMatchObject({
      kind: 'usage.reported',
      payload: {
        usage: {
          inputTokens: 11,
          outputTokens: 7,
          totalCharge: { kind: 'real', amountMicroIdr: 0 },
          priceVersion: 'local-no-charge-1',
        },
      },
    });
    expect(events.at(-1)?.kind).toBe('run.completed');
  });

  it('asks for nothing but the list, the details and the chat, and never for a download', async () => {
    await play();
    expect(paths()).toEqual(['/api/tags', '/api/show', '/api/chat']);
    expect(fake.requests.at(-1)?.body).toEqual({
      model: LOCAL_MODEL,
      messages: [{ role: 'user', content: 'Halo' }],
      stream: true,
      think: false,
      options: { num_ctx: 8_192, num_predict: 100 },
    });
    const unknown = errorOf(await play(makeRequest({ modelId: 'belum-ada:1b' })));
    expect(unknown?.code).toBe('CAPABILITY_UNAVAILABLE');
    expect(paths().slice(3)).toEqual(['/api/tags']);
  });

  it('refuses instructions, which it cannot hand over yet, before it asks for anything', async () => {
    const call = { locale: 'id', stage: null, instruction: 'Jawab singkat' } as const;
    expect(errorOf(await play(makeRequest(), {}, call))?.code).toBe('CAPABILITY_UNAVAILABLE');
    expect(paths()).not.toContain('/api/chat');
  });

  it('passes on the language of the answer', async () => {
    await play(makeRequest(), {}, { locale: 'en', stage: null });
    await play(makeRequest({ language: { uiLocale: 'en', responseLanguage: 'id' } }));
    const systems = fake.requests
      .filter(({ path }) => path === '/api/chat')
      .map(({ body }) => (body as { messages: { content: string }[] }).messages[0]?.content);
    expect(systems[0]).toContain('English');
    expect(systems[1]).toContain('Indonesian');
  });

  it.each([
    [{ mode: 'mock' }, 'MODE_DISABLED'],
    [{ taskType: 'research' }, 'CAPABILITY_UNAVAILABLE'],
    [{ taskType: 'council' }, 'CAPABILITY_UNAVAILABLE'],
    [{ attachmentIds: [crypto.randomUUID()] }, 'CAPABILITY_UNAVAILABLE'],
    [{ memoryScope: 'conversation' }, 'CAPABILITY_UNAVAILABLE'],
    [{ maxOutputTokens: 1_025 }, 'INVALID_INPUT'],
    // 8,192 tokens less the output and the template. Ollama would silently cut the start.
    [{ prompt: 'x'.repeat(7_837) }, 'INVALID_INPUT'],
    [{ prompt: '☕'.repeat(2_613) }, 'INVALID_INPUT'],
  ] as const)('refuses %j before the prompt is sent', async (changes, code) => {
    const events = await play(makeRequest(changes as Partial<TaskRequest>));
    expect(errorOf(events)?.code).toBe(code);
    expect(paths()).not.toContain('/api/chat');
  });

  it('accepts the longest prompt that surely fits', async () => {
    expect((await play(makeRequest({ prompt: 'x'.repeat(7_836) }))).at(-1)?.kind).toBe(
      'run.completed',
    );
  });

  it.each([
    ['rate_limited', 'RATE_LIMITED', true],
    ['overloaded', 'RATE_LIMITED', true],
    ['quota', 'QUOTA_EXCEEDED', false],
    ['bad_request', 'PROVIDER_FAILED', true],
    ['broken', 'PROVIDER_FAILED', true],
    ['broken_later', 'PROVIDER_FAILED', true],
    ['error_later', 'PROVIDER_FAILED', true],
    ['cut_off', 'PROVIDER_FAILED', true],
    ['redirect', 'PROVIDER_INVALID_RESPONSE', true],
    ['not_json', 'PROVIDER_INVALID_RESPONSE', true],
    ['not_an_answer', 'PROVIDER_INVALID_RESPONSE', true],
    ['no_end', 'PROVIDER_INVALID_RESPONSE', true],
    ['no_text', 'PROVIDER_INVALID_RESPONSE', true],
    ['other_model', 'PROVIDER_INVALID_RESPONSE', true],
    ['remote_answer', 'PROVIDER_INVALID_RESPONSE', true],
    ['impossible_usage', 'PROVIDER_INVALID_RESPONSE', true],
    ['huge_line', 'PROVIDER_INVALID_RESPONSE', true],
    ['endless', 'PROVIDER_INVALID_RESPONSE', true],
    ['silent', 'PROVIDER_TIMEOUT', true],
    ['no_answer', 'PROVIDER_TIMEOUT', true],
  ] as const satisfies readonly (readonly [FakeBehavior, string, boolean])[])(
    'ends with one error if the server is "%s"',
    async (behavior, code, retryable) => {
      fake.behavior = behavior;
      const events = await play(makeRequest(), {
        silenceMs: 200,
        lineBytes: 100_000,
        answerBytes: 500_000,
      });
      const error = errorOf(events);
      expect({ code: error?.code, retryable: error?.retryable }).toEqual({ code, retryable });
      // Neither the prompt nor the server's own words may reach a log.
      expect(JSON.stringify(error)).not.toMatch(/Halo|raw text/);
      expect(events.some(({ kind }) => kind === 'usage.reported')).toBe(false);
    },
  );

  it('does not follow a redirect', async () => {
    fake.behavior = 'redirect';
    await play();
    expect(paths()).not.toContain('/elsewhere');
  });

  it('claims no token counts that Ollama did not report', async () => {
    fake.behavior = 'missing_usage';
    const events = await play();
    expect(events.at(-2)).toMatchObject({
      payload: { usage: { inputTokens: null, outputTokens: null } },
    });
    expect(events.at(-1)?.kind).toBe('run.completed');
  });

  it('ends an answer that keeps talking for too long', async () => {
    fake.behavior = 'slow';
    expect(errorOf(await play(makeRequest(), { answerMs: 30 }))?.code).toBe('PROVIDER_TIMEOUT');
  });

  it.each(['silent', 'no_answer'] as const)(
    'closes the connection when the person stops and the server is "%s"',
    async (behavior) => {
      fake.behavior = behavior;
      const stop = new AbortController();
      const kinds: string[] = [];
      setTimeout(() => stop.abort(), 100);
      for await (const { kind } of create().stream(makeRequest(), stop.signal)) kinds.push(kind);
      expect(kinds).toEqual(
        behavior === 'silent' ? ['run.started', 'text.delta'] : ['run.started'],
      );
      await fake.closed;
    },
  );

  it('closes the connection when the caller stops reading', async () => {
    fake.behavior = 'silent';
    for await (const { kind } of create().stream(makeRequest(), new AbortController().signal)) {
      if (kind === 'text.delta') break;
    }
    await fake.closed;
  });

  it('refuses the calls it does not support', async () => {
    const provider = create();
    for (const call of [
      provider.estimate(makeRequest(), undefined),
      provider.startJob(makeRequest()),
      provider.pollJob('x'),
      provider.cancelJob('x'),
      provider.getUsage('x'),
    ]) {
      expect(await failureOf(call)).toBe('CAPABILITY_UNAVAILABLE');
    }
  });
});
