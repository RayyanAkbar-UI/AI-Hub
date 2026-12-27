import {
  simulatedCredits,
  type AiHubClient,
  type Charge,
  type LocalState,
  type Uuid,
  type Workflow,
  type WorkflowRun,
} from '@ai-hub/contracts';
import {
  createWorkflowRunner,
  type CarryResult,
  type DryRun,
  type OpenTime,
  type WorkflowRunner,
} from '@ai-hub/workflow';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { refusalOf } from './use-schedules.ts';
import { usePreferences } from './preferences.tsx';
import { simulatedAmount } from './task-request.ts';
import { setEditing } from './unsaved.ts';
import type { ChangeState } from './use-workspace.ts';
import { watchLocks } from './watch-locks.ts';
import type { WorkflowDraft } from './workflow-draft.ts';

/** What an ended task has cost whose events do not say it. Null if nobody knows. */
export type CostOf = (runId: Uuid) => Promise<Charge | null>;

/** What the person has written and not saved. It stays while they look at other views. */
interface Unsaved {
  readonly epoch: Uuid | undefined;
  /** By the workflow, or by `new` and `example`. */
  readonly drafts: Readonly<Record<string, WorkflowDraft>>;
  /** The inputs for the next start, by the workflow. */
  readonly inputs: Readonly<Record<Uuid, string>>;
}

export interface Workflows {
  readonly drafts: Unsaved['drafts'];
  /** Null discards the changes. */
  readonly setDraft: (key: string, draft: WorkflowDraft | null) => void;
  readonly inputs: Unsaved['inputs'];
  readonly setInput: (workflowId: Uuid, input: string) => void;
  /** Refused if another version than `seen` is stored, or if that one is gone. */
  readonly save: (workflow: Workflow, seen: Workflow | undefined) => Promise<boolean>;
  readonly remove: (workflowId: Uuid) => Promise<boolean>;
  readonly removeRun: (runId: Uuid) => Promise<boolean>;
  /** Asks for the cost of every step. Rejects if there is no answer. */
  readonly check: (workflow: Workflow, input: string) => Promise<DryRun>;
  /** Returns the new run, or null if nothing was started. */
  readonly start: (input: {
    readonly workflow: Workflow;
    readonly input: string;
    /** What the person has seen and accepted. */
    readonly plan: DryRun;
    /** The balance on the screen when the person accepted. */
    readonly balance: number;
    /** The time of a schedule that this start decides. */
    readonly planned?: OpenTime | undefined;
  }) => Promise<Uuid | null>;
  readonly decide: (run: WorkflowRun, stepId: Uuid, decision: 'continue' | 'end') => Promise<void>;
  readonly stop: (runId: Uuid) => void;
  /** How many runs this tab carries on. A run of another tab, or one that waits, is not among them. */
  readonly countHere: number;
  /** Ends the runs that this tab carries on at this moment, and no others. */
  readonly stopHere: () => void;
  readonly isStopping: (runId: Uuid) => boolean;
  /** This tab lost the service or the storage, and nothing goes on until `resume`. */
  readonly isInterrupted: (run: WorkflowRun) => boolean;
  readonly resume: (runId: Uuid) => void;
}

const without = <V>(map: ReadonlyMap<Uuid, V>, id: Uuid): ReadonlyMap<Uuid, V> => {
  const next = new Map(map);
  next.delete(id);
  return next;
};

