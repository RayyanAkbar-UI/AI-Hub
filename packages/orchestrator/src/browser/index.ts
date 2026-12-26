import {
  BROWSER_LIMITS,
  BrowserPlanSchema,
  type AiHubError,
  type Artifact,
  type BrowserAction,
  type BrowserPlanStep,
  type BrowserStepResult,
  type Capability,
  type DemoStage,
  type ErrorCode,
  type Locale,
  type Uuid,
} from '@ai-hub/contracts';
import { browserReport, fieldLabel, submitAction, type ApprovalOutcome } from '@ai-hub/fixtures';
import { checkClaims } from '../research/check-claims.ts';
import { readClaims, readList } from '../research/proposal.ts';
import type { ReadPage } from '../research/read-sources.ts';
import type { ReportWork } from '../report.ts';
import type { EventBody } from '../run-task.ts';
import type { ActResult, BrowserWorker, NotDone, PreparedForm } from './worker.ts';

/** Holds a task before its next action, if the person wants that. */
export interface Pausing {
  /** Resolves at once, or when the person goes on. Also resolves if the task is stopped. */
  readonly next: () => Promise<void>;
  /** From now on there is no next action, so the task cannot be paused any more. */
  readonly last: () => void;
}

/** The controlled browser of one task. */
export interface BrowserWork {
  readonly open: BrowserWorker['open'];
  /** Throws AiHubError if there is no room for a file. */
  readonly checkRoom: () => Promise<void>;
  /** Stores a screenshot as a created file of the person. `count` starts at 1. */
  readonly storeScreenshot: (image: Uint8Array, count: number) => Promise<Artifact>;
}

export interface BrowserTask {
  readonly work: BrowserWork;
  readonly toolCallId: Uuid;
  readonly capability: Capability;
  readonly locale: Locale;
  readonly signal: AbortSignal;
  readonly now: () => Date;
  readonly wait: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  readonly pausing: Pausing;
  readonly approvalLimitMs: number;
  readonly fail: (code: ErrorCode, humanMessage: string, retryable?: boolean) => AiHubError;
  /** What the model wants to do, as text that nobody has checked. */
  readonly propose: () => Promise<string>;
  readonly decision: (toolCallId: Uuid) => Promise<ApprovalOutcome>;
}

/** The fields of an approval, as in the contract. */
const MAX_FIELDS = 20;
const MAX_FIELD_LABEL = 200;
const MAX_FIELD_VALUE = 500;
const MAX_DESTINATION = 500;
const MAX_ACTION = 500;

/**
 * The plan of a model, or undefined if it cannot be carried out as a whole. Too many steps are not
 * cut off, because half a plan is something that nobody has planned. A task sends one form at most.
 * What needs an approval is decided here and never by the model.
 */
export const readBrowserPlan = (proposal: string): readonly BrowserPlanStep[] | undefined => {
  const actions = readList(proposal, 'actions');
  const plan = BrowserPlanSchema.safeParse(
    actions?.map((action) => ({
      action,
      needsApproval:
        action !== null && typeof action === 'object' && Reflect.get(action, 'type') === 'submit',
    })),
  );
  if (!plan.success) return undefined;
  const count = (type: BrowserAction['type']): number =>
    plan.data.filter(({ action }) => action.type === type).length;
  return count('screenshot') <= BROWSER_LIMITS.screenshots && count('submit') <= 1
    ? plan.data
    : undefined;
};

const STAGES: Partial<Record<BrowserAction['type'], DemoStage>> = {
  open: 'opening_page',
  follow_link: 'opening_page',
  read: 'reading_page',
};

/** Everything that is sent has to be shown, so a form that is too large cannot be approved. */
const approvalOf = (
  { destination, button, fields }: PreparedForm,
  locale: Locale,
): { action: string; destination: string; fields: { label: string; value: string }[] } | null => {
  const approval = {
    action: submitAction(button, locale),
    destination,
    fields: fields.map((field) => ({ label: fieldLabel(field, locale), value: field.value })),
  };
  const isShown =
    approval.action.length <= MAX_ACTION &&
    destination.length <= MAX_DESTINATION &&
    fields.length <= MAX_FIELDS &&
    approval.fields.every(
      ({ label, value }) => label.length <= MAX_FIELD_LABEL && value.length <= MAX_FIELD_VALUE,
    );
  return isShown ? approval : null;
};

export interface BrowserLog {
  readonly steps: readonly BrowserStepResult[];
  readonly pages: readonly ReadPage[];
}

/**
 * Carries out the plan of a model, one action after the other, and ends at the first one that was not
 * done: the next ones were planned for a page that is not there. Returns undefined after a stop.
 */
