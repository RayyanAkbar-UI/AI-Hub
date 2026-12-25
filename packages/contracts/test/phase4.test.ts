import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  AccountExportSchema,
  InstructionListSchema,
  LibrarySchema,
  LocalStateSchema,
  MAX_INSTRUCTIONS,
  MAX_SELECTION_CHARS,
  ModelDescriptorSchema,
  ModelSuggestionSchema,
  orderSteps,
  SelectionHandoffSchema,
  simulatedCredits,
  TaskRequestSchema,
  WORKFLOW_LIMITS,
  WorkflowRunSchema,
  WorkflowSchema,
  type TaskRequest,
  type WorkflowRun,
  type WorkflowStep,
} from '../src/index.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-12-25T14:00:00.000Z';
const credits = (amount: number) => ({
  kind: 'simulated' as const,
  simulatedCredits: simulatedCredits(amount),
});
const accepts = (schema: z.ZodType, value: unknown): boolean => schema.safeParse(value).success;

const request: TaskRequest = {
  clientRequestId: uuid(1),
  modelId: 'a',
  mode: 'mock',
  taskType: 'ask',
  prompt: 'Halo',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: credits(5),
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'auto' },
};

describe('a request of 2.7.0', () => {
  const fits = (change: object): boolean => accepts(TaskRequestSchema, { ...request, ...change });

  it('has a review only for a question, by another model', () => {
    expect(fits({ reviewModelId: 'b' })).toBe(true);
    expect(fits({ reviewModelId: 'a' })).toBe(false);
    expect(fits({ reviewModelId: 'b', taskType: 'council' })).toBe(false);
  });

  it('is temporary only without anything that is stored', () => {
    const temporary = { isTemporary: true };
    for (const taskType of ['ask', 'compare', 'council']) {
      expect(fits({ ...temporary, taskType })).toBe(true);
    }
    for (const change of [
      { taskType: 'create' },
      { memoryScope: 'project' },
      { attachmentIds: [uuid(2)] },
      { projectId: uuid(2) },
      { instructionId: uuid(2) },
      { isTemporary: false },
    ]) {
      expect(fits({ ...temporary, ...change })).toBe(false);
    }
  });
});

describe('a suggestion', () => {
  it('names a model with its cost, or the reason why there is none', () => {
    const some = {
      preference: 'economy',
      modelId: 'a',
      reason: 'lowest_cost',
      answerCharge: credits(2),
      capableModels: 3,
    };
    const none = { ...some, modelId: null, reason: 'none_in_tier', answerCharge: null };
    expect(accepts(ModelSuggestionSchema, some)).toBe(true);
    expect(accepts(ModelSuggestionSchema, none)).toBe(true);
    expect(accepts(ModelSuggestionSchema, { ...none, modelId: 'a' })).toBe(false);
    expect(accepts(ModelSuggestionSchema, { ...some, answerCharge: null })).toBe(false);
    expect(accepts(ModelSuggestionSchema, { ...some, reason: 'none_capable' })).toBe(false);
  });

  it('never mixes credits of the demo with money', () => {
    const model = {
      id: 'a',
      provider: 'Tiruan',
      displayName: 'A',
      mode: 'mock',
      capabilities: ['text'],
      contextLimitTokens: 1,
      maxOutputTokens: 1,
      priceVersion: 'x',
      enabled: true,
      unavailableReason: null,
    };
    expect(accepts(ModelDescriptorSchema, model)).toBe(true);
    const priced = { ...model, tier: 'economy', answerCharge: credits(2) };
    expect(accepts(ModelDescriptorSchema, priced)).toBe(true);
    expect(accepts(ModelDescriptorSchema, { ...priced, mode: 'local' })).toBe(false);
  });
});

