import type { Locale, RunEvent, TaskRequest, Uuid } from '@ai-hub/contracts';
import { toolSummary } from '@ai-hub/fixtures';
import { createTaskRecord, planTask, type TaskRecord } from '@ai-hub/orchestrator';

/**
 * What a finished run wrote, in the form in which the demo stores it. The server chooses the IDs
 * of the answers, so they are read from its events. Its credits are not used: they come from the
 * server alone.
 */
export const recordRun = (
  request: TaskRequest,
  events: readonly RunEvent[],
  locale: Locale,
  newId: () => Uuid,
): Pick<TaskRecord, 'answers' | 'citations'> => {
  const plan = planTask(request);
  const known = new Set<Uuid>();
  const answerIds = plan.answers.map(({ modelId, stage }) => {
    const id = events.flatMap(({ kind, payload }) => {
      if (plan.answers.length === 1) return kind === 'text.delta' ? [payload.messageId] : [];
      const isIt =
        kind === 'answer.started' && payload.modelId === modelId && payload.stage === stage;
      return isIt && !known.has(payload.messageId) ? [payload.messageId] : [];
    })[0];
    // Without an event, the answer has no content and is not stored.
    const answerId = id ?? newId();
    known.add(answerId);
    return answerId;
  });
  const record = createTaskRecord(plan, answerIds, (outcome) => toolSummary(outcome, locale));
  for (const event of events) {
    switch (event.kind) {
      case 'run.started':
      case 'usage.reported':
      case 'run.cancelled':
        break;
      case 'run.completed':
        record.finish('completed');
        break;
      case 'run.failed':
        record.finish('failed');
        break;
      default:
        record.apply(event);
    }
  }
  return record;
};
