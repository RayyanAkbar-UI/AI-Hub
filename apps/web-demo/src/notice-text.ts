import { SCHEDULE_LIMITS, WORKFLOW_LIMITS, type Locale } from '@ai-hub/contracts';
import type { Translate } from '@ai-hub/i18n';
import { realCostText, realEndingText, realReasonText } from './real-answers.ts';
import { failureMessage } from './reason-text.ts';
import type { Notice, RunEnding } from './use-workspace.ts';

export const isErrorNotice = (notice: Notice | null): boolean =>
  notice?.kind === 'error' ||
  notice?.kind === 'empty_prompt' ||
  notice?.kind === 'not_started' ||
  notice?.kind === 'approval_late' ||
  notice?.kind === 'pause_refused' ||
  notice?.kind === 'pause_over' ||
  notice?.kind === 'project_limit' ||
  notice?.kind === 'note_limit' ||
  notice?.kind === 'item_gone' ||
  notice?.kind === 'workflow_limit' ||
  notice?.kind === 'workflow_unsaved' ||
  notice?.kind === 'instruction_limit' ||
  notice?.kind === 'instruction_unsaved' ||
  notice?.kind === 'export_failed' ||
  notice?.kind === 'workflow_changed' ||
  notice?.kind === 'workflow_run_limit' ||
  notice?.kind === 'schedule_unsaved' ||
  notice?.kind === 'schedule_limit' ||
  notice?.kind === 'schedule_workflow_gone' ||
  notice?.kind === 'schedule_superseded' ||
  notice?.kind === 'schedule_decided' ||
  notice?.kind === 'schedule_changed' ||
  notice?.kind === 'schedule_gone' ||
  notice?.kind === 'workflow_balance' ||
  notice?.kind === 'workflow_balance_unknown' ||
  (notice?.kind === 'ended' &&
    (typeof notice.ending === 'object' || notice.ending === 'not_stored')) ||
  notice?.kind === 'real_refused' ||
  notice?.kind === 'real_lost' ||
  (notice?.kind === 'real_ended' &&
    (notice.failure !== null ||
      notice.cost.kind === 'held' ||
      typeof notice.ending === 'object' ||
      !['completed', 'cut_off', 'stopped', 'deleted'].includes(notice.ending)));

const endingText = (t: Translate, locale: Locale, ending: RunEnding): string => {
  switch (ending) {
    case 'completed':
      return t('server.runCompleted');
    case 'not_stored':
      return t('server.runNotStored');
    case 'user':
      return t('server.runStopped');
    case 'deleted':
      return t('server.runDeleted');
    case 'timeout':
      return t('server.runTimedOut');
    case 'budget':
      return t('server.runOverBudget');
    case 'reset':
      return t('error.stateReset');
    default:
      return noticeText(t, locale, ending);
  }
};

const creditsText = (
  t: Translate,
  credits: Extract<Notice, { kind: 'ended' }>['credits'],
): string => {
  if (!credits) return t('server.runCreditsUnknown');
  const { held, used, released } = credits;
  return held > 0 ? t('server.runHeld', { held }) : t('server.runCredits', { used, released });
};

