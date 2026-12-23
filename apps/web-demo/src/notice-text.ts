import { ERROR_MESSAGE_KEYS, type Translate } from '@ai-hub/i18n';
import type { Notice } from './use-workspace.ts';

export const isErrorNotice = (notice: Notice | null): boolean =>
  notice?.kind === 'error' || notice?.kind === 'empty_prompt';

export const noticeText = (t: Translate, notice: Notice): string => {
  switch (notice.kind) {
    case 'completed':
      return t('run.completed', { credits: notice.credits });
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
    case 'error':
      if (notice.code === 'storage') return t('error.storage');
      if (notice.code === 'unexpected') return t('error.unexpected');
      return t(ERROR_MESSAGE_KEYS[notice.code]);
  }
};
