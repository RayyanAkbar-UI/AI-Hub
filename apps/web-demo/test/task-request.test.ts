import {
  AiHubError,
  DEMO_SAMPLES,
  LocaleSchema,
  ModelDescriptorSchema,
  TaskRequestSchema,
  TaskTypeSchema,
  simulatedCredits,
  type Estimate,
  type TaskRequest,
  type LocalState,
} from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import { newTaskHref, parseRoute, routeHref, TASK_VIEWS } from '../src/route.ts';
import {
  MAX_OUTPUT_TOKENS,
  buildRequest,
  chosenModel,
  findSample,
  formatsOf,
  quoteTask,
  SAMPLE_TASK,
  samplePrompts,
  simulatedAmount,
  VIEW_TASK,
  viewOfTask,
} from '../src/task-request.ts';

const model = ModelDescriptorSchema.parse({
  id: 'mock-model-a',
  provider: 'Mock',
  displayName: 'Mock Model A',
  mode: 'mock',
  capabilities: ['text'],
  contextLimitTokens: 1_000,
  maxOutputTokens: 100,
  priceVersion: 'mock',
  enabled: true,
  unavailableReason: null,
});
const state = { simulatedCreditBalance: 7 } as LocalState;
const id = '10000000-0000-4000-8000-000000000001';

describe('buildRequest', () => {
  it.each(TaskTypeSchema.options)('makes a valid %s request', (taskType) => {
    const request = buildRequest({
      mode: 'mock',
      prompt: 'Halo',
      model,
      options: {
        taskType,
        conversationId: id,
        projectId: id,
        additionalModelIds: ['mock-model-b'],
        outputFormat: formatsOf(taskType)[0] ?? null,
        attachmentId: null,
        useNotes: true,
      },
      state,
      uiLocale: 'en',
    });
    expect(TaskRequestSchema.safeParse(request).error).toBeUndefined();
    expect(request).toMatchObject({
      memoryScope: 'project',
      maxOutputTokens: 100,
      maxCharge: { simulatedCredits: 7 },
      toolPolicy: { requireApproval: true },
    });
    expect('additionalModelIds' in request).toBe(['compare', 'council'].includes(taskType));
    expect('demoSample' in request).toBe(false);
  });
});

describe('the place of a new question', () => {
  const place = (conversationId: string | null, where: object) =>
    buildRequest({
      mode: 'mock',
      prompt: 'Halo',
      model,
      options: {
        taskType: 'ask',
        conversationId,
        projectId: null,
        additionalModelIds: [],
        outputFormat: null,
        attachmentId: null,
        useNotes: false,
      },
      state,
      uiLocale: 'id',
      ...where,
    });

  it('is named in a stored conversation, also if it is the first one', () => {
    expect(place(id, { parentId: id })).toHaveProperty('parentId', id);
    expect(place(id, { parentId: null })).toHaveProperty('parentId', null);
  });

  it('is left out where the contract does not allow it', () => {
    for (const request of [
      place(id, {}),
      place(null, { parentId: null }),
      place(id, { questionId: id, parentId: id }),
    ]) {
      expect(request).not.toHaveProperty('parentId');
      expect(TaskRequestSchema.safeParse(request).error).toBeUndefined();
    }
  });
});

describe('chosenModel', () => {
  const off = { ...model, id: 'off', enabled: false, unavailableReason: 'not_installed' } as const;
  const other = { ...model, id: 'other' };
  const models = [off, model, other];

  it('has a default only for a person who has chosen nothing', () => {
    expect(chosenModel(models, null)).toEqual({ model, isBlocked: false });
    expect(chosenModel(models, 'other')).toEqual({ model: other, isBlocked: false });
  });

  it('never replaces a choice that is switched off or gone', () => {
    for (const choice of ['off', 'removed']) {
      expect(chosenModel(models, choice)).toEqual({ model: undefined, isBlocked: true });
    }
    expect(chosenModel([off], null)).toEqual({ model: undefined, isBlocked: true });
  });

  it('blocks nothing while the list is still loading', () => {
    expect(chosenModel([], 'other')).toEqual({ model: undefined, isBlocked: false });
  });
});

describe('toolPolicy', () => {
  it.each([
    ['ask', null, []],
    ['compare', null, []],
    ['council', null, []],
    ['create', 'pdf', ['tools']],
    ['automation', null, ['tools']],
    ['research', null, ['search']],
    ['studio', 'image', ['image_output']],
    ['studio', 'video', ['video_output']],
    ['studio', 'audio', ['audio_out']],
    ['agent', null, ['computer']],
    ['code', null, ['code']],
    ['voice', null, ['audio_in', 'audio_out']],
  ] as const)('%s with format %s allows only %j', (taskType, outputFormat, allowed) => {
    const { toolPolicy } = buildRequest({
      mode: 'mock',
      prompt: 'Halo',
      model,
      options: {
        taskType,
        conversationId: null,
        projectId: null,
        additionalModelIds: [],
        outputFormat,
        attachmentId: null,
        useNotes: false,
      },
      state,
      uiLocale: 'id',
    });
    expect(toolPolicy).toEqual({ allowedCapabilities: allowed, requireApproval: true });
  });
});

