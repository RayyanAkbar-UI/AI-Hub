import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  canTransitionJob,
  DEMO_ACTIONS,
  DEMO_STAGES,
  EstimateSchema,
  UsageSchema,
  idempotencyPayload,
  isTerminalJobStatus,
  JobSchema,
  JobStatusSchema,
  LanguagePreferenceSchema,
  LocalStateSchema,
  DraftSchema,
  microIdr,
  ModelDescriptorSchema,
  RunEventSchema,
  simulatedCredits,
  TaskRequestSchema,
  TimestampSchema,
  type ModelDescriptor,
  type TaskRequest,
} from '../src/index.ts';
import { contractJsonSchema } from '../src/json-schema.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-12-23T04:56:38.000Z';

const request: TaskRequest = {
  clientRequestId: uuid(1),
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt: 'Halo',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(5) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'auto' },
};

describe('contract baseline', () => {
  it('matches the committed JSON Schema (run pnpm contracts:write after an approved change)', () => {
    const committed: unknown = JSON.parse(
      readFileSync(new URL('../schema/contracts.v2.json', import.meta.url), 'utf8'),
    );
    expect(JSON.parse(JSON.stringify(contractJsonSchema()))).toEqual(committed);
  });

  it('leaves the frozen version 1 file as it was accepted at G0', () => {
    const frozen = readFileSync(
      new URL('../schema/contracts.v1.json', import.meta.url),
      'utf8',
    ).replaceAll('\r\n', '\n');
    expect(createHash('sha256').update(frozen).digest('hex')).toBe(
      '4fda18dd550006b8b9d072f245d52beaebe6da254aba3911f344daf19bc6f8fc',
    );
  });

  it('accepts UTC timestamps only', () => {
    expect(TimestampSchema.safeParse(at).success).toBe(true);
    expect(TimestampSchema.safeParse('2026-12-23T11:56:38+07:00').success).toBe(false);
  });
});

describe('TaskRequest', () => {
  it('accepts a valid mock request and rejects unknown fields', () => {
    expect(TaskRequestSchema.safeParse(request).success).toBe(true);
    expect(TaskRequestSchema.safeParse({ ...request, cost: 0 }).success).toBe(false);
  });

  it('rejects empty and oversized prompts', () => {
    expect(TaskRequestSchema.safeParse({ ...request, prompt: '   ' }).success).toBe(false);
    expect(TaskRequestSchema.safeParse({ ...request, prompt: 'a'.repeat(32_001) }).success).toBe(
      false,
    );
  });

  it('never lets simulated credits pay for a live or local task', () => {
    expect(TaskRequestSchema.safeParse({ ...request, mode: 'live' }).success).toBe(false);
    expect(TaskRequestSchema.safeParse({ ...request, mode: 'local' }).success).toBe(false);
    const maxCharge = { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(1) };
    expect(TaskRequestSchema.safeParse({ ...request, maxCharge }).success).toBe(false);
  });

  it('cannot switch approval off', () => {
    const toolPolicy = { allowedCapabilities: ['computer'], requireApproval: false };
    expect(TaskRequestSchema.safeParse({ ...request, toolPolicy }).success).toBe(false);
  });

  it('allows several models only for a comparison of different models or a council', () => {
    const accepts = (taskType: string, additionalModelIds: string[]) =>
      TaskRequestSchema.safeParse({ ...request, taskType, additionalModelIds }).success;
    expect(accepts('compare', ['mock-model-b'])).toBe(true);
    expect(accepts('compare', ['mock-model-a'])).toBe(false);
    expect(accepts('compare', ['b', 'b'])).toBe(false);
    expect(accepts('council', ['mock-model-a', 'mock-model-b'])).toBe(true);
    expect(accepts('council', ['a', 'b', 'c'])).toBe(false);
    expect(accepts('council', [])).toBe(false);
    expect(accepts('ask', ['mock-model-b'])).toBe(false);
  });

  it('allows an output format only for a task type that can produce it', () => {
    const accepts = (taskType: string, outputFormat: string) =>
      TaskRequestSchema.safeParse({ ...request, taskType, outputFormat }).success;
    expect(accepts('create', 'pdf')).toBe(true);
    expect(accepts('studio', 'video')).toBe(true);
    expect(accepts('create', 'video')).toBe(false);
    expect(accepts('studio', 'pdf')).toBe(false);
    expect(accepts('ask', 'pdf')).toBe(false);
  });

  it('allows a prepared demo task only in mock mode', () => {
    const accepts = (changes: object) =>
      TaskRequestSchema.safeParse({ ...request, demoSample: 'study_plan', ...changes }).success;
    const maxCharge = { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(1) };
    expect(accepts({})).toBe(true);
    expect(accepts({ demoSample: 'other' })).toBe(false);
    expect(accepts({ mode: 'local', maxCharge })).toBe(false);
  });

  it('needs the conversation of a question that is answered again', () => {
    const questionId = uuid(7);
    expect(TaskRequestSchema.safeParse({ ...request, questionId }).success).toBe(false);
    const conversationId = uuid(8);
    expect(TaskRequestSchema.safeParse({ ...request, questionId, conversationId }).success).toBe(
      true,
    );
  });

  it('accepts the place of a new question only within a conversation', () => {
    const accepts = (changes: object) =>
      TaskRequestSchema.safeParse({ ...request, ...changes }).success;
    const conversationId = uuid(8);
    expect(accepts({ conversationId, parentId: uuid(7) })).toBe(true);
    expect(accepts({ conversationId, parentId: null })).toBe(true);
    expect(accepts({ parentId: uuid(7) })).toBe(false);
    expect(accepts({ parentId: null })).toBe(false);
    expect(accepts({ conversationId, parentId: uuid(7), questionId: uuid(6) })).toBe(false);
    expect(accepts({ conversationId, parentId: null, questionId: uuid(6) })).toBe(false);
  });

  it('ignores interface language and key order for idempotency, but not the task itself', () => {
    const english = { ...request, language: { ...request.language, uiLocale: 'en' as const } };
    const reordered = Object.fromEntries(Object.entries(request).reverse()) as TaskRequest;
    expect(idempotencyPayload(english)).toBe(idempotencyPayload(request));
    expect(idempotencyPayload(reordered)).toBe(idempotencyPayload(request));
    expect(idempotencyPayload({ ...request, prompt: 'Hai' })).not.toBe(idempotencyPayload(request));
    expect(idempotencyPayload({ ...request, parentId: null })).not.toBe(
      idempotencyPayload(request),
    );
  });
});

