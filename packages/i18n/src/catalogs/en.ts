import type { MessageCatalog } from '../types.ts';

export const en = {
  'app.documentTitle': 'AI Hub · Simulated demo',
  'app.skipToContent': 'Skip to main content',
  'app.loading': 'Loading workspace…',

  'nav.header': 'Main bar',
  'nav.newTask': 'New task',
  'nav.ask': 'Ask AI',
  'nav.compare': 'Compare models',
  'nav.create': 'Create document',
  'nav.research': 'Research',
  'nav.projects': 'Projects',
  'nav.studio': 'Studio',
  'nav.agent': 'AI agent',
  'nav.settings': 'Settings',

  'settings.language': 'Language',
  'settings.theme': 'Theme',
  'settings.themeDark': 'Dark',
  'settings.themeLight': 'Light',

  'mode.mock': 'Demo · simulated',
  'mode.local': 'Local AI',
  'mode.live': 'Live AI',
  'mode.mockNotice':
    'Interactive demo – simulated results. No AI model is called and nothing is charged.',

  'billing.demoCredit': 'Demo credits',
  'billing.balance':
    '{credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}',
  'billing.estimate':
    'Estimated usage: {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}}',
  'billing.noRealMoney': 'Demo credits have no cash value and cannot unlock Live mode.',

  'home.title': 'What would you like to work on?',
  'home.intro': 'Write a task to try the workflow with a sample answer.',

  'composer.promptLabel': 'Your instructions',
  'composer.placeholder': 'Ask, compare, or create anything…',
  'composer.hint': 'Enter to run, Shift + Enter for a new line, Escape to stop.',
  'composer.model': 'Model',
  'composer.emptyPrompt': 'Enter a task to run the demo.',

  'run.start': 'Run task',
  'run.stop': 'Stop',
  'run.running': 'Simulation running…',
  'run.completed':
    'Simulation complete. {credits, plural, one {{credits, number} demo credit} other {{credits, number} demo credits}} used.',
  'run.cancelled': 'Simulation stopped. No demo credits were used.',

  'history.title': 'Conversation',
  'empty.history': 'No conversations yet.',
  'history.count':
    '{count, plural, one {{count, number} message saved on this device} other {{count, number} messages saved on this device}}',
  'history.you': 'You',
  'history.sentAt': 'Sent {time}',
  'history.simulatedBadge': 'Simulated',

  'artifact.title': 'Sample file',
  'artifact.description': 'This file is a fixed sample, not an AI result.',
  'artifact.meta':
    '{extension} · {bytes, plural, one {{bytes, number} byte} other {{bytes, number} bytes}}',
  'result.download': 'Download',
  'artifact.downloadNamed': 'Download {name}',
  'artifact.downloaded': '{name} downloaded.',

  'about.title': 'About AI Hub',
  'about.logoAlt': 'AI Hub logo',
  'about.licenses': 'Third-party licenses',
  'about.storage':
    'Tasks, drafts and preferences are stored only in this browser. The data is not encrypted and is not sent anywhere.',

  'reset.action': 'Delete demo data',
  'reset.title': 'Delete demo data?',
  'reset.body':
    'Conversations, drafts and the demo credit balance on this device will be deleted. The language returns to Bahasa Indonesia and the theme to dark. This cannot be undone.',
  'reset.confirm': 'Delete data',
  'reset.cancel': 'Cancel',
  'reset.done': 'Demo data deleted.',
  'reset.elsewhere': 'Demo data was deleted in another tab.',
  'reset.elsewhereStopped': 'Demo data was deleted in another tab. The running task was stopped.',

  'approval.title': 'Review action',
  'approval.deny': 'Deny',
  'approval.approve': 'Approve action',

  'consent.title': 'Data usage consent',

  'error.title': 'Something went wrong',
  'error.invalidInput': 'The request is not valid. Check your input and try again.',
  'error.forbidden': 'You do not have permission to do this.',
  'error.modeDisabled': 'This mode is not enabled.',
  'error.unavailable': 'This feature is not available yet.',
  'error.quotaExceeded': 'Insufficient credits.',
  'error.estimateExpired': 'The estimate has expired. Run the task again.',
  'error.rateLimited': 'Too many requests. Wait a moment and try again.',
  'error.providerTimeout': 'The provider did not respond in time. Try again.',
  'error.jobCancelled': 'The task was stopped.',
  'error.validationFailed':
    'The demo data on this device cannot be read. Delete the demo data to start again.',
  'error.unknownUsage': 'Usage could not be confirmed yet.',
  'error.stateReset': 'The demo data was deleted. Run the task again.',
  'error.appOutdated':
    'A newer version of AI Hub is already in use. Close all AI Hub tabs, then open it again.',
  'error.storage': 'Data cannot be saved on this device. Changes may be lost when the page closes.',
  'error.startup': 'AI Hub could not start because its configuration is unsafe or unknown.',
  'error.unexpected': 'An unexpected error occurred. Try again.',
} as const satisfies MessageCatalog;
