import { HUB_HOSTS } from './hub.ts';
import { button, el, openPage } from './page.ts';

let isAllowed = await chrome.permissions.contains(HUB_HOSTS);

const close = async (): Promise<void> => {
  // Chrome then shows the page that this one was opened from.
  const id = (await chrome.tabs.getCurrent())?.id;
  if (id !== undefined) await chrome.tabs.remove(id);
};

const showAnswer = (): void => {
  page.say((t) => t(isAllowed ? 'extension.accessGranted' : 'extension.accessDenied'), !isAllowed);
  page.draw();
  document.getElementById(isAllowed ? 'close' : 'ask')?.focus();
};

const ask = async (): Promise<void> => {
  isAllowed = await chrome.permissions.request(HUB_HOSTS).catch(() => false);
  showAnswer();
};

const page = await openPage('extension.accessTitle', ({ t }) =>
  isAllowed
    ? [button('close', t('extension.accessClose'), () => void close())]
    : [
        el('p', {}, t('extension.accessBody')),
        el('p', {}, t('extension.accessScope')),
        button('ask', t('extension.accessAsk'), () => void ask()),
      ],
);
page.draw();
if (isAllowed) showAnswer();
