import {
  microIdr,
  simulatedCredits,
  type Artifact,
  type LocalState,
  type Message,
  type RunEvent,
  type Uuid,
} from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import { branchOf } from '../src/branches.ts';
import {
  applyRunEvent,
  creditsIn,
  groupMessages,
  newRun,
  visibleRun,
  type ActiveRun,
} from '../src/run-view.ts';

const uuid = (n: number): Uuid => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const RUN = uuid(1);
const CONVERSATION = uuid(2);
const at = '2026-12-23T04:00:00.000Z';

type Body = {
  [K in RunEvent['kind']]: Pick<Extract<RunEvent, { kind: K }>, 'kind' | 'payload'>;
}[RunEvent['kind']];
const events = (...bodies: Body[]): RunEvent[] =>
  bodies.map((body, index) => ({ ...body, runId: RUN, seq: index + 1, timestamp: at }));
const start: ActiveRun = { ...newRun('mock-model-a'), runId: RUN, conversationId: CONVERSATION };
const play = (...bodies: Body[]): ActiveRun => events(...bodies).reduce(applyRunEvent, start);

const message = (n: number, change: Partial<Message> = {}): Message => ({
  id: uuid(n),
  conversationId: CONVERSATION,
  role: 'assistant',
  contentParts: [{ type: 'text', text: `Teks ${n}` }],
  createdAt: at,
  parentId: null,
  modelId: 'mock-model-a',
  mode: 'mock',
  ...change,
});
const stateWith = (conversations: Uuid[], messages: Message[] = []): LocalState => ({
  schemaVersion: 2,
  epoch: uuid(9),
  origin: 'new',
  projects: [],
  conversations: conversations.map((id) => ({
    id,
    projectId: null,
    title: 'Judul',
    mode: 'mock',
    createdAt: at,
    updatedAt: at,
  })),
  messages,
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
  draft: { text: '', taskType: 'ask', modelId: null, editId: uuid(8) },
  simulatedCreditBalance: simulatedCredits(1_000),
});

describe('applyRunEvent', () => {
  it('joins text by answer and keeps a failed one next to the others', () => {
    const run = play(
      {
        kind: 'answer.started',
        payload: { messageId: uuid(11), modelId: 'mock-model-a', stage: null },
      },
      {
        kind: 'answer.started',
        payload: { messageId: uuid(12), modelId: 'mock-model-b', stage: null },
      },
      { kind: 'text.delta', payload: { messageId: uuid(12), text: 'Halo' } },
      { kind: 'text.delta', payload: { messageId: uuid(11), text: 'Sa' } },
      { kind: 'text.delta', payload: { messageId: uuid(11), text: 'tu' } },
      {
        kind: 'answer.failed',
        payload: {
          messageId: uuid(12),
          error: {
            code: 'PROVIDER_TIMEOUT',
            humanMessage: 'x',
            requestId: uuid(3),
            retryable: true,
            details: {},
          },
        },
      },
    );
    expect(
      run.answers.map(({ modelId, text, status }) => [modelId, text, status] as const),
    ).toEqual([
      ['mock-model-a', 'Satu', 'running'],
      ['mock-model-b', 'Halo', 'failed'],
    ]);
  });

  it('applies a replayed event once and ignores another run', () => {
    const [first, second] = events(
      { kind: 'text.delta', payload: { messageId: uuid(11), text: 'a' } },
      { kind: 'text.delta', payload: { messageId: uuid(11), text: 'b' } },
    ) as [RunEvent, RunEvent];
    const played = [first, second, first, second, { ...second, runId: uuid(77), seq: 3 }];
    expect(played.reduce(applyRunEvent, start).answers[0]?.text).toBe('ab');
  });

  it('updates a stage in place and records the decision', () => {
    const progress = (stage: string, completedSteps: number | null): Body => ({
      kind: 'tool.progress',
      payload: {
        toolCallId: uuid(5),
        stage,
        completedSteps,
        totalSteps: completedSteps === null ? null : 4,
      },
    });
    const approval: Body = {
      kind: 'tool.approval_required',
      payload: {
        toolCallId: uuid(5),
        action: 'Submit',
        destination: null,
        worstCaseCharge: null,
        expiresAt: at,
      },
    };
    expect(play(progress('opening_page', null), approval).approval?.toolCallId).toBe(uuid(5));
    const run = play(
      progress('opening_page', null),
      progress('reading_page', 1),
      progress('reading_page', 2),
      approval,
      { kind: 'tool.decided', payload: { toolCallId: uuid(5), outcome: 'denied' } },
    );
    expect(run.approval).toBeNull();
    expect(run.steps).toEqual([
      { kind: 'progress', stage: 'opening_page', completed: null, total: null },
      { kind: 'progress', stage: 'reading_page', completed: 2, total: 4 },
      { kind: 'decision', outcome: 'denied' },
    ]);
  });

  it('collects the plan, the log and the pages, and knows until when a pause lasts', () => {
    const steps = [
      { action: { type: 'read' }, needsApproval: false },
      { action: { type: 'submit', target: 'Daftar' }, needsApproval: true },
    ] as const;
    const step = {
      index: 0,
      action: { type: 'read' },
      outcome: 'done',
      reason: null,
      screenshotId: null,
    } as const;
    const source = {
      url: 'http://192.168.1.1/admin',
      title: null,
      outcome: 'blocked',
      reason: 'address_not_allowed',
    } as const;
    const told: Body[] = [
      { kind: 'browser.planned', payload: { toolCallId: uuid(3), steps: [...steps] } },
      { kind: 'browser.step', payload: { toolCallId: uuid(3), step } },
      { kind: 'source.checked', payload: { source } },
      { kind: 'run.paused', payload: { expiresAt: at } },
    ];
    expect(play(...told)).toMatchObject({
      plan: steps,
      log: [step],
      sources: [source],
      pausedUntil: at,
    });
    expect(play(...told, { kind: 'run.resumed', payload: {} }).pausedUntil).toBeNull();
    const ended = play(...told, { kind: 'run.cancelled', payload: { reason: 'timeout' } });
    expect(ended.pausedUntil).toBeNull();

    // A stored answer has the same log, so it is shown once.
    const stored = message(4, { runId: RUN, contentParts: [{ type: 'browser_step', step }] });
    const branch = branchOf([], null);
    const state = stateWith([CONVERSATION], [stored]);
    expect(visibleRun(play(...told), state, CONVERSATION, branch)).toMatchObject({
      plan: null,
      log: [],
      sources: [],
    });
  });

  it('asks for no approval once the run has ended', () => {
    const run = play(
      {
        kind: 'tool.approval_required',
        payload: {
          toolCallId: uuid(5),
          action: 'Submit',
          destination: null,
          worstCaseCharge: null,
          expiresAt: at,
        },
      },
      { kind: 'run.cancelled', payload: { reason: 'user' } },
    );
    expect(run.approval).toBeNull();
  });
});

