import type { Fitting, Replacements } from './preferences.tsx';

const TEXTS = {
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
  'view.projectsIntro': 'server.projectsIntro',
  'consent.memoryTitle': 'memory.askTitle',
  'consent.memoryAllow': 'memory.allow',
  'consent.memoryDeclined': 'memory.declined',
  'consent.memoryStatusOn': 'memory.statusOn',
  'consent.memoryStatusOff': 'memory.statusOff',
  'consent.withdrawTitle': 'memory.withdrawTitle',
  'consent.withdrawConfirm': 'memory.withdrawConfirm',
  'consent.withdrawn': 'memory.withdrawn',
  'temporary.endsDemo': 'temporary.ends',
  'note.deleteBody': 'memory.noteDelete',
  'composer.useNotes': 'context.useProject',
  // Here it always means that the consent on the screen was not the newest one.
  'error.forbidden': 'memory.changed',
  'view.documentsIntro': 'created.intro',
  'view.studioIntro': 'created.mediaIntro',
  'stage.building_file': 'created.building',
  'stage.rendering': 'media.rendering',
  'view.conversationsIntro': 'server.conversationsIntro',
  'billing.lowBalance': 'server.notEnough',
  'error.quotaExceeded': 'server.notEnough',
  'error.unknownUsage': 'server.unknownUsage',
  'error.serverFailed': 'server.noAnswer',
  'error.stateReset': 'server.stateReset',
  'error.validationFailed': 'server.unreadable',
} as const satisfies Replacements;

/** Where the demo speaks of data that never leaves the browser, this page says what is true here. */
export const SERVER_TEXTS: Replacements = TEXTS satisfies Fitting<typeof TEXTS>;