describe('charge kinds', () => {
  const simulated = { kind: 'simulated', simulatedCredits: 5 };
  const real = { kind: 'real', currency: 'IDR', amountMicroIdr: 1_000_000 };
  const issuePaths = (result: { error?: { issues: { path: PropertyKey[] }[] } | undefined }) =>
    result.error?.issues.map(({ path }) => path.join('.')) ?? [];

  const estimate = (mode: string, total: object, items: readonly object[]) =>
    EstimateSchema.safeParse({
      estimateId: uuid(3),
      epoch: uuid(4),
      mode,
      priceVersion: 'v1',
      worstCaseCharge: total,
      expiresAt: at,
      limits: { maxOutputTokens: 1, maxSteps: 1, timeoutSeconds: 1 },
      featureFlags: [],
      breakdown: items.map((charge) => ({ item: 'tool', charge })),
      warnings: [],
    });
  const usage = (totalCharge: object, toolCharge: object | null) =>
    UsageSchema.safeParse({
      providerRequestId: null,
      reportedAt: at,
      inputTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      cachedInputTokens: null,
      toolCharge,
      totalCharge,
      priceVersion: 'v1',
      status: 'confirmed',
    });

  it('accepts estimates and usage of one kind', () => {
    expect(estimate('mock', simulated, [simulated, simulated]).success).toBe(true);
    expect(estimate('live', real, [real]).success).toBe(true);
    expect(estimate('mock', simulated, []).success).toBe(true);
    expect(usage(simulated, simulated).success).toBe(true);
    expect(usage(real, real).success).toBe(true);
    expect(usage(real, null).success).toBe(true);
  });

  it('rejects every breakdown item that differs from the estimate total', () => {
    expect(issuePaths(estimate('mock', simulated, [simulated, real, real]))).toEqual([
      'breakdown.1.charge',
      'breakdown.2.charge',
    ]);
    expect(issuePaths(estimate('live', real, [simulated]))).toEqual(['breakdown.0.charge']);
    expect(issuePaths(estimate('local', real, [real, simulated]))).toEqual(['breakdown.1.charge']);
  });

  it('rejects usage whose tool charge differs from the total', () => {
    expect(issuePaths(usage(simulated, real))).toEqual(['toolCharge']);
    expect(issuePaths(usage(real, simulated))).toEqual(['toolCharge']);
  });
});

describe('ModelDescriptor', () => {
  const live: ModelDescriptor = {
    id: 'example',
    provider: 'Example',
    displayName: 'Example',
    mode: 'live',
    capabilities: ['text'],
    contextLimitTokens: 1,
    maxOutputTokens: 1,
    priceVersion: null,
    enabled: false,
    unavailableReason: 'missing_price',
  };

  it('keeps a live model without a price disabled', () => {
    expect(ModelDescriptorSchema.safeParse(live).success).toBe(true);
    expect(
      ModelDescriptorSchema.safeParse({ ...live, enabled: true, unavailableReason: null }).success,
    ).toBe(false);
  });

  it('requires a reason when disabled', () => {
    expect(ModelDescriptorSchema.safeParse({ ...live, unavailableReason: null }).success).toBe(
      false,
    );
  });
});

