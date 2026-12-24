import type { Replacements } from './preferences.tsx';

/** Where the demo speaks of data that never leaves the browser, this page says what is true here. */
export const SERVER_TEXTS: Replacements = {
  'app.documentTitle': 'server.documentTitle',
  'about.storage': 'server.aboutStorage',
  'onboarding.dataTitle': 'server.dataTitle',
  'onboarding.dataBody': 'server.aboutStorage',
  'onboarding.dataDelete': 'server.dataDelete',
  'reset.action': 'server.resetAction',
  'reset.title': 'server.resetTitle',
  'reset.body': 'server.resetBody',
  'reset.done': 'server.resetDone',
  'reset.elsewhere': 'server.resetElsewhere',
  'reset.elsewhereStopped': 'server.resetElsewhereStopped',
  'history.deleteBody': 'server.historyDelete',
  'project.deleteBody': 'server.projectDelete',
  'view.conversationsIntro': 'server.conversationsIntro',
  'billing.lowBalance': 'server.notEnough',
  'error.quotaExceeded': 'server.notEnough',
  'error.unknownUsage': 'server.unknownUsage',
  'error.serverFailed': 'server.noAnswer',
  'error.stateReset': 'server.stateReset',
  'error.validationFailed': 'server.unreadable',
};