/** Carries on every open run for as long as the app is on the screen, whatever view it shows. */
export const useWorkflows = (
  client: AiHubClient,
  state: LocalState | null,
  /** Must not change while it is used. */
  costOf: CostOf,
  change: ChangeState,
  /** Only for a service that keeps the credits itself. Null if it does not answer now. */
  readBalance?: () => Promise<number | null>,
): Workflows => {
  const { locale } = usePreferences();
  const runner = useRef<WorkflowRunner | null>(null);
  /** Runs that this tab carries on now, or waits for because another tab does. */
  const active = useRef(new Set<Uuid>());
  /** Runs whose lock this tab holds, so that no other tab carries them on. */
  const held = useRef(new Set<Uuid>());
  const [countHere, setCountHere] = useState(0);
  /** For callbacks that outlive a render. */
  const latest = useRef({ locale, state });
  useEffect(() => {
    latest.current = { locale, state };
  }, [locale, state]);

  const [interrupted, setInterrupted] = useState<ReadonlyMap<Uuid, number>>(new Map());
  const [stopping, setStopping] = useState<ReadonlyMap<Uuid, true>>(new Map());
  const epoch = state?.epoch;
  const [stored, setStored] = useState<Unsaved>({ epoch: undefined, drafts: {}, inputs: {} });
  const unsaved = useMemo(
    // What was written for deleted data is gone with it.
    () => (stored.epoch === epoch ? stored : { epoch, drafts: {}, inputs: {} }),
    [stored, epoch],
  );
  const changeUnsaved = useCallback(
    (next: (current: Unsaved) => Partial<Unsaved>): void =>
      setStored((current) => {
        const base = current.epoch === epoch ? current : { epoch, drafts: {}, inputs: {} };
        return { ...base, ...next(base) };
      }),
    [epoch],
  );

  const isEditing = Object.keys(unsaved.drafts).length > 0;
  useEffect(() => {
    setEditing('workflow', isEditing);
    return () => setEditing('workflow', false);
  }, [isEditing]);

  useEffect(() => {
    const carried = active.current;
    const holding = new Set<Uuid>();
    held.current = holding;
    const own = createWorkflowRunner({
      client,
      locks: watchLocks(navigator.locks, (runId, isHeld) => {
        if (isHeld) holding.add(runId);
        else holding.delete(runId);
        if (held.current === holding) setCountHere(holding.size);
      }),
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
      language: () => ({ uiLocale: latest.current.locale, responseLanguage: 'auto' }),
      costOf,
    });
    runner.current = own;
    return () => {
      own.close();
      runner.current = null;
      carried.clear();
      setCountHere(0);
    };
  }, [client, costOf]);

  /** Remembers where a run was interrupted, so that only the person or another tab goes on. */
  const note = useCallback((runId: Uuid, result: CarryResult): void => {
    if (result.status !== 'interrupted') return;
    const run = latest.current.state?.workflowRuns.find(({ id }) => id === runId);
    if (run) setInterrupted((current) => new Map(current).set(runId, run.revision));
  }, []);

  /** Waits for what `own` says about a run, once for each run. */
  const watch = useCallback(
    (own: WorkflowRunner, runId: Uuid, result: () => Promise<CarryResult>): void => {
      if (runner.current !== own || active.current.has(runId)) return;
      active.current.add(runId);
      void result().then((end) => {
        if (runner.current !== own) return;
        active.current.delete(runId);
        note(runId, end);
      });
    },
    [note],
  );
  const carryOn = useCallback(
    (runId: Uuid, runEpoch: Uuid): void => {
      const own = runner.current;
      if (own) watch(own, runId, () => own.carryOn({ runId, epoch: runEpoch }));
    },
    [watch],
  );

  // New runs, runs from before this page was loaded, and runs of other tabs that may be closed.
  useEffect(() => {
    if (!state) return;
    for (const { id, status, revision } of state.workflowRuns) {
      if (status === 'running' && interrupted.get(id) !== revision) carryOn(id, state.epoch);
    }
  }, [state, interrupted, carryOn, client, costOf]);

  const stop = useCallback(
    (runId: Uuid): void => {
      const own = runner.current;
      if (!own || epoch === undefined) return;
      setStopping((current) => new Map(current).set(runId, true));
      void own.stop({ runId, epoch }).then((result) => {
        if (runner.current !== own) return;
        setStopping((current) => without(current, runId));
        note(runId, result);
      });
    },
    [epoch, note],
  );

  const store = client.workflows;
  return {
    drafts: unsaved.drafts,
    setDraft: useCallback(
      (key, draft) =>
        changeUnsaved(({ drafts }) => {
          const others = Object.entries(drafts).filter(([other]) => other !== key);
          return { drafts: Object.fromEntries(draft ? [...others, [key, draft]] : others) };
        }),
      [changeUnsaved],
    ),
    inputs: unsaved.inputs,
    setInput: useCallback(
      (workflowId, input) =>
        changeUnsaved(({ inputs }) => ({ inputs: { ...inputs, [workflowId]: input } })),
      [changeUnsaved],
    ),
    save: useCallback(
      (workflow, seen) =>
        change(
          async (now) => {
            try {
              await store?.save({ workflow, replaces: seen?.updatedAt ?? null, epoch: now });
            } catch (error) {
              // Shows what is stored now, and with it the notice of the editor.
              await client.loadState().catch(() => undefined);
              throw error;
            }
          },
          'workflow_saved',
          {
            INVALID_INPUT: ({ data }) =>
              data.details.reason === 'workflow_changed' ? 'workflow_changed' : 'workflow_limit',
          },
        ),
      [change, client, store],
    ),
    remove: useCallback(
      (id) => change(async (now) => store?.delete({ id, epoch: now }), 'workflow_deleted'),
      [change, store],
    ),
    removeRun: useCallback(
      (id) => change(async (now) => store?.deleteRun({ id, epoch: now }), 'workflow_run_deleted'),
      [change, store],
    ),
    check: useCallback(
      async (workflow, input) => {
        if (!runner.current || epoch === undefined) throw new Error('The page is not ready');
        void readBalance?.();
        return runner.current.dryRun({ workflow, input, epoch });
      },
      [epoch, readBalance],
    ),
    start: useCallback(
      async ({ workflow, input, plan, balance, planned }) => {
        const outcome: {
          runId: Uuid | null;
          refusal: 'workflow_balance' | 'workflow_balance_unknown' | null;
        } = { runId: null, refusal: null };
        const isDone = await change(
          async (now) => {
            const maxCharge = plan.knownCharge;
            const cost = simulatedAmount(maxCharge);
            const newest = readBalance
              ? await readBalance()
              : (await client.loadState()).simulatedCreditBalance;
            // The balance on the screen may be old, so it never takes the place of an answer.
            if (newest === null) {
              outcome.refusal = 'workflow_balance_unknown';
              return;
            }
            // Too little for one step is never accepted. Too little for all of them together is, if
            // the page has said so.
            if (newest < highestStepCost(plan) || (balance >= cost && newest < cost)) {
              outcome.refusal = 'workflow_balance';
              return;
            }
            const own = runner.current;
            if (!own) return;
            // This tab has the run before another tab can see it and carry it on.
            const { run, result } = await own.start({
              workflow,
              input,
              maxCharge,
              ...(planned && { planned }),
              epoch: now,
            });
            outcome.runId = run.id;
            watch(own, run.id, () => result);
          },
          null,
          { INVALID_INPUT: planned ? refusalOf : 'workflow_run_limit' },
        );
        if (isDone && outcome.refusal) await change(async () => undefined, outcome.refusal);
        return outcome.runId;
      },
      [client, change, readBalance, watch],
    ),
    decide: useCallback(
      async ({ id, revision }, stepId, decision) => {
        await change(
          async (now) =>
            runner.current?.decide({ runId: id, epoch: now, stepId, revision, decision }),
          null,
          { INVALID_INPUT: 'workflow_changed' },
        );
      },
      [change],
    ),
    stop,
    countHere,
    // The locks say it at the click. What is on the screen may be older.
    stopHere: useCallback(() => {
      for (const runId of [...held.current]) stop(runId);
    }, [stop]),
    isStopping: (runId) => stopping.has(runId),
    isInterrupted: ({ id, revision }) => interrupted.get(id) === revision,
    // The effect above carries it on again.
    resume: useCallback((runId) => setInterrupted((current) => without(current, runId)), []),
  };
};

/** What the most expensive step costs at most. With less than that, the workflow cannot end. */
export const highestStepCost = ({ steps }: DryRun): number =>
  Math.max(0, ...steps.map(({ charge }) => (charge ? simulatedAmount(charge) : 0)));

/** For a service that keeps the credits itself. An amount that is still held is not certain. */
export const costFrom =
  (
    creditsOf: (runId: Uuid) => Promise<{ readonly used: number; readonly held: number } | null>,
  ): CostOf =>
  async (runId) => {
    const credits = await creditsOf(runId);
    if (!credits || credits.held > 0) return null;
    return { kind: 'simulated', simulatedCredits: simulatedCredits(credits.used) };
  };