describe('visibleRun', () => {
  const run = play({ kind: 'text.delta', payload: { messageId: uuid(11), text: 'Rahasia' } });
  const branch = { turns: new Map() };

  it('shows a run only in its own conversation, and a stored answer only once', () => {
    const state = stateWith([CONVERSATION, uuid(4)]);
    expect(visibleRun(run, state, CONVERSATION, branch)?.answers).toHaveLength(1);
    expect(visibleRun(run, state, uuid(4), branch)).toBeNull();
    expect(visibleRun(run, state, null, branch)).toBeNull();
    const stored = stateWith([CONVERSATION], [message(11)]);
    expect(visibleRun(run, stored, CONVERSATION, branch)?.answers).toEqual([]);
  });

  it('shows a created file once, also while the stored answer already names it', () => {
    const artifact = { id: uuid(50) } as Artifact;
    const withFile = { ...run, artifacts: [artifact] };
    const naming = (runId: Uuid): LocalState =>
      stateWith(
        [CONVERSATION],
        [message(11, { runId, contentParts: [{ type: 'artifact_ref', artifactId: artifact.id }] })],
      );
    const shownIn = (state: LocalState) =>
      visibleRun(withFile, state, CONVERSATION, branch)?.artifacts;
    expect(shownIn(stateWith([CONVERSATION]))).toEqual([artifact]);
    expect(shownIn(naming(RUN))).toEqual([]);
    // A prepared sample can be in an earlier answer as well.
    expect(shownIn(naming(uuid(7)))).toEqual([artifact]);
  });

  it('shows an answer only on the branch of its question', () => {
    const question = (n: number) => message(n, { role: 'user', modelId: null });
    const messages = [question(21), question(22)];
    const state = stateWith([CONVERSATION], messages);
    const answering = { ...run, questionId: uuid(22) };
    const on = (n: number) => branchOf(messages, uuid(n));
    expect(visibleRun(answering, state, CONVERSATION, on(22))?.answers).toHaveLength(1);
    expect(visibleRun(answering, state, CONVERSATION, on(21))).toBeNull();
  });

  it('never brings a deleted conversation back, whatever events still arrive', () => {
    const deleted = stateWith([]);
    const late = events(
      { kind: 'run.started', payload: { modelId: 'mock-model-a', mode: 'mock' } },
      { kind: 'text.delta', payload: { messageId: uuid(11), text: ' lagi' } },
      { kind: 'text.delta', payload: { messageId: uuid(12), text: 'baru' } },
      { kind: 'run.cancelled', payload: { reason: 'deleted' } },
    );
    let current = run;
    for (const event of [...late, ...late]) {
      current = applyRunEvent(current, event);
      expect(visibleRun(current, deleted, CONVERSATION, branch)).toBeNull();
    }
  });
});

