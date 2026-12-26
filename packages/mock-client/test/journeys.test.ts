import {
  AiHubError,
  DEMO_ACTIONS,
  DEMO_SAMPLES,
  DEMO_STAGES,
  EstimateSchema,
  isTerminalEvent,
  JobSchema,
  LocalStateSchema,
  RunEventSchema,
  simulatedCredits,
  type AiHubClient,
  type Capability,
  type LocalState,
  type RunEvent,
  type RunEventKind,
  type TaskRequest,
  type TaskType,
  type Uuid,
} from '@ai-hub/contracts';
import { DEMO_RESULTS } from '@ai-hub/fixtures';
import { describe, expect, it, vi } from 'vitest';
import {
  createMemoryStateStore,
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
  type MockClientOptions,
  type StateStore,
} from '../src/index.ts';

/* What P1-01 added: every task type, its failures and the approval. */

const START = Date.parse('2026-12-23T04:00:00.000Z');
const ALL_TOOLS: readonly Capability[] = [
  'tools',
  'search',
  'computer',
  'code',
  'image_output',
  'video_output',
  'audio_in',
  'audio_out',
];

/** Waits that end only when the test moves the clock, or when they are aborted. */
const createClock = () => {
  let time = START;
  const waiting = new Set<{ readonly at: number; readonly resolve: () => void }>();
  return {
    now: () => new Date(time),
    wait: (milliseconds: number, signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        const item = { at: time + milliseconds, resolve };
        waiting.add(item);
        signal.addEventListener('abort', () => resolve(), { once: true });
      }),
    advance: (milliseconds: number, settle = true) => {
      time += milliseconds;
      if (settle) for (const { at, resolve } of waiting) if (at <= time) resolve();
    },
  };
};

