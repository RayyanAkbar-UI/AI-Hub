import { ERROR_MESSAGE_KEYS, type Translate } from '@ai-hub/i18n';
import type { Notice } from './use-workspace.ts';

export const noticeText = (t: Translate, notice: Notice): string => {
  switch (notice.kind) {
    case 'completed':
      return t('run.completed', { credits: notice.credits });
    case 'cancelled':
      return t('run.cancelled');
    case 'empty_prompt':
      return t('composer.emptyPrompt');
    case 'reset_done':
      return t('reset.done');
    case 'reset_elsewhere':
      return t(notice.taskStopped ? 'reset.elsewhereStopped' : 'reset.elsewhere');
    case 'downloaded':
      return t('artifact.downloaded', { name: notice.name });
    case 'error':
      if (notice.code === 'storage') return t('error.storage');
      if (notice.code === 'unexpected') return t('error.unexpected');
      return t(ERROR_MESSAGE_KEYS[notice.code]);
  }
};
