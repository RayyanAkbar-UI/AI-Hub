import { ModelDescriptorSchema, orderSteps, WORKFLOW_LIMITS } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import { describe, expect, it } from 'vitest';
import { parseRoute, routeHref } from '../src/route.ts';
import {
  draftOf,
  exampleDraft,
  faultsOf,
  faultText,
  newDraft,
  newPart,
  newStep,
  STEP_KINDS,
  workflowOf,
  type DraftStep,
  type WorkflowDraft,
} from '../src/workflow-draft.ts';

const models = ['a', 'b', 'c'].map((name) =>
  ModelDescriptorSchema.parse({
    id: `mock-model-${name}`,
    provider: 'Mock',
    displayName: `Mock Model ${name}`,
    mode: 'mock',
    capabilities: ['text'],
    contextLimitTokens: 1_000,
    maxOutputTokens: 100,
    priceVersion: 'mock',
    enabled: name !== 'c',
    unavailableReason: name === 'c' ? 'not_verified' : null,
  }),
);
const NOW = '2026-12-26T00:00:00.000Z';
const t = createTranslator('id');

const step = (title: string, change: Partial<DraftStep> = {}): DraftStep => ({
  ...newStep(models),
  title,
  prompt: [newPart({ type: 'text', text: 'Tulis' })],
  ...change,
});
const draft = (...steps: DraftStep[]): WorkflowDraft => ({
  ...newDraft(models),
  title: 'Uji',
  steps,
});
const codes = (value: WorkflowDraft): string[] =>
  faultsOf(value, models).map(({ fault }) => fault.code);