const setup = (options: Partial<MockClientOptions> = {}) => {
  let ids = 0;
  const store: StateStore = options.store ?? createMemoryStateStore();
  const clock = createClock();
  const openTab = (own: Partial<MockClientOptions> = {}): AiHubClient =>
    createMockClient({
      now: clock.now,
      wait: clock.wait,
      pause: async () => undefined,
      newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`,
      ...options,
      ...own,
      store,
    });
  const stored = async (): Promise<LocalState> => LocalStateSchema.parse(await store.read());
  return { client: openTab(), openTab, stored, clock };
};

let requests = 0;
const makeRequest = (changes: Partial<TaskRequest> = {}): TaskRequest => ({
  clientRequestId: `10000000-0000-4000-8000-${String(++requests).padStart(12, '0')}`,
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt: 'Halo',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(1_000) },
  maxOutputTokens: 512,
  toolPolicy: { allowedCapabilities: [...ALL_TOOLS], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'id' },
  ...changes,
});

const quote = async (client: AiHubClient, changes: Partial<TaskRequest> = {}) => {
  const { epoch, draft } = await client.loadState();
  const request = makeRequest(changes);
  const estimate = EstimateSchema.parse(await client.estimate({ request, epoch }));
  const input = { request, estimateId: estimate.estimateId, epoch, draftEditId: draft.editId };
  return { estimate, input };
};
const begin = async (client: AiHubClient, changes?: Partial<TaskRequest>) =>
  client.startRun((await quote(client, changes)).input);
const collect = (client: AiHubClient, runId: Uuid): Promise<RunEvent[]> =>
  Array.fromAsync(client.subscribe(runId));
const runToEnd = async (client: AiHubClient, changes?: Partial<TaskRequest>) =>
  collect(client, (await begin(client, changes)).id);

const waitFor = async <K extends RunEventKind>(
  client: AiHubClient,
  runId: Uuid,
  kind: K,
): Promise<Extract<RunEvent, { kind: K }>['payload']> => {
  for await (const event of client.subscribe(runId)) {
    if (event.kind === kind) return event.payload as never;
  }
  throw new Error(`No ${kind}`);
};

const codeOf = (action: Promise<unknown>): Promise<string> =>
  action.then(
    () => 'no error',
    (error: unknown) => (error instanceof AiHubError ? error.data.code : String(error)),
  );
const failureOf = (events: readonly RunEvent[]): string | undefined => {
  const last = events.at(-1);
  return last?.kind === 'run.failed' ? last.payload.error.code : last?.kind;
};
const chargeOf = (events: readonly RunEvent[]): number | undefined => {
  const usage = events.find((event) => event.kind === 'usage.reported')?.payload.usage;
  return usage?.totalCharge.kind === 'simulated' ? usage.totalCharge.simulatedCredits : undefined;
};
const kindsOf = (events: readonly RunEvent[]): RunEventKind[] => events.map(({ kind }) => kind);
const answersOf = ({ messages }: LocalState) => messages.filter(({ role }) => role === 'assistant');
const compare = { taskType: 'compare' as const, additionalModelIds: ['mock-model-b'] };
const council = { taskType: 'council' as const, additionalModelIds: ['mock-model-b'] };

/** Task type, output format and what it costs. */
const TASKS: readonly (readonly [Partial<TaskRequest> & { taskType: TaskType }, number])[] = [
  [{ taskType: 'ask' }, 5],
  [compare, 10],
  [council, 15],
  [{ taskType: 'create' }, 10],
  [{ taskType: 'create', outputFormat: 'xlsx' }, 10],
  [{ taskType: 'create', outputFormat: 'pptx' }, 10],
  [{ taskType: 'create', outputFormat: 'pdf' }, 10],
  [{ taskType: 'research' }, 10],
  [{ taskType: 'studio' }, 15],
  [{ taskType: 'studio', outputFormat: 'video' }, 25],
  [{ taskType: 'studio', outputFormat: 'audio' }, 10],
  [{ taskType: 'studio', outputFormat: 'image', media: { count: 3, shape: 'square' } }, 35],
  [{ taskType: 'studio', outputFormat: 'audio', media: { count: 1, seconds: 30 } }, 20],
  [{ taskType: 'code' }, 10],
  [{ taskType: 'voice' }, 10],
  [{ taskType: 'automation' }, 10],
];

describe('every task type', () => {
  it.each(TASKS)('%o follows the contract and costs its estimate, once', async (task, cost) => {
    const { client, stored } = setup();
    const { estimate, input } = await quote(client, task);
    expect(estimate.worstCaseCharge).toEqual({ kind: 'simulated', simulatedCredits: cost });
    const parts = estimate.breakdown.map(({ charge }) =>
      charge.kind === 'simulated' ? charge.simulatedCredits : NaN,
    );
    expect(parts.reduce((sum, part) => sum + part, 0)).toBe(cost);
    expect(estimate).toMatchObject({ mode: 'mock', warnings: ['simulated'] });

    const { id } = await client.startRun(input);
    const events = await collect(client, id);
    for (const event of events) expect(RunEventSchema.parse(event)).toEqual(event);
    expect(events.map(({ seq }) => seq)).toEqual(events.map((_event, index) => index + 1));
    expect(events.filter(isTerminalEvent)).toEqual([events.at(-1)]);
    expect(events.at(-1)?.kind).toBe('run.completed');
    expect(chargeOf(events)).toBe(cost);

    const state = await stored();
    expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS - cost);
    const answers = answersOf(state);
    for (const answer of answers) expect(answer).toMatchObject({ mode: 'mock', runId: id });
    expect(answers.filter(({ ending }) => ending)).toEqual([]);
    const job = JobSchema.parse(await client.getJob(id));
    expect(job.status).toBe('completed');
    expect(job.resultRefs.filter(({ type }) => type === 'message')).toEqual(
      answers.map((answer) => ({ type: 'message', messageId: answer.id })),
    );
    // What is stored is what was streamed.
    for (const answer of answers) {
      const streamed = events.map((event) =>
        event.kind === 'text.delta' && event.payload.messageId === answer.id
          ? event.payload.text
          : '',
      );
      const text = answer.contentParts.map((part) => (part.type === 'text' ? part.text : ''));
      expect(text.join('')).toBe(streamed.join(''));
      expect(text.join('')).toContain('bukan keluaran model AI');
    }
  });

  it('gives the same events for the same seed, and other pieces for another one', async () => {
    for (const [task] of TASKS) {
      // Its text comes from the engine, and the pieces of a proposal are not shown.
      if (task.taskType === 'research') continue;
      const request = makeRequest(task);
      const play = async (seed: number) => runToEnd(setup({ seed }).client, request);
      const first = await play(7);
      expect(await play(7)).toEqual(first);
      expect(await play(8)).not.toEqual(first);
    }
  });

  it('opens no connection and uses only codes that the interface knows', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    for (const [task] of TASKS) {
      for (const event of await runToEnd(setup().client, task)) {
        if (event.kind === 'tool.progress') expect(DEMO_STAGES).toContain(event.payload.stage);
        if (event.kind === 'run.started') expect(event.payload.modelId).toMatch(/^mock-model-/);
      }
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('prepared tasks', () => {
  it.each(Object.entries(DEMO_RESULTS))(
    '%s has a result in both languages',
    async (name, result) => {
      const demoSample = DEMO_SAMPLES.find((sample) => sample === name);
      const { taskType } = result;
      const more = taskType === 'compare' ? compare : { taskType };
      const texts: string[] = [];
      for (const locale of ['id', 'en'] as const) {
        const { client, stored } = setup();
        const language = { uiLocale: 'id', responseLanguage: locale } as const;
        const { id } = await begin(client, {
          ...more,
          language,
          ...(demoSample && { demoSample }),
        });
        if (taskType === 'agent') {
          const { toolCallId } = await waitFor(client, id, 'tool.approval_required');
          await client.decideApproval({ runId: id, toolCallId, decision: 'approve' });
        }
        expect((await collect(client, id)).at(-1)?.kind).toBe('run.completed');
        texts.push(
          JSON.stringify(answersOf(await stored()).map(({ contentParts }) => contentParts)),
        );
      }
      expect(texts[0]).toContain('Contoh jawaban yang telah disiapkan');
      expect(texts[1]).toContain('A prepared sample answer');
    },
  );

  it('ends the sample problem with its error, and charges nothing', async () => {
    const { client, stored } = setup();
    const events = await runToEnd(client, { demoSample: 'insufficient_credits' });
    expect(failureOf(events)).toBe('QUOTA_EXCEEDED');
    const state = await stored();
    expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
    expect(answersOf(state)).toMatchObject([{ ending: 'failed', contentParts: [] }]);
  });
});

describe('files and sources', () => {
  it('names the file in the answer, in its language, and lets it be downloaded', async () => {
    for (const [responseLanguage, name] of [
      ['id', 'contoh-laporan-penjualan.pdf'],
      ['en', 'sample-sales-report.pdf'],
    ] as const) {
      const { client, stored } = setup();
      const language = { uiLocale: 'id', responseLanguage } as const;
      const job = await begin(client, { taskType: 'create', outputFormat: 'pdf', language });
      const { artifact } = await waitFor(client, job.id, 'artifact.ready');
      await collect(client, job.id);
      expect(artifact).toMatchObject({ displayName: name, sourceMode: 'mock' });
      const [answer] = answersOf(await stored());
      expect(answer?.contentParts[0]).toEqual({ type: 'artifact_ref', artifactId: artifact.id });
      expect((await client.getJob(job.id)).resultRefs).toContainEqual({
        type: 'artifact',
        artifactId: artifact.id,
      });
      const file = await client.downloadSampleArtifact(artifact.id);
      expect(file.bytes.length).toBe(artifact.sizeBytes);
      const preview = await client.downloadSampleArtifact(artifact.previewArtifactId ?? '');
      expect(preview.artifact.mime).toBe('image/webp');
    }
  });

  it.each([
    ['image', 'contoh-poster-acara-kopi.png', { count: 4 }, 'selalu satu gambar tegak'],
    ['video', 'contoh-video-acara-kopi.webm', { count: 1, seconds: 30 }, 'Anda meminta 30 detik'],
    ['audio', 'contoh-audio-nada.wav', { count: 1, seconds: 12 }, 'Anda meminta 12 detik'],
  ] as const)('shows the prepared %s, and says what differs', async (format, name, media, said) => {
    const { client, stored } = setup();
    const task = { taskType: 'studio', outputFormat: format, media } as const;
    const events = await runToEnd(client, task);
    const files = events.flatMap(({ kind, payload }) =>
      kind === 'artifact.ready' ? [payload.artifact] : [],
    );
    expect(files).toMatchObject([{ displayName: name, sourceMode: 'mock' }]);
    const text = JSON.stringify(answersOf(await stored())[0]?.contentParts);
    expect(text).toContain('adalah contoh tetap');
    expect(text).toContain(said);
    const steps = events.flatMap(({ kind, payload }) =>
      kind === 'tool.progress' ? [payload.completedSteps] : [],
    );
    const parts = { image: 4, video: 1, audio: 2 }[format];
    expect(steps).toEqual(Array.from({ length: parts + 1 }, (_, index) => index));
  });

  it('stores the sources of every answer, and removes them with it', async () => {
    const { client, stored } = setup();
    const task = { taskType: 'research', demoSample: 'coffee_habits' } as const;
    const { conversationId = '' } = await client.getJob(
      (await collect(client, (await begin(client, task)).id))[0]?.runId ?? '',
    );
    await runToEnd(client, task);
    const state = await stored();
    // Each task read its sources itself, at its own time.
    expect(state.citations).toHaveLength(10);
    expect(new Set(state.citations.map(({ id }) => id)).size).toBe(10);
    const refs = answersOf(state).flatMap(({ contentParts }) =>
      contentParts.flatMap((part) => (part.type === 'citation_ref' ? [part.citationId] : [])),
    );
    expect(refs).toEqual(state.citations.map(({ id }) => id));
    await client.deleteConversation({ id: conversationId, epoch: state.epoch });
    expect((await stored()).citations).toHaveLength(5);
    const [other] = (await stored()).conversations;
    await client.deleteConversation({ id: other?.id ?? '', epoch: state.epoch });
    expect((await stored()).citations).toEqual([]);
  });
});

describe('failures', () => {
  it.each([
    ['quota_exceeded', 'QUOTA_EXCEEDED', '', false],
    ['model_unavailable', 'CAPABILITY_UNAVAILABLE', '', false],
    ['rate_limited', 'RATE_LIMITED', '', true],
    ['provider_error', 'PROVIDER_FAILED', 'Ini', true],
    ['malformed_event', 'PROVIDER_INVALID_RESPONSE', 'Ini', true],
  ] as const)(
    '%s ends as failed, keeps the text and charges nothing',
    async (name, code, text, retryable) => {
      const { client, stored } = setup({ scenario: () => name });
      const events = await runToEnd(client);
      expect(failureOf(events)).toBe(code);
      expect(events.filter(isTerminalEvent)).toHaveLength(1);
      expect(chargeOf(events)).toBeUndefined();
      const state = await stored();
      expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
      const [answer] = answersOf(state);
      expect(answer?.ending).toBe('failed');
      expect(JSON.stringify(answer?.contentParts)).toContain(text);
      const job = JobSchema.parse(await client.getJob(events[0]?.runId ?? ''));
      expect(job).toMatchObject({ status: 'failed', error: { code, retryable } });
    },
  );

  it('gives up on a silent model after the time in the estimate, and charges nothing', async () => {
    const { client, stored, clock } = setup({ scenario: () => 'timeout' });
    const { estimate, input } = await quote(client);
    const { id } = await client.startRun(input);
    await waitFor(client, id, 'text.delta');
    await new Promise((resolve) => setImmediate(resolve));
    clock.advance(estimate.limits.timeoutSeconds * 1_000 - 1);
    await new Promise((resolve) => setImmediate(resolve));
    expect((await client.getJob(id)).status).toBe('running');
    clock.advance(1);
    expect(failureOf(await collect(client, id))).toBe('PROVIDER_TIMEOUT');
    const state = await stored();
    expect(answersOf(state)).toMatchObject([{ ending: 'failed' }]);
    expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
  });

  it('completes a slow run', async () => {
    const { client } = setup({ scenario: () => 'slow' });
    expect(failureOf(await runToEnd(client))).toBe('run.completed');
  });

  it('writes nothing into the state of a reset, or into a deleted conversation', async () => {
    for (const change of ['reset', 'deleted'] as const) {
      const gate = Promise.withResolvers<undefined>();
      const { openTab, stored } = setup();
      const client = openTab({ scenario: () => 'provider_error', pause: () => gate.promise });
      const { id, conversationId = '', epoch } = await begin(client);
      const other = openTab();
      if (change === 'reset') await other.resetState();
      else await other.deleteConversation({ id: conversationId, epoch });
      const events = collect(client, id);
      gate.resolve(undefined);
      expect((await events).at(-1)).toMatchObject({
        kind: 'run.cancelled',
        payload: { reason: change },
      });
      expect((await stored()).messages).toEqual([]);
    }
  });
});

describe('several answers', () => {
  it('shows both answers of a comparison, in a fixed order', async () => {
    const { client, stored } = setup();
    const events = await runToEnd(client, compare);
    const started = events.flatMap((event) =>
      event.kind === 'answer.started' ? [event.payload] : [],
    );
    expect(started.map(({ modelId }) => modelId)).toEqual(['mock-model-a', 'mock-model-b']);
    expect(events.at(-1)).toMatchObject({ payload: { messageId: null } });
    const state = await stored();
    const answers = answersOf(state);
    expect(answers.map(({ modelId }) => modelId)).toEqual(['mock-model-a', 'mock-model-b']);
    expect(new Set(answers.map(({ parentId }) => parentId))).toEqual(
      new Set([state.messages[0]?.id]),
    );
  });

  it('keeps the other answer if one fails, and charges only that one', async () => {
    for (const failing of ['mock-model-a', 'mock-model-b']) {
      const { client, stored } = setup({
        scenario: ({ modelId }) => (modelId === failing ? 'provider_error' : 'normal'),
      });
      const events = await runToEnd(client, compare);
      expect(events.at(-1)?.kind).toBe('run.completed');
      expect(kindsOf(events).filter((kind) => kind === 'answer.failed')).toHaveLength(1);
      expect(chargeOf(events)).toBe(5);
      const state = await stored();
      expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS - 5);
      for (const { modelId, ending } of answersOf(state)) {
        expect(ending).toBe(modelId === failing ? 'failed' : undefined);
      }
    }
  });

  it('fails without a charge if every answer fails', async () => {
    const { client, stored } = setup({ scenario: () => 'rate_limited' });
    expect(failureOf(await runToEnd(client, compare))).toBe('RATE_LIMITED');
    const state = await stored();
    expect(answersOf(state).map(({ ending }) => ending)).toEqual(['failed', 'failed']);
    expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
  });

  it('runs a council in three stages and names the synthesis as its result', async () => {
    const { client, stored } = setup();
    const { estimate, input } = await quote(client, council);
    expect(estimate.breakdown.map(({ stage, modelId }) => [stage, modelId])).toEqual([
      ['draft', 'mock-model-a'],
      ['critique', 'mock-model-b'],
      ['synthesis', 'mock-model-a'],
    ]);
    const events = await collect(client, (await client.startRun(input)).id);
    const answers = answersOf(await stored());
    expect(answers.map(({ stage }) => stage)).toEqual(['draft', 'critique', 'synthesis']);
    expect(events.at(-1)).toMatchObject({ payload: { messageId: answers[2]?.id } });
  });

  it.each([
    ['draft', 'PROVIDER_FAILED', 0, ['failed']],
    ['critique', 'run.completed', 10, [undefined, 'failed', undefined]],
    ['synthesis', 'run.completed', 10, [undefined, undefined, 'failed']],
  ] as const)('a council whose %s fails ends as %s', async (failing, end, cost, endings) => {
    const { client, stored } = setup({
      scenario: (_request, stage) => (stage === failing ? 'provider_error' : 'normal'),
    });
    const events = await runToEnd(client, council);
    expect(failureOf(events)).toBe(end);
    const state = await stored();
    const answers = answersOf(state);
    expect(answers.map(({ ending }) => ending)).toEqual(endings);
    expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS - cost);
    if (failing === 'critique') {
      expect(JSON.stringify(answers[2])).toContain('Tahap kritik gagal');
    }
    if (failing === 'synthesis') {
      expect(events.at(-1)).toMatchObject({ payload: { messageId: null } });
    }
  });

  it('keeps finished and started answers after a stop, and charges nothing', async () => {
    // The critique goes silent after its first text.
    const { client, stored } = setup({
      scenario: (_request, stage) => (stage === 'critique' ? 'timeout' : 'normal'),
    });
    const { id } = await begin(client, council);
    let critiqueId: Uuid | undefined;
    for await (const { kind, payload } of client.subscribe(id)) {
      if (kind === 'answer.started' && payload.stage === 'critique') critiqueId = payload.messageId;
      if (kind === 'text.delta' && payload.messageId === critiqueId) break;
    }
    await client.cancel(id);
    const state = await stored();
    expect(answersOf(state).map(({ stage, ending }) => [stage, ending])).toEqual([
      ['draft', undefined],
      ['critique', 'stopped'],
    ]);
    expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
  });
});

describe('approval', () => {
  const agent = { taskType: 'agent', demoSample: 'event_form' } as const;
  const waiting = async (options?: Partial<MockClientOptions>) => {
    const context = setup(options);
    const { client } = context;
    const { id: runId } = await begin(client, agent);
    const request = await waitFor(client, runId, 'tool.approval_required');
    return { ...context, runId, request, toolCallId: request.toolCallId };
  };
  const stagesOf = (events: readonly RunEvent[]): string[] =>
    events.flatMap((event) => (event.kind === 'tool.progress' ? [event.payload.stage] : []));

  it('waits before the action and names it exactly', async () => {
    const { client, runId, request } = await waiting();
    expect((await client.getJob(runId)).status).toBe('waiting_approval');
    expect(DEMO_ACTIONS).toContain(request.actionCode);
    expect(new URL(request.destination ?? '').hostname).toMatch(/\.example$/);
    expect(request.expiresAt).toBe(new Date(START + 120_000).toISOString());
  });

  it('acts only after an approval', async () => {
    const { client, stored, runId, toolCallId } = await waiting();
    const decision = { runId, toolCallId, decision: 'approve' } as const;
    expect((await client.decideApproval(decision)).status).toBe('running');
    const events = await collect(client, runId);
    expect(kindsOf(events).indexOf('tool.decided')).toBeGreaterThan(0);
    const decided = events.findIndex(({ kind }) => kind === 'tool.decided');
    expect(stagesOf(events.slice(0, decided))).toEqual(['opening_page', 'reading_page']);
    expect(stagesOf(events.slice(decided))).toEqual(['submitting_form', 'submitting_form']);
    expect(chargeOf(events)).toBe(10);
    const [answer] = answersOf(await stored());
    expect(answer?.contentParts[0]).toMatchObject({
      type: 'tool_call_result',
      toolCallId,
      outcome: 'succeeded',
    });
    // Repeating the decision changes nothing, and another one is refused.
    expect((await client.decideApproval(decision)).status).toBe('completed');
    expect(await codeOf(client.decideApproval({ ...decision, decision: 'deny' }))).toBe(
      'INVALID_INPUT',
    );
  });

  it('goes on to an answer that says so after a denial', async () => {
    const { client, stored, runId, toolCallId } = await waiting();
    await client.decideApproval({ runId, toolCallId, decision: 'deny' });
    const events = await collect(client, runId);
    expect(stagesOf(events)).not.toContain('submitting_form');
    expect(events.at(-1)?.kind).toBe('run.completed');
    const [answer] = answersOf(await stored());
    expect(answer?.contentParts[0]).toMatchObject({ outcome: 'denied' });
    expect(JSON.stringify(answer)).toContain('Anda menolak tindakan ini');
    // The simulation costs the same. The answer says that this does not pay for the action.
    expect(chargeOf(events)).toBe(10);
    expect(JSON.stringify(answer)).toContain('bukan untuk tindakan yang ditolak');
  });

  it('treats silence as a denial once the time is over', async () => {
    const { client, stored, clock, runId, toolCallId } = await waiting();
    clock.advance(120_000);
    const events = await collect(client, runId);
    expect(events.find(({ kind }) => kind === 'tool.decided')).toMatchObject({
      payload: { outcome: 'expired' },
    });
    expect(stagesOf(events)).not.toContain('submitting_form');
    expect(chargeOf(events)).toBe(10);
    const answers = JSON.stringify(answersOf(await stored()));
    expect(answers).toContain('Waktu persetujuan habis');
    expect(answers).toContain('bukan untuk tindakan tersebut');
    for (const decision of ['approve', 'deny'] as const) {
      expect(await codeOf(client.decideApproval({ runId, toolCallId, decision }))).toBe(
        'INVALID_INPUT',
      );
    }
  });

  it('refuses a late approval even if the timer did not run, as after sleep', async () => {
    const { client, clock, runId, toolCallId } = await waiting();
    clock.advance(120_000, false);
    const late = client.decideApproval({ runId, toolCallId, decision: 'approve' });
    expect(await codeOf(late)).toBe('INVALID_INPUT');
    expect(stagesOf(await collect(client, runId))).not.toContain('submitting_form');
  });

  it('ends without a charge if the run is stopped while it waits', async () => {
    const { client, stored, runId, toolCallId } = await waiting();
    expect((await client.cancel(runId)).status).toBe('cancelled');
    const events = await collect(client, runId);
    expect(events.at(-1)?.kind).toBe('run.cancelled');
    const late = client.decideApproval({ runId, toolCallId, decision: 'approve' });
    expect(await codeOf(late)).toBe('INVALID_INPUT');
    expect(await collect(client, runId)).toEqual(events);
    const state = await stored();
    expect(answersOf(state)).toEqual([]);
    expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
  });

  it('refuses an approval after a reset or a deletion in another tab', async () => {
    for (const change of ['reset', 'deleted'] as const) {
      const { client, openTab, stored, runId, toolCallId } = await waiting();
      const events = collect(client, runId);
      const { epoch, conversationId = '' } = await client.getJob(runId);
      const other = openTab();
      if (change === 'reset') await other.resetState();
      else await other.deleteConversation({ id: conversationId, epoch });
      const late = client.decideApproval({ runId, toolCallId, decision: 'approve' });
      expect(await codeOf(late)).toBe(change === 'reset' ? 'STATE_RESET' : 'INVALID_INPUT');
      expect((await events).at(-1)).toMatchObject({ payload: { reason: change } });
      expect(stagesOf(await events)).not.toContain('submitting_form');
      expect((await stored()).messages).toEqual([]);
    }
  });

  it('refuses an unknown tool call and a run that asks for nothing', async () => {
    const { client, runId } = await waiting();
    const toolCallId = crypto.randomUUID();
    const unknown = client.decideApproval({ runId, toolCallId, decision: 'approve' });
    expect(await codeOf(unknown)).toBe('INVALID_INPUT');
    const { id } = await begin(client);
    const none = client.decideApproval({ runId: id, toolCallId, decision: 'approve' });
    expect(await codeOf(none)).toBe('INVALID_INPUT');
  });
});

describe('refusals', () => {
  it('refuses an output limit above the limit of a model (QA-09)', async () => {
    const { client } = setup();
    const [model] = await client.listModels();
    const maxOutputTokens = model?.maxOutputTokens ?? 0;
    expect(await codeOf(quote(client, { maxOutputTokens }))).toBe('no error');
    for (const task of [{}, compare, council]) {
      const above = { ...task, maxOutputTokens: maxOutputTokens + 1 };
      expect(await codeOf(quote(client, above))).toBe('INVALID_INPUT');
    }
  });

  it('refuses a tool that the request does not allow', async () => {
    const { client } = setup();
    const toolPolicy = { allowedCapabilities: ['search' as const], requireApproval: true as const };
    expect(await codeOf(quote(client, { taskType: 'agent', toolPolicy }))).toBe(
      'CAPABILITY_UNAVAILABLE',
    );
    expect(await codeOf(quote(client, { taskType: 'research', toolPolicy }))).toBe('no error');
  });

  it('refuses a comparison of one model, and an unknown other model', async () => {
    const { client } = setup();
    expect(await codeOf(quote(client, { taskType: 'compare' }))).toBe('INVALID_INPUT');
    expect(await codeOf(quote(client, { ...compare, additionalModelIds: ['other'] }))).toBe(
      'CAPABILITY_UNAVAILABLE',
    );
  });

  it('counts every answer against the balance and the accepted maximum', async () => {
    const { client, openTab, stored } = setup();
    const maxCharge = { kind: 'simulated', simulatedCredits: simulatedCredits(14) } as const;
    expect(await codeOf(quote(client, { ...council, maxCharge }))).toBe('QUOTA_EXCEEDED');
    const state = { ...(await stored()), simulatedCreditBalance: simulatedCredits(24) };
    const store = createMemoryStateStore(state);
    const poor = openTab({ pause: () => new Promise(() => undefined) });
    const limited = createMockClient({ store, pause: () => new Promise(() => undefined) });
    await begin(limited, council);
    expect(await codeOf(begin(limited, compare))).toBe('QUOTA_EXCEEDED');
    expect(await codeOf(begin(limited))).toBe('no error');
    expect(await codeOf(begin(poor, council))).toBe('no error');
  });
});

describe('uncertain writes of runs with several answers', () => {
  /** Stores the write with this number, but reports that it failed. */
  const unreliable = (failing: number, after?: () => Promise<void>): StateStore => {
    const store = createMemoryStateStore();
    let writes = 0;
    return {
      read: () => store.read(),
      update: async (change) => {
        await store.update(change);
        writes += 1;
        if (writes !== failing) return;
        await after?.();
        throw new Error('Reported as failed');
      },
    };
  };

  it('charges once if the completion was stored but reported as failed', async () => {
    // Write 1 creates the state, 2 stores the question and 3 the answers.
    const { client, stored } = setup({ store: unreliable(3) });
    const events = await runToEnd(client, council);
    expect(events.at(-1)?.kind).toBe('run.completed');
    const state = await stored();
    expect(answersOf(state)).toHaveLength(3);
    expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS - 15);
  });

  it('does not claim that nothing was charged if the question is gone afterwards', async () => {
    let remove = async (): Promise<void> => undefined;
    const store = unreliable(3, () => remove());
    const { client, openTab, stored } = setup({ store });
    const { epoch } = await client.loadState();
    remove = async () => {
      const [conversation] = (await stored()).conversations;
      await openTab().deleteConversation({ id: conversation?.id ?? '', epoch });
    };
    expect(failureOf(await runToEnd(client, compare))).toBe('UNKNOWN_USAGE');
    expect((await stored()).messages).toEqual([]);
  });

  it('never brings a deleted question back when its start is repeated', async () => {
    const { client, stored } = setup({ store: unreliable(2) });
    const { input } = await quote(client, council);
    await expect(client.startRun(input)).rejects.toThrow('Reported as failed');
    const [conversation] = (await stored()).conversations;
    await client.deleteConversation({ id: conversation?.id ?? '', epoch: input.epoch });
    expect(await codeOf(client.startRun(input))).toBe('JOB_CANCELLED');
    expect((await stored()).messages).toEqual([]);
  });
});
