import { z } from 'zod';
import { UuidSchema } from './primitives.ts';

/** Limits of one browser task. The worker enforces them, whatever a model asks for. */
export const BROWSER_LIMITS = {
  steps: 12,
  screenshots: 4,
  /** Without the time of a pause or of an open approval. */
  seconds: 120,
  pauseSeconds: 600,
} as const;

const LabelSchema = z.string().trim().min(1).max(200);

/**
 * Everything that a browser task can do. A target is the name that the page shows, never a selector
 * or a script. There is no action for a password, an upload, a payment, the mouse, the keyboard or
 * anything outside the page.
 */
export const BrowserActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('open'), url: z.url({ protocol: /^https?$/ }).max(2_000) }),
  z.strictObject({ type: z.literal('read') }),
  z.strictObject({ type: z.literal('follow_link'), target: LabelSchema }),
  z.strictObject({ type: z.literal('fill'), target: LabelSchema, value: z.string().max(500) }),
  z.strictObject({ type: z.literal('screenshot') }),
  z.strictObject({ type: z.literal('submit'), target: LabelSchema }),
]);
export type BrowserAction = z.infer<typeof BrowserActionSchema>;

/** One planned action. The rules of the worker set `needsApproval`, and never the model. */
export const BrowserPlanStepSchema = z
  .strictObject({ action: BrowserActionSchema, needsApproval: z.boolean() })
  .refine(({ action, needsApproval }) => action.type !== 'submit' || needsApproval, {
    error: 'Nothing is sent without an approval',
    path: ['needsApproval'],
  });
export type BrowserPlanStep = z.infer<typeof BrowserPlanStepSchema>;

export const BrowserPlanSchema = z.array(BrowserPlanStepSchema).min(1).max(BROWSER_LIMITS.steps);

/** What really happened with one action of the plan. */
export const BrowserStepResultSchema = z
  .strictObject({
    /** Its place in the plan, from 0. */
    index: z
      .int()
      .nonnegative()
      .max(BROWSER_LIMITS.steps - 1),
    action: BrowserActionSchema,
    /**
     * `denied`: the person said no or did not decide in time. `blocked`: the rules forbid it.
     * `skipped`: the task ended before it.
     */
    outcome: z.enum(['done', 'denied', 'blocked', 'failed', 'skipped']),
    reason: z
      .enum(['address_not_allowed', 'sensitive_action', 'not_found', 'timeout', 'page_error'])
      .nullable(),
    /** A created file. Only for a screenshot that was taken. */
    screenshotId: UuidSchema.nullable(),
  })
  .refine(({ outcome, reason }) => (outcome === 'blocked' || outcome === 'failed') === !!reason, {
    error: 'Exactly a blocked or failed action has a reason',
    path: ['reason'],
  })
  .refine(
    ({ action, outcome, screenshotId }) =>
      (action.type === 'screenshot' && outcome === 'done') === (screenshotId !== null),
    { error: 'Exactly a screenshot that was taken has a file', path: ['screenshotId'] },
  );
export type BrowserStepResult = z.infer<typeof BrowserStepResultSchema>;
