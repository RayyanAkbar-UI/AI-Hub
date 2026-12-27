import type { RunEvent } from '@ai-hub/contracts';

/**
 * An action that the person approved, if the run ended before anything was said about it. It never
 * happened (`missed`), or nobody knows whether the form arrived (`unknown`).
 */
export type OpenAction = 'missed' | 'unknown';

/** Whether the service told the end itself. Then it has told everything before it as well. */
const isTold = (last: RunEvent | undefined): boolean =>
  last?.kind === 'run.completed' ||
  (last?.kind === 'run.failed' && last.payload.error.code !== 'SERVER_FAILED') ||
  (last?.kind === 'run.cancelled' &&
    last.payload.reason !== 'reset' &&
    last.payload.reason !== 'deleted');

/** `packages/server-client` stores the same with the conversation. */
export const openActionOf = (events: readonly RunEvent[]): OpenAction | null => {
  const approved = events.find(
    ({ kind, payload }) => kind === 'tool.decided' && payload.outcome === 'approved',
  );
  if (approved?.kind !== 'tool.decided') return null;
  const { toolCallId } = approved.payload;
  let isSending = false;
  for (const { kind, seq, payload } of events) {
    // The controlled browser says itself what became of the form.
    if (kind === 'browser.step' && payload.step.action.type === 'submit') return null;
    if (kind !== 'tool.progress' || payload.toolCallId !== toolCallId) continue;
    const { stage, completedSteps, totalSteps } = payload;
    if (completedSteps !== null && completedSteps === totalSteps) return null;
    if (seq > approved.seq && stage === 'submitting_form') isSending = true;
  }
  return isSending || !isTold(events.at(-1)) ? 'unknown' : 'missed';
};