describe('instructions', () => {
  const item = (n: number, isDefault = false) => ({
    id: uuid(n),
    title: 'Gaya',
    text: 'Jawab singkat.',
    isDefault,
    createdAt: at,
    updatedAt: at,
  });

  it('have one default at most, and a limit', () => {
    const many = Array.from({ length: MAX_INSTRUCTIONS }, (_, index) => item(index));
    expect(accepts(InstructionListSchema, many)).toBe(true);
    expect(accepts(InstructionListSchema, [...many, item(99)])).toBe(false);
    expect(accepts(InstructionListSchema, [item(1, true), item(2)])).toBe(true);
    expect(accepts(InstructionListSchema, [item(1, true), item(2, true)])).toBe(false);
  });
});

const task = (n: number, change: object = {}) =>
  ({
    id: uuid(n),
    title: `Langkah ${n}`,
    kind: 'task',
    dependsOn: [],
    taskType: 'ask',
    modelId: 'a',
    prompt: [{ type: 'text', text: 'Ringkas' }, { type: 'input' }],
    ...change,
  }) as WorkflowStep;
const approval = (n: number, dependsOn: string[]) =>
  ({ id: uuid(n), title: 'Periksa', kind: 'approval', dependsOn }) as WorkflowStep;
const uses = (n: number) => ({
  dependsOn: [uuid(n)],
  prompt: [{ type: 'step_result', stepId: uuid(n) }],
});
const workflow = (steps: readonly WorkflowStep[]) => ({
  id: uuid(100),
  title: 'Laporan mingguan',
  steps,
  createdAt: at,
  updatedAt: at,
});
const isWorkflow = (...steps: WorkflowStep[]): boolean => accepts(WorkflowSchema, workflow(steps));

describe('a workflow', () => {
  it('has steps that can use each other, in a fixed order', () => {
    const steps = [task(3, uses(1)), approval(2, [uuid(3)]), task(1), task(4)];
    expect(isWorkflow(...steps)).toBe(true);
    const order = orderSteps(steps)?.map(({ id }) => id);
    expect(order).toEqual([uuid(1), uuid(3), uuid(2), uuid(4)]);
  });

  it('refuses steps that wait for each other, themselves or nothing that exists', () => {
    expect(isWorkflow(task(1, { dependsOn: [uuid(2)] }), task(2, { dependsOn: [uuid(1)] }))).toBe(
      false,
    );
    expect(isWorkflow(task(1, { dependsOn: [uuid(1)] }))).toBe(false);
    expect(isWorkflow(task(1, { dependsOn: [uuid(9)] }))).toBe(false);
    expect(isWorkflow(task(1), task(2, { dependsOn: [uuid(1), uuid(1)] }))).toBe(false);
    expect(isWorkflow(task(1), task(1))).toBe(false);
    expect(isWorkflow()).toBe(false);
  });

  it('uses only one clear result of a step it waits for', () => {
    expect(isWorkflow(task(1), task(2, { ...uses(1), dependsOn: [] }))).toBe(false);
    const comparison = task(1, { taskType: 'compare', additionalModelIds: ['b'] });
    expect(isWorkflow(comparison)).toBe(true);
    expect(isWorkflow(comparison, task(2, uses(1)))).toBe(false);
    expect(isWorkflow(approval(1, []), task(2, uses(1)))).toBe(false);
  });

  it('follows the rules of a request for models, review and format', () => {
    expect(isWorkflow(task(1, { reviewModelId: 'b' }))).toBe(true);
    expect(isWorkflow(task(1, { taskType: 'create', outputFormat: 'pdf' }))).toBe(true);
    for (const change of [
      { reviewModelId: 'a' },
      { additionalModelIds: ['b'] },
      { outputFormat: 'pdf' },
      { taskType: 'compare' },
      { taskType: 'compare', additionalModelIds: ['a'] },
      { taskType: 'agent' },
      { prompt: [] },
      { prompt: [{ type: 'text', text: 'x'.repeat(WORKFLOW_LIMITS.promptChars + 1) }] },
    ]) {
      expect(isWorkflow(task(1, change))).toBe(false);
    }
  });

  it('has at most ten steps', () => {
    const steps = Array.from({ length: WORKFLOW_LIMITS.steps }, (_, index) => task(index));
    expect(isWorkflow(...steps)).toBe(true);
    expect(isWorkflow(...steps, task(50))).toBe(false);
  });
});