describe('jobs and events', () => {
  it('never leaves a finished state', () => {
    for (const from of JobStatusSchema.options.filter(isTerminalJobStatus)) {
      for (const to of JobStatusSchema.options) expect(canTransitionJob(from, to)).toBe(false);
    }
    expect(canTransitionJob('waiting_approval', 'running')).toBe(true);
    expect(canTransitionJob('waiting_approval', 'completed')).toBe(false);
  });

  it('requires finishedAt exactly when a job is finished', () => {
    const job = {
      id: uuid(2),
      ownerId: null,
      type: 'ask',
      mode: 'mock',
      status: 'completed',
      createdAt: at,
      updatedAt: at,
      finishedAt: at,
      estimateId: uuid(3),
      epoch: uuid(4),
      resultRefs: [],
      cancelRequested: false,
    };
    expect(JobSchema.safeParse(job).success).toBe(true);
    expect(JobSchema.safeParse({ ...job, finishedAt: null }).success).toBe(false);
    expect(JobSchema.safeParse({ ...job, status: 'running' }).success).toBe(false);
  });

  it('validates the payload for each event kind', () => {
    const event = { runId: uuid(2), seq: 1, timestamp: at, kind: 'run.cancelled' };
    for (const reason of ['user', 'reset', 'deleted']) {
      expect(RunEventSchema.safeParse({ ...event, payload: { reason } }).success).toBe(true);
    }
    expect(RunEventSchema.safeParse({ ...event, payload: { text: 'x' } }).success).toBe(false);
    expect(
      RunEventSchema.safeParse({ ...event, seq: 0, payload: { reason: 'user' } }).success,
    ).toBe(false);
  });
});

describe('demo codes', () => {
  it('are valid in the events that carry them', () => {
    const event = { runId: uuid(2), seq: 1, timestamp: at };
    const toolCallId = uuid(9);
    for (const stage of DEMO_STAGES) {
      const payload = { toolCallId, stage, completedSteps: null, totalSteps: null };
      expect(RunEventSchema.safeParse({ ...event, kind: 'tool.progress', payload }).success).toBe(
        true,
      );
    }
    for (const actionCode of DEMO_ACTIONS) {
      const payload = {
        toolCallId,
        action: 'x',
        actionCode,
        destination: null,
        worstCaseCharge: null,
        expiresAt: at,
      };
      const kind = 'tool.approval_required';
      expect(RunEventSchema.safeParse({ ...event, kind, payload }).success).toBe(true);
    }
  });
});

describe('preferences and state', () => {
  it('defaults to Indonesian with an automatic response language', () => {
    expect(LanguagePreferenceSchema.parse({})).toEqual({
      uiLocale: 'id',
      responseLanguage: 'auto',
    });
  });

  it('requires an edit ID in a draft and lets it carry nothing else', () => {
    const draft = { text: 'Halo', taskType: 'ask', modelId: null, editId: uuid(5) };
    expect(DraftSchema.safeParse(draft).success).toBe(true);
    expect(DraftSchema.safeParse({ ...draft, editId: undefined }).success).toBe(false);
    expect(DraftSchema.safeParse({ ...draft, simulatedCreditBalance: 1 }).success).toBe(false);
  });

  it('requires the epoch and origin of a state, and refuses version 1', () => {
    const state = {
      schemaVersion: 2,
      epoch: uuid(6),
      origin: 'new',
      projects: [],
      conversations: [],
      messages: [],
      draft: { text: '', taskType: 'ask', modelId: null, editId: uuid(5) },
      simulatedCreditBalance: 1_000,
    };
    // Data stored under contract 2.0.0 has none of the lists that 2.1.0 added.
    expect(LocalStateSchema.parse(state)).toEqual({
      ...state,
      notes: [],
      citations: [],
      consents: [],
      files: [],
      artifacts: [],
      memoryRevision: 0,
      instructions: [],
      workflows: [],
      workflowRuns: [],
      schedules: [],
      occurrences: [],
    });
    // The frozen file keeps the two forms apart in the same way.
    const { acceptedInput, schemas } = contractJsonSchema() as Record<
      'acceptedInput' | 'schemas',
      { LocalState: { required: string[] } }
    >;
    const accepted = z.fromJSONSchema(acceptedInput.LocalState);
    expect(accepted.safeParse(state).success).toBe(true);
    expect(accepted.safeParse({ ...state, epoch: undefined }).success).toBe(false);
    expect([...acceptedInput.LocalState.required].sort()).toEqual(Object.keys(state).sort());
    expect([...schemas.LocalState.required].sort()).toEqual(
      Object.keys(LocalStateSchema.parse(state)).sort(),
    );
    for (const wrong of [{ epoch: undefined }, { origin: undefined }, { schemaVersion: 1 }]) {
      expect(LocalStateSchema.safeParse({ ...state, ...wrong }).success).toBe(false);
    }
  });
});
