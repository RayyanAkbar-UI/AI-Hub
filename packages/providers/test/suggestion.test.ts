import {
  microIdr,
  ModelSuggestionSchema,
  simulatedCredits,
  type Capability,
  type ModelDescriptor,
  type ModelTier,
  type RoutePreference,
} from '@ai-hub/contracts';
import { mockModels } from '@ai-hub/fixtures';
import { describe, expect, it } from 'vitest';
import { suggestModel } from '../src/index.ts';

const credits = (amount: number) =>
  ({ kind: 'simulated', simulatedCredits: simulatedCredits(amount) }) as const;

const model = (
  id: string,
  tier: ModelTier,
  cost: number,
  changes: Partial<ModelDescriptor> = {},
): ModelDescriptor => ({
  id,
  provider: 'Contoh',
  displayName: id,
  mode: 'mock',
  capabilities: ['text'],
  contextLimitTokens: 4_096,
  maxOutputTokens: 1_000,
  priceVersion: 'x',
  tier,
  answerCharge: credits(cost),
  enabled: true,
  unavailableReason: null,
  ...changes,
});
const without = (field: 'tier' | 'answerCharge', from: ModelDescriptor): ModelDescriptor => {
  const { [field]: _left, ...rest } = from;
  return rest;
};
const OFF = { enabled: false, unavailableReason: 'not_verified' } as const;

const suggest = (
  models: readonly ModelDescriptor[],
  preference: RoutePreference,
  capabilities: readonly Capability[] = ['text'],
  maxOutputTokens = 100,
) =>
  ModelSuggestionSchema.parse(
    suggestModel(models, preference, { mode: 'mock', capabilities, maxOutputTokens }),
  );

const orders = <T>(items: readonly T[]): readonly (readonly T[])[] =>
  items.length < 2
    ? [items]
    : items.flatMap((item, index) =>
        orders(items.toSpliced(index, 1)).map((rest) => [item, ...rest]),
      );

describe('the suggested model', () => {
  it.each([
    ['economy', 'mock-model-c', 'lowest_cost', 2],
    ['balanced', 'mock-model-a', 'lowest_cost_in_tier', 5],
    ['frontier', 'mock-model-d', 'lowest_cost_in_tier', 12],
  ] as const)('for %s is %s', (preference, modelId, reason, cost) => {
    expect(suggest(mockModels, preference)).toEqual({
      preference,
      modelId,
      reason,
      answerCharge: credits(cost),
      capableModels: 4,
    });
  });

  it('is the cheapest of every tier for economy, and of its own tier for the others', () => {
    const models = [
      model('e', 'economy', 9),
      model('b2', 'balanced', 8),
      model('b1', 'balanced', 3),
      model('f2', 'frontier', 7),
      model('f1', 'frontier', 2),
    ];
    expect(suggest(models, 'economy').modelId).toBe('f1');
    expect(suggest(models, 'balanced').modelId).toBe('b1');
    expect(suggest(models, 'frontier').modelId).toBe('f1');
  });

  it('is the same for any order of the list, also with equal costs', () => {
    const models = [
      model('b', 'balanced', 5),
      // Before "a" in this order, though most languages would sort it after.
      model('Z', 'balanced', 5),
      model('a', 'balanced', 5),
      model('cheap', 'economy', 5),
    ];
    for (const order of orders(models)) {
      expect(suggest(order, 'economy').modelId).toBe('Z');
      expect(suggest(order, 'balanced').modelId).toBe('Z');
    }
  });

  it.each([
    ['is switched off', model('x', 'frontier', 1, OFF)],
    ['has no tier', without('tier', model('x', 'frontier', 1))],
    ['has no price', without('answerCharge', model('x', 'frontier', 1))],
    ['lacks an ability', model('x', 'frontier', 1, { capabilities: ['code'] })],
    ['gives too short an answer', model('x', 'frontier', 1, { maxOutputTokens: 99 })],
    [
      'belongs to another mode',
      model('x', 'frontier', 1, {
        mode: 'local',
        answerCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(0) },
      }),
    ],
  ])('is never one that %s', (_name, broken) => {
    const other = model('y', 'balanced', 50);
    // Neither a weaker nor a more expensive one takes its place.
    expect(suggest([broken, other], 'frontier')).toEqual({
      preference: 'frontier',
      modelId: null,
      reason: 'none_in_tier',
      answerCharge: null,
      capableModels: 1,
    });
    expect(suggest([broken, other], 'economy')).toMatchObject({ modelId: 'y', capableModels: 1 });
    for (const preference of ['economy', 'balanced', 'frontier'] as const) {
      expect(suggest([broken], preference)).toMatchObject({
        modelId: null,
        reason: 'none_capable',
        capableModels: 0,
      });
    }
  });

  it('needs every ability of the task', () => {
    const models = [
      model('text', 'balanced', 1),
      model('search', 'balanced', 9, { capabilities: ['text', 'search'] }),
    ];
    expect(suggest(models, 'economy', ['text', 'search'])).toMatchObject({
      modelId: 'search',
      capableModels: 1,
    });
  });

  it('changes nothing in the list', () => {
    const models = Object.freeze([model('b', 'balanced', 2), model('a', 'balanced', 1)]);
    suggest(models, 'economy');
    expect(models.map(({ id }) => id)).toEqual(['b', 'a']);
  });
});
