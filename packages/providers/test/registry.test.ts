import {
  AiHubError,
  microIdr,
  simulatedCredits,
  type ModelDescriptor,
  type RunMode,
} from '@ai-hub/contracts';
import { MOCK_PRICE_VERSION } from '@ai-hub/fixtures';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  createFail,
  createMockProvider,
  createModelRegistry,
  LOCAL_ANSWER_PRICE,
  type ModelNeeds,
  type ModelProvider,
  type ModelRegistryOptions,
  type ModelSource,
} from '../src/index.ts';

const mock = createMockProvider({ pause: async () => undefined });
const mockSource: ModelSource = {
  name: 'AI Hub Mock',
  mode: 'mock',
  provider: mock,
  hasFixedList: true,
};

const makeModel = (changes: Partial<ModelDescriptor> = {}): ModelDescriptor => ({
  id: 'contoh:1b',
  provider: 'Contoh',
  displayName: 'contoh:1b',
  mode: 'local',
  capabilities: ['text'],
  contextLimitTokens: 4_096,
  maxOutputTokens: 1_024,
  priceVersion: LOCAL_ANSWER_PRICE.priceVersion,
  enabled: true,
  unavailableReason: null,
  ...changes,
});

const sourceOf = (
  models: readonly ModelDescriptor[] | (() => Promise<readonly ModelDescriptor[]>),
  changes: Partial<ModelSource> = {},
) => {
  const listModels = vi.fn(typeof models === 'function' ? models : async () => models);
  const stream = vi.fn<ModelProvider['stream']>((...args) => mock.stream(...args));
  const source: ModelSource = {
    name: 'Contoh',
    mode: 'local',
    provider: { ...mock, listModels, stream },
    ...changes,
  };
  return { ...source, listModels, stream };
};

const both = { modes: ['mock', 'local'] } as const satisfies Partial<ModelRegistryOptions>;
const needs = (changes: Partial<ModelNeeds> = {}): ModelNeeds => ({
  mode: 'local',
  modelIds: ['contoh:1b'],
  capabilities: ['text'],
  maxOutputTokens: 100,
  ...changes,
});
const failureOf = async (promise: Promise<unknown>) => {
  const error: unknown = await promise.catch((reason: unknown) => reason);
  if (!(error instanceof AiHubError)) return undefined;
  return { code: error.data.code, ...error.data.details };
};