describe('a run of a workflow', () => {
  const step = (n: number): WorkflowRun['steps'][number] => ({
    stepId: uuid(n),
    status: 'pending',
    request: null,
    runId: null,
    messageId: null,
    charge: null,
    errorCode: null,
  });
  const run = {
    id: uuid(200),
    workflow: workflow([task(1), task(2)]),
    input: '',
    conversationId: null,
    status: 'running',
    steps: [step(1), step(2)],
    maxCharge: credits(10),
    revision: 1,
    createdAt: at,
    updatedAt: at,
    finishedAt: null,
  };
  const fits = (change: object): boolean => accepts(WorkflowRunSchema, { ...run, ...change });

  it('has every step once, in order', () => {
    expect(fits({})).toBe(true);
    expect(fits({ steps: [step(1)] })).toBe(false);
    expect(fits({ steps: [step(2), step(1)] })).toBe(false);
  });

  it('has an end exactly when it is finished', () => {
    expect(fits({ status: 'completed' })).toBe(false);
    expect(fits({ status: 'completed', finishedAt: at })).toBe(true);
    expect(fits({ status: 'waiting_approval', finishedAt: at })).toBe(false);
  });

  it('never mixes credits of the demo with money', () => {
    const money = { kind: 'real', currency: 'IDR', amountMicroIdr: 1 };
    const paid = { ...step(1), request };
    expect(fits({ steps: [paid, step(2)] })).toBe(true);
    expect(fits({ steps: [{ ...paid, charge: money }, step(2)] })).toBe(false);
    expect(fits({ steps: [paid, step(2)], maxCharge: money })).toBe(false);
  });
});

describe('a selection from the extension', () => {
  const handoff = { kind: 'aihub.selection', version: 1, id: uuid(1), text: 'Teks', source: null };
  const fits = (change: object): boolean =>
    accepts(SelectionHandoffSchema, { ...handoff, ...change });
  const from = (url: string) => ({ source: { title: 'Contoh', url } });

  it('has some text, a limit, and nothing else', () => {
    expect(fits({})).toBe(true);
    expect(fits({ text: '  ' })).toBe(false);
    expect(fits({ text: 'x'.repeat(MAX_SELECTION_CHARS + 1) })).toBe(false);
    expect(fits({ start: true })).toBe(false);
  });

  it('names a web page without query and fragment', () => {
    expect(fits(from('https://contoh.test/halaman'))).toBe(true);
    for (const url of [
      'https://contoh.test/?token=1',
      'https://contoh.test/#bagian',
      'file:///rahasia.txt',
      'javascript:alert(1)',
    ]) {
      expect(fits(from(url))).toBe(false);
    }
  });
});

describe('data from before 2.7.0', () => {
  it('is read with empty lists', () => {
    const state = LocalStateSchema.parse({
      schemaVersion: 2,
      epoch: uuid(1),
      origin: 'new',
      projects: [],
      conversations: [],
      messages: [],
      draft: { text: '', taskType: 'ask', modelId: null, editId: uuid(2) },
      simulatedCreditBalance: 100,
    });
    expect(state).toMatchObject({ instructions: [], workflows: [], workflowRuns: [] });
    const library = LibrarySchema.parse({
      projects: [],
      notes: [],
      files: [],
      artifacts: [],
      memoryConsents: [],
      memoryRevision: 0,
      storedBytes: 0,
      maxStoredBytes: 1,
    });
    expect(library.instructions).toEqual([]);
    expect(AccountExportSchema.shape.instructions.parse(undefined)).toEqual([]);
  });
});