export const noticeText = (t: Translate, locale: Locale, notice: Notice): string => {
  switch (notice.kind) {
    case 'completed':
      return t('run.completed', { credits: notice.credits });
    case 'ended':
      // Complete sentences, so their order is the same in every language.
      return [
        endingText(t, locale, notice.ending),
        ...(notice.openAction === 'missed' ? [t('server.actionMissed')] : []),
        ...(notice.openAction === 'unknown' ? [t('server.actionUnknown')] : []),
        creditsText(t, notice.credits),
      ].join(' ');
    case 'real_ended':
      return [
        realEndingText(t, notice.ending),
        ...(notice.failure ? [noticeText(t, locale, notice.failure)] : []),
        realCostText(t, locale, notice.cost),
      ].join(' ');
    case 'real_refused':
      return realReasonText(t, notice.reason);
    case 'real_lost':
      return t('real.lostStart');
    case 'not_started':
      return t('server.notStarted');
    case 'estimate_changed':
      return t('billing.estimateChanged', { credits: notice.credits });
    case 'cancelled':
      switch (notice.reason) {
        case 'deleted':
          return t('run.deleted');
        case 'timeout':
          return t('run.timedOut');
        case 'budget':
          return t('run.overBudget');
        case 'reset':
          return t('error.stateReset');
        case 'user':
          return t('run.cancelled');
      }
      break;
    case 'empty_prompt':
      return t('composer.emptyPrompt');
    case 'reset_done':
      return t('reset.done');
    case 'reset_elsewhere':
      return t(notice.taskStopped ? 'reset.elsewhereStopped' : 'reset.elsewhere');
    case 'downloaded':
      return t('artifact.downloaded', { name: notice.name });
    case 'conversation_deleted':
      return t('history.deleted');
    case 'project_created':
      return t('project.created');
    case 'project_deleted':
      return t('project.deleted');
    case 'note_saved':
      return t('note.saved');
    case 'note_declined':
      return t('consent.memoryDeclined');
    case 'note_deleted':
      return t('note.deleted');
    case 'consent_withdrawn':
      return t('consent.withdrawn');
    case 'file_deleted':
      return t('file.deleted');
    case 'project_limit':
      return t('memory.projectLimit');
    case 'note_limit':
      return t('memory.noteLimit');
    case 'item_gone':
      return t('memory.itemGone');
    case 'instruction_saved':
      return t('instruction.saved');
    case 'instruction_declined':
      return t('instruction.declined');
    case 'instruction_deleted':
      return t('instruction.deleted');
    case 'instruction_limit':
      return t('instruction.limit');
    case 'instruction_unsaved':
      return t('instruction.unsaved');
    case 'consent_kept':
      return t('consent.outdatedDeclined');
    case 'temporary_ended':
      return t('temporary.ended');
    case 'exported':
      return t('export.done');
    case 'export_failed':
      return t('export.failed');
    case 'workflow_saved':
      return t('workflow.savedNotice');
    case 'workflow_deleted':
      return t('workflow.deletedNotice');
    case 'workflow_limit':
      return t('workflow.limit', { count: WORKFLOW_LIMITS.workflows });
    case 'workflow_unsaved':
      return t('workflow.unsavedNotice');
    case 'workflow_changed':
      return t('workflow.changedNotice');
    case 'workflow_run_limit':
      return t('workflow.runLimit');
    case 'schedule_saved':
      return t('schedule.savedNotice');
    case 'schedule_deleted':
      return t('schedule.deletedNotice');
    case 'schedule_on':
      return t('schedule.turnedOn');
    case 'schedule_off':
      return t('schedule.turnedOff');
    case 'schedule_skipped':
      return t('schedule.skippedNotice');
    case 'schedule_unsaved':
      return t('schedule.unsavedNotice');
    case 'schedule_limit':
      return t('schedule.limit', { count: SCHEDULE_LIMITS.schedules });
    case 'schedule_workflow_gone':
      return t('schedule.workflowGone');
    case 'schedule_superseded':
      return t('schedule.superseded');
    case 'schedule_decided':
      return t('schedule.alreadyDecided');
    case 'schedule_changed':
      return t('schedule.changedNotice');
    case 'schedule_gone':
      return t('schedule.goneNotice');
    case 'workflow_run_deleted':
      return t('workflow.runDeleted');
    case 'workflow_balance_unknown':
      return t('workflow.balanceUnknown');
    case 'workflow_balance':
      return t('workflow.balanceChanged');
    case 'approval_late':
      return t('approval.late');
    case 'pause_refused':
      return t('pause.refused');
    case 'pause_over':
      return t('pause.over');
    case 'error':
      if (notice.code === 'storage') return t('error.storage');
      return failureMessage(t, notice.code);
  }
};