export async function* browse(
  task: BrowserTask,
): AsyncGenerator<EventBody, BrowserLog | undefined> {
  const { work, toolCallId, locale, signal, now, wait, pausing, fail } = task;
  const isStopped = (): boolean => signal.aborted;

  yield { kind: 'tool.requested', payload: { toolCallId, capability: task.capability } };
  await pausing.next();
  if (isStopped()) return undefined;
  const plan = readBrowserPlan(await task.propose());
  if (isStopped()) return undefined;
  if (!plan) throw fail('PROVIDER_FAILED', 'The model sent a plan that cannot be used', true);
  if (plan.some(({ action }) => action.type === 'screenshot')) await work.checkRoom();
  yield { kind: 'browser.planned', payload: { toolCallId, steps: [...plan] } };

  /** Of the time that the browser may work. Pauses and approvals do not count. */
  let remainingMs = BROWSER_LIMITS.seconds * 1_000;
  const ended = new AbortController();
  const ends = AbortSignal.any([signal, ended.signal]);
  /** Undefined if the time is over or the task was stopped. */
  const within = async <T>(job: Promise<T>): Promise<T | undefined> => {
    const done = new AbortController();
    const start = now().getTime();
    try {
      const over = wait(remainingMs, AbortSignal.any([signal, done.signal])).then(() => undefined);
      // Whoever comes too late must not end the program.
      job.catch(() => undefined);
      return await Promise.race([job, over]);
    } finally {
      done.abort();
      remainingMs = Math.max(0, remainingMs - (now().getTime() - start));
    }
  };

  const steps: BrowserStepResult[] = [];
  const pages: ReadPage[] = [];
  let screenshots = 0;
  const opening = work.open(ends);
  try {
    let session: Awaited<typeof opening> | undefined;
    try {
      session = await within(opening);
    } catch {
      if (isStopped()) return undefined;
      throw fail('SERVER_FAILED', 'The browser could not be started', true);
    }
    if (isStopped()) return undefined;
    if (!session) throw fail('SERVER_FAILED', 'The browser did not start in time', true);
    const browser = session;

    const timeout: NotDone = { outcome: 'failed', reason: 'timeout' };
    /** An unexpected error says nothing about the page that a person could use. */
    const attempt = async <T>(job: () => Promise<T>): Promise<T | NotDone> => {
      if (remainingMs === 0) return timeout;
      try {
        return (await within(job())) ?? timeout;
      } catch {
        return { outcome: 'failed', reason: 'page_error' };
      }
    };

    for (const [index, { action }] of plan.entries()) {
      const isOver = steps.some(({ outcome }) => outcome !== 'done');
      const step = (
        result: Pick<BrowserStepResult, 'outcome'> & Partial<Pick<BrowserStepResult, 'reason'>>,
        screenshotId: Uuid | null = null,
      ): EventBody => {
        const { outcome, reason = null } = result;
        const told: BrowserStepResult = { index, action, outcome, reason, screenshotId };
        steps.push(told);
        return { kind: 'browser.step', payload: { toolCallId, step: told } };
      };
      if (isOver) {
        yield step({ outcome: 'skipped' });
        continue;
      }
      await pausing.next();
      if (isStopped()) return undefined;
      const progress = (stage: DemoStage): EventBody => ({
        kind: 'tool.progress',
        payload: { toolCallId, stage, completedSteps: index, totalSteps: plan.length },
      });
      const stage = STAGES[action.type];
      if (stage) yield progress(stage);

      let result: ActResult;
      if (action.type === 'submit') {
        const form = await attempt(() => browser.prepareForm(action.target));
        if (isStopped()) return undefined;
        if ('outcome' in form) {
          yield step(form);
          continue;
        }
        const approval = approvalOf(form, locale);
        if (!approval) {
          yield step({ outcome: 'blocked', reason: 'sensitive_action' });
          continue;
        }
        yield {
          kind: 'tool.approval_required',
          payload: {
            toolCallId,
            ...approval,
            worstCaseCharge: null,
            expiresAt: new Date(now().getTime() + task.approvalLimitMs).toISOString(),
          },
        };
        const outcome = await task.decision(toolCallId);
        if (isStopped()) return undefined;
        yield { kind: 'tool.decided', payload: { toolCallId, outcome } };
        if (isStopped()) return undefined;
        if (outcome !== 'approved') {
          yield step({ outcome: 'denied' });
          continue;
        }
        yield progress('submitting_form');
        if (isStopped()) return undefined;
        result = await attempt(() => browser.sendForm());
      } else result = await attempt(() => browser.act(action));
      if (isStopped()) return undefined;

      let screenshotId: Uuid | null = null;
      if (result.outcome === 'done' && action.type === 'screenshot') {
        if (result.image) {
          screenshots += 1;
          // If there is no room, the task ends with that error, as for every other file.
          const artifact = await work.storeScreenshot(result.image, screenshots);
          screenshotId = artifact.id;
          yield { kind: 'artifact.ready', payload: { artifact } };
        } else result = { outcome: 'failed', reason: 'page_error' };
      }
      if (result.outcome === 'done' && result.page) {
        const { url, title, text } = result.page;
        pages.push({ role: 'data', url, title, text, readAt: now().toISOString() });
      }
      const { outcome } = result;
      yield step(
        result.outcome === 'done' ? { outcome } : { outcome, reason: result.reason },
        screenshotId,
      );
      if (isStopped()) return undefined;
    }
    if (steps.every(({ outcome }) => outcome === 'done')) {
      const [stage, count] = ['reading_page', plan.length] as const;
      yield {
        kind: 'tool.progress',
        payload: { toolCallId, stage, completedSteps: count, totalSteps: count },
      };
    }
    return { steps, pages };
  } finally {
    // Also ends a browser that is still starting.
    ended.abort();
    await opening.then(
      (session) => session.close(),
      () => undefined,
    );
  }
}

export const reportOf = ({ steps, pages: read }: BrowserLog, locale: Locale): ReportWork => {
  // A page that was read twice counts as it was the last time.
  const pages = [...new Map(read.map((page) => [page.url, page])).values()];
  return {
    sources: () => pages.map(({ role, url, title, text }) => ({ role, url, title, text })),
    unused: () => [],
    report: async (proposal, answerId) => {
      const proposed = readClaims(proposal);
      if (!proposed) return undefined;
      const { citations, dropped, overLimit } = await checkClaims(proposed, pages, answerId);
      const counts = { claims: citations.length, dropped, claimsOverLimit: overLimit };
      return { sources: [], citations, ...browserReport(steps, counts, locale) };
    },
  };
};
