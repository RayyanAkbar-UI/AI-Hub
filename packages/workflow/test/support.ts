import {
  AiHubError,
  simulatedCredits,
  type AiHubClient,
  type Charge,
  type LocalState,
  type Uuid,
  type Workflow,
  type WorkflowRun,
  type WorkflowStep,
} from '@ai-hub/contracts';
import {
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
  type MockClientOptions,
  type StateStore,
  type TabSignal,
} from '@ai-hub/mock-client';
import { createWorkflowRunner, type WorkflowRunner } from '../src/index.ts';

export const credits = (amount: number): Charge => ({
  kind: 'simulated',
  simulatedCredits: simulatedCredits(amount),
});
export const AT = '2026-12-25T12:00:00.000Z';

type TaskParts = Partial<Omit<Extract<WorkflowStep, { kind: 'task' }>, 'kind'>>;

export const ids = {
  workflow: '00000000-0000-4000-8000-00000000000f',
  first: '00000000-0000-4000-8000-000000000001',
  stop: '00000000-0000-4000-8000-000000000002',
  second: '00000000-0000-4000-8000-000000000003',
  third: '00000000-0000-4000-8000-000000000004',
  fourth: '00000000-0000-4000-8000-000000000005',
} as const;

export const taskStep = (id: Uuid, text: string, parts: TaskParts = {}): WorkflowStep => ({
  id,
  kind: 'task',
  title: `Step ${text}`,
  dependsOn: [],
  taskType: 'ask',
  modelId: 'mock-model-a',
  prompt: [{ type: 'text', text }],
  ...parts,
});

export const approvalStep = (id: Uuid, dependsOn: Uuid[] = []): WorkflowStep => ({
  id,
  kind: 'approval',
  title: 'Go on?',
  dependsOn,
});

export const workflowOf = (...steps: WorkflowStep[]): Workflow => ({
  id: ids.workflow,
  title: 'Weekly report',
  steps,
  createdAt: AT,
  updatedAt: AT,
});

/** A question, a stop, a council that uses its answer, a comparison and a file: 40 credits. */
export const everyKind = workflowOf(
  taskStep(ids.first, 'Summarize this', {
    prompt: [{ type: 'text', text: 'Summarize this' }, { type: 'input' }],
  }),
  approvalStep(ids.stop, [ids.first]),
  taskStep(ids.second, 'Discuss it', {
    taskType: 'council',
    dependsOn: [ids.first],
    prompt: [
      { type: 'text', text: 'Discuss it' },
      { type: 'step_result', stepId: ids.first },
    ],
  }),
  taskStep(ids.third, 'Compare', {
    taskType: 'compare',
    additionalModelIds: ['mock-model-b'],
  }),
  taskStep(ids.fourth, 'Write the report', {
    taskType: 'create',
    outputFormat: 'pdf',
    dependsOn: [ids.second],
    prompt: [
      { type: 'text', text: 'Write the report' },
      { type: 'step_result', stepId: ids.second },
    ],
  }),
);
export const EVERY_KIND_COST = 40;

