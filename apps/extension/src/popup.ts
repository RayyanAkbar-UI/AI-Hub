import {
  cleanSelection,
  MAX_SELECTION_CHARS,
  MAX_TITLE_CHARS,
  sourceUrlOf,
  type SelectionHandoff,
} from '@ai-hub/contracts';
import type { Translate } from '@ai-hub/i18n';
import { handOver, HUB_HOSTS, showTab, type HandoverResult } from './hub.ts';
import { button, el, openPage, type View } from './page.ts';
import { readSelection, type Selection } from './read-selection.ts';
import { parsePort } from './settings.ts';

const problemText = (t: Translate, selection: Exclude<Selection, { kind: 'text' }>): string => {
  switch (selection.kind) {
    case 'none':
      return t('extension.noSelection');
    case 'too_long':
      return t('extension.tooLong', { count: selection.length, limit: MAX_SELECTION_CHARS });
    case 'password':
      return t('extension.password');
    case 'frame':
      return t('extension.frame');
    case 'protected':
      return t('extension.protected');
  }
};

const resultText = (t: Translate, result: HandoverResult, port: number): string => {
  switch (result) {
    case 'sent':
      return t('extension.sent');
    case 'not_running':
      return t('extension.notRunning', { port: String(port) });
    case 'signed_out':
      return t('extension.signedOut');
    case 'not_ready':
      return t('extension.notReady', { port: String(port) });
    case 'no_answer':
      return t('extension.noAnswer');
  }
};

/** All of this lives as long as the popup. Nothing here is stored. */
let selection: Selection | null = null;
let source: SelectionHandoff['source'] = null;
let isSourceIncluded = false;
let hasAccess = false;
let isSending = false;
let hubTab: number | null = null;
let typedPort: string | null = null;
let areSettingsOpen = false;

const send = async (port: number): Promise<void> => {
  if (selection?.kind !== 'text' || isSending) return;
  isSending = true;
  hubTab = null;
  page.say((t) => t('extension.sending'));
  page.draw();
  const { result, tabId } = await handOver(
    {
      kind: 'aihub.selection',
      version: 1,
      id: crypto.randomUUID(),
      text: selection.text,
      source: isSourceIncluded ? source : null,
    },
    port,
  ).catch(() => ({ result: 'no_answer', tabId: null }) as const);
  isSending = false;
  hubTab = tabId;
  page.say((t) => resultText(t, result, port), result !== 'sent');
  page.draw();
  if (result === 'sent' && tabId !== null) await showTab(tabId);
};

const savePort = async (): Promise<void> => {
  const port = parsePort(typedPort ?? '');
  if (port === undefined) {
    page.say((t) => t('extension.portInvalid'), true);
    page.draw();
    document.getElementById('port')?.focus();
    return;
  }
  typedPort = null;
  if (await page.change({ port })) page.say((t) => t('extension.portSaved'));
};

const settingsView = ({ t, settings }: View): HTMLElement =>
  el(
    'details',
    {
      open: areSettingsOpen,
      toggle: ({ currentTarget }) => {
        areSettingsOpen = (currentTarget as HTMLDetailsElement).open;
      },
    },
    el('summary', { id: 'settings' }, t('nav.settings')),
    el(
      'form',
      {
        novalidate: true,
        submit: (event) => {
          event.preventDefault();
          typedPort ??= String(settings.port);
          void savePort();
        },
      },
      el('label', { for: 'port' }, t('extension.port')),
      el('input', {
        id: 'port',
        type: 'text',
        inputmode: 'numeric',
        autocomplete: 'off',
        value: typedPort ?? String(settings.port),
        'aria-describedby': 'port-hint',
        'aria-invalid': String(typedPort !== null && parsePort(typedPort) === undefined),
        input: ({ currentTarget }) => {
          typedPort = (currentTarget as HTMLInputElement).value;
        },
      }),
      el('p', { id: 'port-hint', class: 'helper' }, t('extension.portHint')),
      el(
        'button',
        { id: 'save-port', type: 'submit', class: 'button button-secondary' },
        t('extension.portSave'),
      ),
    ),
  );

const textView = ({ t, settings }: View): readonly (HTMLElement | null)[] => {
  if (selection?.kind !== 'text') return [];
  return [
    el('h2', { id: 'text-title' }, t('extension.textTitle')),
    el(
      'div',
      { id: 'text', class: 'text', role: 'region', tabindex: '0', 'aria-labelledby': 'text-title' },
      el('div', { dir: 'auto' }, selection.text),
    ),
    el('p', { class: 'helper' }, t('extension.count', { count: selection.text.length })),
    selection.removed > 0
      ? el('p', { class: 'warning' }, t('extension.removed', { count: selection.removed }))
      : null,
    source &&
      el(
        'label',
        { class: 'checkbox' },
        el('input', {
          id: 'source',
          type: 'checkbox',
          checked: isSourceIncluded,
          disabled: isSending,
          change: ({ currentTarget }) => {
            isSourceIncluded = (currentTarget as HTMLInputElement).checked;
            page.draw();
          },
        }),
        t('extension.addSource'),
      ),
    source && isSourceIncluded
      ? el(
          'div',
          { class: 'source' },
          el('p', { dir: 'auto' }, source.title),
          el('p', { class: 'mono' }, source.url),
          el('p', { class: 'helper' }, t('extension.sourceNote')),
        )
      : null,
    el(
      'p',
      { class: 'helper' },
      hasAccess ? t('extension.nothingStarts') : t('extension.needsAccess'),
    ),
    hasAccess
      ? el(
          'button',
          {
            id: 'send',
            type: 'button',
            class: 'button',
            // Not `disabled`, which would take the focus away.
            'aria-disabled': String(isSending),
            click: () => void send(settings.port),
          },
          t('extension.send'),
        )
      : button('allow', t('extension.allow'), () => {
          // Chrome closes the popup when it asks, so a page of its own asks and explains.
          void chrome.tabs.create({
            url: chrome.runtime.getURL('access.html'),
            ...(sourceTab !== undefined && { openerTabId: sourceTab }),
          });
        }),
  ];
};

const page = await openPage('extension.title', (view) => {
  const { t } = view;
  const tabId = hubTab;
  return [
    selection === null && el('p', {}, t('extension.reading')),
    selection && selection.kind !== 'text'
      ? el('p', { id: 'problem', class: 'warning', role: 'alert' }, problemText(t, selection))
      : null,
    ...(tabId === null
      ? []
      : [
          button(
            'open-hub',
            t('extension.openHub'),
            () => void showTab(tabId),
            'button button-secondary',
          ),
        ]),
    ...textView(view),
    settingsView(view),
  ];
});
page.draw();

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const sourceTab = tab?.id;
selection = sourceTab === undefined ? { kind: 'protected' } : await readSelection(sourceTab);
const url = tab?.url === undefined ? null : sourceUrlOf(tab.url);
if (url !== null) {
  // A longer title is cut before it is shown, so what is on the screen is what is sent.
  const title = cleanSelection((tab?.title ?? '').slice(0, MAX_TITLE_CHARS)).text;
  source = { title, url };
}
hasAccess = await chrome.permissions.contains(HUB_HOSTS);
page.draw();