describe('the model registry', () => {
  it('has only mock mode switched on, and asks nobody else', async () => {
    const local = sourceOf([makeModel()]);
    const registry = createModelRegistry({ sources: [mockSource, local] });
    const { models, sources } = await registry.read();
    expect(models.map(({ id, enabled }) => [id, enabled])).toEqual([
      ['mock-model-a', true],
      ['mock-model-b', true],
      ['mock-model-c', true],
      ['mock-model-d', true],
    ]);
    expect(sources).toEqual([
      { name: 'AI Hub Mock', mode: 'mock', unavailableReason: null },
      { name: 'Contoh', mode: 'local', unavailableReason: 'mode_disabled' },
    ]);
    expect(await failureOf(registry.select(needs()))).toEqual({ code: 'MODE_DISABLED' });
    expect(local.listModels).not.toHaveBeenCalled();
  });

  it('never switches live mode on, whatever it is told', async () => {
    const live = sourceOf([makeModel({ mode: 'live', priceVersion: 'x' })], { mode: 'live' });
    const registry = createModelRegistry({
      sources: [live],
      modes: ['live'] as readonly RunMode[] as readonly 'mock'[],
      prices: [{ priceVersion: 'x', chargeOf: () => LOCAL_ANSWER_PRICE.charge }],
    });
    expect((await registry.read()).sources[0]?.unavailableReason).toBe('mode_disabled');
    expect(await failureOf(registry.select(needs({ mode: 'live' })))).toEqual({
      code: 'MODE_DISABLED',
    });
    expect(live.listModels).not.toHaveBeenCalled();
  });

  it('shows the known models of a mode that is switched off', async () => {
    const registry = createModelRegistry({ sources: [mockSource], modes: ['local'] });
    const { models } = await registry.read();
    expect(models).toHaveLength(4);
    for (const model of models) {
      expect(model).toMatchObject({ enabled: false, unavailableReason: 'mode_disabled' });
    }
  });

  it.each([
    ['no price version', { priceVersion: null }],
    ['an unknown price version', { priceVersion: 'unknown' }],
    ['a price in demo credits', { priceVersion: MOCK_PRICE_VERSION }],
  ])('switches off a local model with %s, because unknown is not free', async (_name, changes) => {
    const registry = createModelRegistry({ sources: [sourceOf([makeModel(changes)])], ...both });
    expect((await registry.read()).models).toMatchObject([
      { enabled: false, unavailableReason: 'missing_price' },
    ]);
    expect(await failureOf(registry.select(needs()))).toEqual({
      code: 'CAPABILITY_UNAVAILABLE',
      reason: 'missing_price',
    });
  });

  it('shows the price that it charges, whatever a source says', async () => {
    const claimed = { kind: 'simulated', simulatedCredits: simulatedCredits(1) } as const;
    const models = (await mock.listModels()).map((model) => ({ ...model, answerCharge: claimed }));
    const source: ModelSource = {
      ...mockSource,
      provider: { ...mock, listModels: async () => models },
    };
    const registry = createModelRegistry({ sources: [source] });
    const { models: shown } = await registry.read();
    expect(shown.map(({ answerCharge }) => answerCharge)).toMatchObject(
      [5, 5, 2, 12].map((credits) => ({ simulatedCredits: credits })),
    );
    for (const { id, answerCharge } of shown) {
      const selection = await registry.select(needs({ mode: 'mock', modelIds: [id] }));
      expect(selection.priceOf(id).charge).toEqual(answerCharge);
    }
  });

  it('switches off a simulated model that the price list does not name', async () => {
    const [model] = await mock.listModels();
    const listModels = async () => (model ? [{ ...model, id: 'mock-model-x' }] : []);
    const source: ModelSource = { ...mockSource, provider: { ...mock, listModels } };
    const { models } = await createModelRegistry({ sources: [source] }).read();
    expect(models).toMatchObject([{ enabled: false, unavailableReason: 'missing_price' }]);
    expect(models[0]).not.toHaveProperty('answerCharge');
  });

  it.each([
    ['CAPABILITY_UNAVAILABLE', 'not_installed'],
    ['PROVIDER_TIMEOUT', 'not_verified'],
  ] as const)('goes on without a source that fails with %s', async (code, reason) => {
    const fail = createFail(() => crypto.randomUUID());
    const broken = sourceOf(async () => {
      throw fail(code, 'x');
    });
    const registry = createModelRegistry({ sources: [mockSource, broken], ...both });
    const { models, sources } = await registry.read();
    expect(models).toHaveLength(4);
    expect(sources[1]?.unavailableReason).toBe(reason);
    expect(await failureOf(registry.select(needs()))).toEqual({ code: 'CAPABILITY_UNAVAILABLE' });
  });

  it.each([
    ['another mode', [makeModel({ mode: 'mock' })]],
    ['an invalid model', [makeModel(), makeModel({ capabilities: [] })]],
  ])('trusts nothing from a source that lists %s', async (_name, models) => {
    const registry = createModelRegistry({ sources: [sourceOf(models)], ...both });
    expect(await registry.read()).toEqual({
      models: [],
      sources: [{ name: 'Contoh', mode: 'local', unavailableReason: 'not_verified' }],
    });
  });

  it('switches off two models of one name in the same mode', async () => {
    const sources = [sourceOf([makeModel()]), sourceOf([makeModel()])];
    const registry = createModelRegistry({ sources, ...both });
    expect(await failureOf(registry.select(needs()))).toEqual({
      code: 'CAPABILITY_UNAVAILABLE',
      reason: 'not_verified',
    });
  });

  it('tells a local model apart from a mock model of the same name', async () => {
    const local = sourceOf([makeModel({ id: 'mock-model-a' })]);
    const registry = createModelRegistry({ sources: [mockSource, local], ...both });
    const modelIds = ['mock-model-a'];
    const mocked = await registry.select(needs({ mode: 'mock', modelIds }));
    expect(mocked.priceOf('mock-model-a').charge).toEqual({
      kind: 'simulated',
      simulatedCredits: simulatedCredits(5),
    });
    const real = await registry.select(needs({ modelIds }));
    expect(real.priceOf('mock-model-a').charge).toEqual({
      kind: 'real',
      currency: 'IDR',
      amountMicroIdr: microIdr(0),
    });
  });

  it.each([
    [{ modelIds: ['contoh:1b', 'lain:1b'] }, { code: 'CAPABILITY_UNAVAILABLE' }],
    [{ mode: 'mock' }, { code: 'CAPABILITY_UNAVAILABLE' }],
    [
      { capabilities: ['text', 'search'] },
      { code: 'CAPABILITY_UNAVAILABLE', capability: 'search' },
    ],
    [{ maxOutputTokens: 1_025 }, { code: 'INVALID_INPUT' }],
  ] as const)('refuses %j', async (changes, expected) => {
    const registry = createModelRegistry({ sources: [sourceOf([makeModel()])], ...both });
    expect(await failureOf(registry.select(needs(changes)))).toEqual(expected);
  });

  it('only ever calls the model that was chosen', async () => {
    const [first, second] = [sourceOf([makeModel()]), sourceOf([makeModel({ id: 'lain:1b' })])];
    const registry = createModelRegistry({ sources: [first, second], ...both });
    const selection = await registry.select(needs());
    const { signal } = new AbortController();
    selection.provider.stream({ modelId: 'contoh:1b' } as never, signal);
    expect(first.stream).toHaveBeenCalledOnce();
    expect(() => selection.provider.stream({ modelId: 'lain:1b' } as never, signal)).toThrow(
      'CAPABILITY_UNAVAILABLE',
    );
    expect(() => selection.priceOf('lain:1b')).toThrow('CAPABILITY_UNAVAILABLE');
    expect(second.stream).not.toHaveBeenCalled();
  });

  it('describes a file only with the chosen model, and only if it can', async () => {
    const call = { locale: 'id', stage: null } as const;
    const { signal } = new AbortController();
    const describeWith = async (provider: ModelProvider, modelId: string) => {
      const source = { ...sourceOf([makeModel()]), provider };
      const registry = createModelRegistry({ sources: [source], ...both });
      const { provider: selected } = await registry.select(needs());
      return selected.describeDocument?.({ modelId } as never, 'pdf', signal, call);
    };
    const able = {
      ...mock,
      listModels: async () => [makeModel()],
      describeDocument: async () => 'plan',
    };
    const { describeDocument: _able, ...unable } = able;
    expect(await describeWith(able, 'contoh:1b')).toBe('plan');
    for (const [provider, modelId] of [
      [able, 'lain:1b'],
      [unable, 'contoh:1b'],
    ] as const) {
      await expect(describeWith(provider, modelId)).rejects.toMatchObject({
        data: { code: 'CAPABILITY_UNAVAILABLE' },
      });
    }
  });
});

/* Local mode needs Rayyan's decision on ADR-012. Until then, no part of the app may create it. */
it('is the only package that knows the Ollama adapter', () => {
  const root = new URL('../../../', import.meta.url);
  const users = ['packages', 'apps'].flatMap((folder) =>
    readdirSync(new URL(folder, root), { recursive: true, encoding: 'utf8' })
      .filter((name) => /^[^/\\]+[/\\]src[/\\].*\.tsx?$/.test(name))
      .filter((name) =>
        /providers\/ollama|ollama-provider/.test(
          readFileSync(new URL(`${folder}/${name.replaceAll('\\', '/')}`, root), 'utf8'),
        ),
      ),
  );
  expect(users).toEqual([]);
});