describe('branchOf', () => {
  const ask = (n: number, parent: number | null) =>
    message(n, { role: 'user', modelId: null, parentId: parent === null ? null : uuid(parent) });
  const reply = (n: number, parent: number) => message(n, { parentId: uuid(parent) });
  const shown = (messages: Message[], chosen: number | null = null): number[] =>
    branchOf(messages, chosen === null ? null : uuid(chosen)).messages.map(({ id }) =>
      Number(id.slice(-12)),
    );
  /** 11 ─ 12 ─ 13 ─ 14, 15 is another version of 13, 17 of 11, and 19 follows 17. */
  const tree = [
    ask(11, null),
    reply(12, 11),
    ask(13, 12),
    reply(14, 13),
    ask(15, 12),
    reply(16, 15),
    ask(17, null),
    reply(18, 17),
    ask(19, 18),
  ];

  it('shows the branch of the newest question without a choice, or if the choice is gone', () => {
    expect(shown(tree)).toEqual([17, 18, 19]);
    expect(shown(tree, 99)).toEqual([17, 18, 19]);
    expect(shown([])).toEqual([]);
  });

  it('follows the chosen question to what was asked last after it', () => {
    expect(shown(tree, 11)).toEqual([11, 12, 15, 16]);
    expect(shown(tree, 13)).toEqual([11, 12, 13, 14]);
    expect(branchOf(tree, uuid(11)).lastQuestionId).toBe(uuid(15));
    // The message that the next question follows.
    expect(shown(tree, 13).at(-1)).toBe(14);
  });

  it('names all versions of a question and the message that a new one follows', () => {
    const { turns } = branchOf(tree, uuid(13));
    expect(turns.get(uuid(11))).toMatchObject({
      versions: [uuid(11), uuid(17)],
      parentId: null,
    });
    expect(turns.get(uuid(13))).toMatchObject({
      versions: [uuid(13), uuid(15)],
      previousId: uuid(11),
      parentId: uuid(12),
    });
    expect(turns.size).toBe(2);
  });

  it('keeps versions together that follow different answers to the same question', () => {
    const messages = [ask(11, null), reply(12, 11), reply(13, 11), ask(14, 12), ask(15, 13)];
    expect(shown(messages, 14)).toEqual([11, 12, 13, 14]);
    expect(branchOf(messages, uuid(14)).turns.get(uuid(14))?.versions).toEqual([
      uuid(14),
      uuid(15),
    ]);
  });

  it('shows data of an older version in one line, as it was', () => {
    // Asked in two tabs at once: the second question follows the first one, not its answer.
    const twoTabs = [ask(11, null), reply(13, 11), ask(12, 11), reply(14, 12), ask(15, 14)];
    expect(shown(twoTabs)).toEqual([11, 13, 12, 14, 15]);
    // The parents were lost when another tab saved last.
    const lost = [ask(11, 80), reply(12, 81), ask(13, 82), reply(14, 13)];
    expect(shown(lost)).toEqual([11, 12, 13, 14]);
    const { turns } = branchOf(lost, null);
    expect([...turns.values()].every(({ versions }) => versions.length === 1)).toBe(true);
    // A new version must name a message that is stored.
    expect(turns.get(uuid(13))?.parentId).toBe(uuid(12));
  });

  it('ends even if the stored parents form a circle', () => {
    expect(shown([ask(11, 12), ask(12, 11)])).toEqual([11, 12]);
  });
});

describe('groupMessages', () => {
  it('puts only the answers of one comparison side by side', () => {
    const groups = groupMessages([
      message(1, { role: 'user', modelId: null }),
      message(2, { runId: uuid(21) }),
      message(3, { runId: uuid(21) }),
      // Answered again, so another run.
      message(4, { runId: uuid(22) }),
      message(5, { runId: uuid(23), stage: 'draft' }),
      message(6, { runId: uuid(23), stage: 'critique' }),
      // Stored before answers had a run ID.
      message(7),
      message(8),
    ]);
    expect(groups.map((group) => group.length)).toEqual([1, 2, 1, 1, 1, 1, 1]);
  });
});

it('names the cost of an answer only in credits, also zero, and never real money as zero', () => {
  expect(creditsIn(message(3))).toBeNull();
  for (const amount of [0, 5]) {
    const charge = { kind: 'simulated', simulatedCredits: simulatedCredits(amount) } as const;
    expect(creditsIn(message(3, { charge }))).toBe(amount);
  }
  const charge = { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(5) } as const;
  expect(creditsIn(message(3, { charge }))).toBeNull();
});