describe('quoteTask', () => {
  const task = {
    mode: 'mock',
    prompt: 'Halo',
    model,
    options: {
      taskType: 'ask',
      conversationId: null,
      projectId: null,
      additionalModelIds: [],
      outputFormat: null,
      attachmentId: null,
      useNotes: false,
    },
    state: { simulatedCreditBalance: 1_000 } as LocalState,
    uiLocale: 'id',
  } as const;
  /** Like the service: refuses a request whose limit is below its cost. */
  const serviceAt = (credits: number, balance = 1_000) => {
    const limits: number[] = [];
    return {
      limits,
      estimate: ({ request }: { request: TaskRequest }) => {
        const limit = simulatedAmount(request.maxCharge);
        limits.push(limit);
        return credits > Math.min(limit, balance)
          ? Promise.reject(
              new AiHubError({
                code: 'QUOTA_EXCEEDED',
                humanMessage: 'x',
                requestId: id,
                retryable: false,
                details: {},
              }),
            )
          : Promise.resolve({
              worstCaseCharge: { kind: 'simulated', simulatedCredits: credits },
            } as Estimate);
      },
    };
  };
  const quote = (service: ReturnType<typeof serviceAt>, accepted: number | null) =>
    quoteTask(service, {
      epoch: id,
      accepted: accepted === null ? null : simulatedCredits(accepted),
      task,
    });

  it('limits the task to the cost that was shown', async () => {
    const service = serviceAt(5);
    const { request, isAccepted } = await quote(service, 5);
    expect(isAccepted).toBe(true);
    expect(request.maxCharge).toEqual({ kind: 'simulated', simulatedCredits: 5 });
    expect(service.limits).toEqual([5]);
  });

  it('accepts a lower cost, and never a higher one', async () => {
    expect((await quote(serviceAt(5), 10)).isAccepted).toBe(true);
    const { estimate, isAccepted, request } = await quote(serviceAt(25), 15);
    expect(isAccepted).toBe(false);
    expect(simulatedAmount(estimate.worstCaseCharge)).toBe(25);
    expect(simulatedAmount(request.maxCharge)).toBe(15);
  });

  it('accepts nothing if no cost was shown', async () => {
    expect((await quote(serviceAt(5), null)).isAccepted).toBe(false);
  });

  it('still reports a balance that is too low', async () => {
    await expect(quote(serviceAt(25, 20), 15)).rejects.toMatchObject({
      data: { code: 'QUOTA_EXCEEDED' },
    });
  });
});

describe('prepared tasks', () => {
  it.each(DEMO_SAMPLES)('%s is recognized in both languages until it is changed', (sample) => {
    const prompts = samplePrompts(sample);
    expect(prompts).toHaveLength(LocaleSchema.options.length);
    for (const prompt of prompts) {
      expect(findSample(` ${prompt} `, SAMPLE_TASK[sample])).toBe(sample);
      expect(findSample(`${prompt}!`, SAMPLE_TASK[sample])).toBeUndefined();
      expect(findSample(prompt, 'voice')).toBeUndefined();
    }
  });
});

describe('addresses', () => {
  it('survive a round trip', () => {
    for (const view of TASK_VIEWS) {
      expect(viewOfTask(VIEW_TASK[view])).toBe(view);
      for (const conversation of [null, 'new', id]) {
        const route = { view, conversation, project: null };
        expect(parseRoute(routeHref(route))).toEqual(route);
      }
    }
    expect(parseRoute(newTaskHref(id))).toEqual({ view: 'chat', conversation: 'new', project: id });
    expect(parseRoute(routeHref({ view: 'projects', project: id }))).toEqual({
      view: 'projects',
      project: id,
    });
    expect(parseRoute('#settings')).toEqual({ view: 'settings' });
  });

  it.each(['', '#', '#b', '#main', '#__proto__'])('%s leads to the start', (hash) => {
    expect(parseRoute(hash)).toEqual({ view: 'chat', conversation: null, project: null });
  });

  it('of the page for the local server lead to the start in the demo', () => {
    for (const view of ['credits', 'account'] as const) {
      expect(parseRoute(`#${view}`)).toEqual({ view: 'chat', conversation: null, project: null });
      expect(parseRoute(`#${view}`, ['credits', 'account'])).toEqual({ view });
      expect(parseRoute(routeHref({ view }), [view])).toEqual({ view });
    }
  });
});

describe('a suggested model and a check', () => {
  const requestFor = (taskType: 'ask' | 'compare', options: object, maxOutputTokens = 100) =>
    buildRequest({
      mode: 'mock',
      prompt: 'Halo',
      model: { ...model, maxOutputTokens },
      options: {
        taskType,
        conversationId: null,
        projectId: null,
        additionalModelIds: taskType === 'compare' ? ['second', 'third'] : [],
        outputFormat: null,
        attachmentId: null,
        useNotes: false,
        ...options,
      },
      state,
      uiLocale: 'id',
    });

  it('are named, and the length is the one that the suggestion was made for', () => {
    const request = requestFor('ask', {
      suggested: { modelId: model.id, preference: 'economy' },
      reviewModelId: 'other',
    });
    expect(TaskRequestSchema.safeParse(request).error).toBeUndefined();
    expect(request).toMatchObject({
      routePreference: 'economy',
      reviewModelId: 'other',
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    });
  });

  it('are absent if the person chose the model, and a comparison has no check', () => {
    const manual = requestFor('ask', { suggested: null, reviewModelId: null });
    expect(manual).not.toHaveProperty('routePreference');
    expect(manual).not.toHaveProperty('reviewModelId');
    const compared = requestFor('compare', { reviewModelId: 'other' });
    expect(compared).not.toHaveProperty('reviewModelId');
    expect(compared.additionalModelIds).toEqual(['second', 'third']);
    expect(TaskRequestSchema.safeParse(compared).error).toBeUndefined();
  });
});
