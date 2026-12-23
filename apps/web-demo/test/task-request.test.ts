import {
  DEMO_SAMPLES,
  LocaleSchema,
  ModelDescriptorSchema,
  TaskRequestSchema,
  TaskTypeSchema,
  type LocalState,
} from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import { newTaskHref, parseRoute, routeHref, TASK_VIEWS } from '../src/route.ts';
import {
  buildRequest,
  findSample,
  formatsOf,
  SAMPLE_TASK,
  samplePrompts,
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
});