/** The locks of one browser. A tab that dies lets go of its own. */
export const createLocks = () => {
  const queues = new Map<string, { readonly owner: object; readonly run: () => void }[]>();
  const held = new Map<string, object>();
  const next = (name: string): void => {
    held.delete(name);
    queues.get(name)?.shift()?.run();
  };
  const forTab = (owner: object): Pick<LockManager, 'request'> => {
    const request = (name: string, ...rest: unknown[]): Promise<unknown> => {
      const callback = rest.at(-1) as (lock: unknown) => unknown;
      const { ifAvailable = false, signal } = (rest.length > 1 ? rest[0] : {}) as LockOptions;
      const { promise, resolve, reject } = Promise.withResolvers<unknown>();
      const run = (): void => {
        held.set(name, owner);
        void Promise.resolve(callback({ name }))
          .then(resolve, reject)
          .finally(() => {
            if (held.get(name) === owner) next(name);
          });
      };
      if (!held.has(name)) run();
      else if (ifAvailable) void Promise.resolve(callback(null)).then(resolve, reject);
      else {
        const entry = { owner, run };
        queues.set(name, [...(queues.get(name) ?? []), entry]);
        signal?.addEventListener('abort', () => {
          queues.set(name, queues.get(name)?.filter((one) => one !== entry) ?? []);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }
      return promise;
    };
    return { request } as Pick<LockManager, 'request'>;
  };
  const kill = (owner: object): void => {
    for (const [name, queue] of queues) {
      queues.set(
        name,
        queue.filter((entry) => entry.owner !== owner),
      );
    }
    for (const [name, holder] of [...held]) if (holder === owner) next(name);
  };
  return { forTab, kill };
};

const createBus = () => {
  const members = new Set<{ readonly owner: object; readonly call: () => void }>();
  return (): TabSignal => {
    const owner = {};
    return {
      post: () => {
        for (const member of [...members]) if (member.owner !== owner) queueMicrotask(member.call);
      },
      subscribe: (call) => {
        const member = { owner, call };
        members.add(member);
        return () => members.delete(member);
      },
    };
  };
};

export interface Tab {
  readonly client: AiHubClient;
  readonly runner: WorkflowRunner;
  /** From now on, nothing that this tab does has an effect, and it waits forever. */
  readonly kill: () => void;
  /** Resolves when it is dead. */
  readonly dead: Promise<void>;
}

/** One browser with the demo in it. Its tabs share the stored state and the locks. */
export const createBrowser = (
  shared: StateStore,
  clientOptions: Partial<MockClientOptions> = {},
) => {
  const locks = createLocks();
  const signalFor = createBus();

  const openTab = (
    options: {
      /** Called before and after every access to the stored state. */
      readonly onAccess?: (tab: Tab) => void;
      readonly change?: (client: AiHubClient) => AiHubClient;
    } & Partial<MockClientOptions> = {},
  ): Tab => {
    const { onAccess, change = (client: AiHubClient) => client, ...rest } = options;
    const owner = {};
    const death = Promise.withResolvers<undefined>();
    let isDead = false;
    const step = async (): Promise<void> => {
      onAccess?.(tab);
      if (isDead) await new Promise(() => undefined);
    };
    const signal = signalFor();
    const demo = createMockClient({
      store: {
        read: async () => {
          await step();
          const value = await shared.read();
          await step();
          return value;
        },
        update: async (write) => {
          await step();
          await shared.update((current: unknown) => write(current));
          await step();
        },
      },
      signal: {
        post: () => signal.post(),
        subscribe: (call) =>
          signal.subscribe(() => {
            if (!isDead) call();
          }),
      },
      pause: async () => undefined,
      wait: (_milliseconds, ends) =>
        new Promise((resolve) => ends.addEventListener('abort', () => resolve(), { once: true })),
      ...clientOptions,
      ...rest,
    });
    const client = change(demo);
    const tab: Tab = {
      client,
      runner: createWorkflowRunner({
        client,
        locks: locks.forTab(owner),
        now: () => new Date(AT),
        newId: () => crypto.randomUUID(),
        language: () => ({ uiLocale: 'id', responseLanguage: 'auto' }),
        costOf: demo.costOf,
      }),
      kill: () => {
        isDead = true;
        locks.kill(owner);
        death.resolve(undefined);
      },
      dead: death.promise.then(() => undefined),
    };
    return tab;
  };
  return { openTab };
};

export const runIn = (state: LocalState, runId: Uuid): WorkflowRun => {
  const run = state.workflowRuns.find(({ id }) => id === runId);
  if (!run) throw new Error('The run is not stored');
  return run;
};

export const begin = async (
  { client, runner }: Pick<Tab, 'client' | 'runner'>,
  workflow: Workflow,
  { input = 'My notes', maxCharge = credits(100) } = {},
): Promise<{ readonly runId: Uuid; readonly epoch: Uuid }> => {
  const { epoch } = await client.loadState();
  const { id } = await runner.create({ workflow, input, maxCharge, epoch });
  return { runId: id, epoch };
};

/** Does what a person does who agrees at every stop. */
export const finish = async (
  { client, runner }: Pick<Tab, 'client' | 'runner'>,
  at: { readonly runId: Uuid; readonly epoch: Uuid },
): Promise<void> => {
  for (;;) {
    const result = await runner.carryOn(at);
    if (result.status === 'interrupted') throw result.error;
    if (result.status !== 'waiting') return;
    const run = runIn(await client.loadState(), at.runId);
    const waiting = run.steps.find(({ status }) => status === 'waiting_approval');
    if (!waiting) continue;
    const { stepId } = waiting;
    await runner
      .decide({ ...at, stepId, revision: run.revision, decision: 'continue' })
      .catch((error: unknown) => {
        // Another tab was faster.
        if (!(error instanceof AiHubError) || error.data.code !== 'INVALID_INPUT') throw error;
      });
  }
};

export const spentIn = ({ simulatedCreditBalance }: LocalState): number =>
  INITIAL_SIMULATED_CREDITS - simulatedCreditBalance;

/** The known costs of the steps. */
export const costOf = ({ steps }: WorkflowRun): number =>
  steps.reduce(
    (sum, { charge }) => sum + (charge?.kind === 'simulated' ? charge.simulatedCredits : 0),
    0,
  );

export const statusesOf = ({ steps }: WorkflowRun): string[] => steps.map(({ status }) => status);

/** What a completed run of `everyKind` has left behind, however it got there. */
export const summaryOf = (state: LocalState, runId: Uuid) => {
  const run = runIn(state, runId);
  const questions = state.messages.filter(({ role }) => role === 'user');
  const answers = state.messages.filter(({ role }) => role === 'assistant');
  return {
    status: run.status,
    steps: statusesOf(run),
    cost: costOf(run),
    spent: spentIn(state),
    conversations: state.conversations.length,
    questions: questions.length,
    answers: answers.map(({ stage, ending }) => ending ?? stage ?? 'answer'),
    everyAnswerHasItsTask: answers.every(({ runId: task }) =>
      run.steps.some((step) => step.runId === task),
    ),
  };
};
export const EVERY_KIND_DONE = {
  status: 'completed',
  steps: Array.from({ length: 5 }, () => 'completed'),
  cost: EVERY_KIND_COST,
  spent: EVERY_KIND_COST,
  conversations: 1,
  questions: 4,
  answers: ['answer', 'draft', 'critique', 'synthesis', 'answer', 'answer', 'answer'],
  everyAnswerHasItsTask: true,
};