describe('a workflow draft', () => {
  it.each(['id', 'en'] as const)('stores the prepared example in %s', (locale) => {
    const example = exampleDraft(createTranslator(locale), models);
    expect(faultsOf(example, models)).toEqual([]);
    const workflow = workflowOf(example, NOW);
    expect(workflow?.steps.map(({ kind }) => kind)).toEqual(['task', 'task', 'approval', 'task']);
  });

  it.each(STEP_KINDS)('keeps every choice of a step of the kind %s', (kind) => {
    const source = step('Sumber');
    const workflow = workflowOf(
      draft(
        source,
        step('Langkah', {
          kind,
          dependsOn: [source.id],
          reviewModelId: 'mock-model-b',
          format: 'pdf',
          prompt: [
            newPart({ type: 'text', text: ' Tulis ' }),
            newPart({ type: 'input' }),
            newPart({ type: 'step_result', stepId: source.id }),
          ],
        }),
      ),
      NOW,
    );
    if (!workflow) throw new Error('The draft was refused');
    const again = workflowOf(draftOf(workflow, models), workflow.updatedAt);
    expect(again).toEqual(workflow);
    expect(draftOf(workflow, models).basedOn).toBe(NOW);
  });

  it('leaves out empty texts, and refuses a step without any', () => {
    const empty = newPart({ type: 'text', text: '  ' });
    const text = newPart({ type: 'text', text: 'Tulis' });
    const workflow = workflowOf(draft(step('A', { prompt: [empty, text] })), NOW);
    expect(workflow?.steps[0]).toMatchObject({ prompt: [{ type: 'text', text: 'Tulis' }] });
    expect(codes(draft(step('A', { prompt: [empty] })))).toEqual(['text']);
  });

  it('names what is missing', () => {
    expect(codes(newDraft(models))).toEqual(['name', 'stepTitle', 'text']);
    const long = 'x'.repeat(WORKFLOW_LIMITS.promptChars);
    expect(
      codes(
        draft(
          step('A', {
            prompt: [
              newPart({ type: 'text', text: long }),
              newPart({ type: 'text', text: 'x' }),
              newPart({ type: 'step_result', stepId: null }),
            ],
          }),
        ),
      ),
    ).toEqual(['long', 'choose']);
  });

  it('names a circle by its steps, and only those', () => {
    const [a, b, c, later] = [step('A'), step('B'), step('C'), step('D')];
    const value = draft(
      { ...a, dependsOn: [c.id] },
      { ...b, dependsOn: [a.id] },
      { ...c, dependsOn: [b.id] },
      { ...later, dependsOn: [c.id] },
    );
    const faults = faultsOf(value, models);
    expect(faults).toEqual([{ stepId: null, fault: { code: 'circle', numbers: [1, 3, 2] } }]);
    expect(faultText(t, faults[0]?.fault ?? { code: 'other' })).toContain('1 → 3 → 2');
    expect(workflowOf(value, NOW)).toBeNull();
  });

  it('finds a circle beside a removed step', () => {
    const [a, b] = [step('A'), step('B')];
    const value = draft(
      { ...a, dependsOn: [b.id, crypto.randomUUID()] },
      { ...b, dependsOn: [a.id] },
    );
    expect(codes(value)).toEqual(['circle', 'missing']);
  });

  it('refuses results that nobody can use', () => {
    const [compared, stop, ask] = [
      step('A', { kind: 'compare' }),
      step('B', { kind: 'approval' }),
      step('C'),
    ];
    const using = (source: DraftStep, dependsOn: string[]): DraftStep =>
      step('D', {
        dependsOn,
        prompt: [
          newPart({ type: 'text', text: 'Tulis' }),
          newPart({ type: 'step_result', stepId: source.id }),
        ],
      });
    expect(codes(draft(compared, using(compared, [compared.id])))).toEqual(['noResult']);
    expect(codes(draft(stop, using(stop, [stop.id])))).toEqual(['noResult']);
    expect(faultsOf(draft(ask, using(ask, [])), models)[0]?.fault).toEqual({
      code: 'notWaited',
      number: 1,
    });
    expect(codes(draft(using(ask, [])))).toEqual(['missing']);
  });

  it('refuses models that cannot do the step', () => {
    expect(codes(draft(step('A', { modelId: 'mock-model-c' })))).toEqual(['model']);
    expect(codes(draft(step('A', { modelId: 'gone' })))).toEqual(['model']);
    expect(codes(draft(step('A', { reviewModelId: 'mock-model-a' })))).toEqual(['review']);
    expect(codes(draft(step('A', { kind: 'compare', secondId: 'mock-model-a' })))).toEqual([
      'same',
    ]);
    // One model may do every stage of a council, and an unused choice does not matter.
    expect(codes(draft(step('A', { kind: 'council', secondId: 'mock-model-a' })))).toEqual([]);
    expect(codes(draft(step('A', { kind: 'create', reviewModelId: 'mock-model-a' })))).toEqual([]);
  });

  it('says so if the contract refuses something else', () => {
    const steps = Array.from({ length: WORKFLOW_LIMITS.steps + 1 }, (_, i) => step(`L${i}`));
    expect(codes(draft(...steps))).toEqual(['other']);
  });

  it('runs steps by what they wait for, not by their place', () => {
    const last = step('Kedua');
    const first = step('Pertama');
    const workflow = workflowOf(draft({ ...last, dependsOn: [first.id] }, first), NOW);
    expect(orderSteps(workflow?.steps ?? [])?.map(({ title }) => title)).toEqual([
      'Pertama',
      'Kedua',
    ]);
  });
});

describe('addresses of workflows', () => {
  const id = '10000000-0000-4000-8000-000000000001';
  it.each(['', '/new', '/example', `/edit/${id}`, `/start/${id}`, `/run/${id}`])(
    'reads and writes #workflows%s',
    (path) => {
      const route = parseRoute(`#workflows${path}`);
      expect(route.view).toBe('workflows');
      expect(routeHref(route)).toBe(`#workflows${path}`);
    },
  );

  it('shows the list for an incomplete or unknown address', () => {
    for (const path of ['/edit', '/run', '/constructor', '/x/y']) {
      expect(routeHref(parseRoute(`#workflows${path}`))).toBe('#workflows');
    }
  });
});
