import {
  microIdr,
  simulatedCredits,
  type Charge,
  type ContentPart,
  type Locale,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { toolSummary } from '@ai-hub/fixtures';
import { createTranslator } from '@ai-hub/i18n';
import type { AnswerRecord } from '@ai-hub/mock-client/local-state';
import { createTaskRecord, planTask } from '@ai-hub/orchestrator';

const ANY_PRICE = {
  priceVersion: 'none',
  charge: { kind: 'simulated', simulatedCredits: simulatedCredits(0) },
} as const;
/** For the plan only. What a real answer has cost comes from the server, or nobody knows it. */
const ANY_REAL_PRICE = {
  priceVersion: 'none',
  charge: { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(0) },
} as const;

/**
 * An action that the person approved, if the run ended before anything was said about it. It never
 * happened, or the form was just being sent, and then nobody knows.
 */
const openAction = (events: readonly RunEvent[], locale: Locale): ContentPart | undefined => {
  const approved = events.find(
    ({ kind, payload }) => kind === 'tool.decided' && payload.outcome === 'approved',
  );
  if (approved?.kind !== 'tool.decided') return undefined;
  const { toolCallId } = approved.payload;
  const isDone = events.some(
    ({ kind, payload }) =>
      // The controlled browser says itself what became of the form.
      (kind === 'browser.step' && payload.step.action.type === 'submit') ||
      (kind === 'tool.progress' &&
        payload.toolCallId === toolCallId &&
        payload.completedSteps !== null &&
        payload.completedSteps === payload.totalSteps),
  );
  if (isDone) return undefined;
  const t = createTranslator(locale);
  const last = events.at(-1);
  // This end is written here, so there may have been events that did not arrive.
  const isUntold = last?.kind === 'run.failed' && last.payload.error.code === 'SERVER_FAILED';
  const isSending = events.some(
    ({ kind, seq, payload }) =>
      kind === 'tool.progress' && seq > approved.seq && payload.stage === 'submitting_form',
  );
  return {
    type: 'tool_call_result',
    toolCallId,
    ...(isSending || isUntold
      ? { outcome: 'failed', summary: t('server.actionUnknown') }
      : { outcome: 'denied', summary: t('server.actionMissed') }),
  };
};

/**
 * What the answer of a real model has cost for good, or undefined if nobody knows it for certain. An
 * amount that is held is not stored, because an administrator may book another one later.
 */
const realCharge = (events: readonly RunEvent[]): Charge | undefined => {
  const last = events.at(-1);
  const code = last?.kind === 'run.failed' ? last.payload.error.code : null;
  if (code === 'UNKNOWN_USAGE') return undefined;
  const reported = events.find((event) => event.kind === 'usage.reported')?.payload.usage
    .totalCharge;
  if (reported) return reported.kind === 'real' ? reported : undefined;
  // The service ends a call that was sent and has no bill as `UNKNOWN_USAGE`. Any other early end
  // means that nothing was sent, unless this page has written the end itself.
  const isUntold =
    code === 'SERVER_FAILED' ||
    (last?.kind === 'run.cancelled' &&
      (last.payload.reason === 'deleted' || last.payload.reason === 'reset'));
  const isEarly = last?.kind === 'run.failed' || last?.kind === 'run.cancelled';
  return isEarly && !isUntold ? ANY_REAL_PRICE.charge : undefined;
};

/**
 * What a finished run wrote, in the form in which the demo stores it. The server chooses the IDs
 * of the answers, so they are read from its events. What they cost is only taken from the server. For
 * simulated answers it has to be complete: otherwise its events do not say what was booked. For the
 * answer of a real model, `realCharge` decides.
 */
export const recordRun = (
  request: TaskRequest,
  events: readonly RunEvent[],
  locale: Locale,
  newId: () => Uuid,
): AnswerRecord => {
  // Only for the answers. The price does not matter here, and this page may not know every model.
  const plan = planTask(request, () => (request.mode === 'live' ? ANY_REAL_PRICE : ANY_PRICE));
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
  const isComplete = events.some(({ kind }) => kind === 'run.completed');
  const total = events.find((event) => event.kind === 'usage.reported')?.payload.usage.totalCharge;
  const cutOff = events.find((event) => event.kind === 'run.completed')?.payload.cutOff;
  const ofRealModel = (): ReturnType<AnswerRecord['answers']> => {
    const { modelId } = request;
    const [answer] = record.answers();
    const charge = realCharge(events);
    // It was stopped before it wrote anything. Its question may have cost something.
    const { charge: _planned, ...known } = answer ?? {
      id: answerIds[0] ?? newId(),
      modelId,
      stage: null,
      contentParts: [],
      ending: 'stopped' as const,
    };
    return [{ ...known, ...(charge && { charge, ...(cutOff && { cutOff }) }) }];
  };
  const answers = (): ReturnType<AnswerRecord['answers']> => {
    if (request.mode === 'live') return ofRealModel();
    return record.answers().map(({ charge: own, ...answer }) => {
      const charge = plan.answers.length === 1 ? total : own;
      return isComplete && own && charge ? { ...answer, charge } : answer;
    });
  };
  const citations = () => record.citations();
  const missed = openAction(events, locale);
  if (!missed) return { answers, citations };
  return {
    citations,
    answers: () => {
      const [first, ...others] = answers();
      if (first) return [{ ...first, contentParts: [...first.contentParts, missed] }, ...others];
      // The run was stopped before it wrote anything else.
      const { modelId } = request;
      const id = answerIds[0] ?? newId();
      return [{ id, modelId, stage: null, contentParts: [missed], ending: 'stopped' }];
    },
  };
};
