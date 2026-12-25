import type { Locale } from '@ai-hub/contracts';
import { createTranslator, LOCALE_AUTONYMS, type MessageKey, type Translate } from '@ai-hub/i18n';
import type { Theme } from '@ai-hub/ui';
import '@ai-hub/ui/tokens.css';
// After the tokens, because it maps their font names to the bundled files.
import '@ai-hub/ui/fonts.css';
import { loadSettings, saveSettings, type Settings } from './settings.ts';
import './extension.css';

type Child = Node | string | null | false;

/** Text goes in as text only, so nothing from a page can become an element. */
export const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Readonly<Record<string, string | boolean | EventListener>> = {},
  ...children: readonly Child[]
): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(properties)) {
    if (typeof value === 'function') element.addEventListener(name, value);
    else if (typeof value === 'boolean') element.toggleAttribute(name, value);
    else element.setAttribute(name, value);
  }
  element.append(...children.filter((child) => child !== null && child !== false));
  return element;
};

export const button = (
  id: string,
  label: string,
  onClick: () => void,
  kind: 'button' | 'button button-secondary' = 'button',
): HTMLButtonElement => el('button', { id, type: 'button', class: kind, click: onClick }, label);

const choice = <T extends string>(
  name: string,
  legend: string,
  options: Readonly<Record<T, string>>,
  value: T,
  onChange: (value: T) => void,
  /** The names of languages are written in their own language. */
  hasOwnLanguage = false,
): HTMLElement =>
  el(
    'fieldset',
    { class: 'segmented' },
    el('legend', { class: 'visually-hidden' }, legend),
    ...(Object.entries(options) as [T, string][]).map(([key, label]) =>
      el(
        'label',
        hasOwnLanguage ? { lang: key } : {},
        el('input', {
          id: `${name}-${key}`,
          type: 'radio',
          name,
          checked: key === value,
          change: () => onChange(key),
        }),
        el('span', {}, label),
      ),
    ),
  );

export interface View {
  readonly t: Translate;
  readonly settings: Settings;
}

export interface Page {
  /** Draws the page again. The focus stays on the element with the same ID. */
  readonly draw: () => void;
  /** Says something about the last action, also to a screen reader. Null clears it. */
  readonly say: (message: ((t: Translate) => string) | null, isError?: boolean) => void;
  readonly change: (change: Partial<Settings>) => Promise<boolean>;
}

/** The frame of both pages: name, language, theme and one place for messages. */
export const openPage = async (
  titleKey: Extract<MessageKey, 'extension.title' | 'extension.accessTitle'>,
  content: (view: View) => readonly Child[],
): Promise<Page> => {
  let settings = await loadSettings();
  let said: Parameters<Page['say']> = [null];
  const top = el('header', { class: 'top' });
  const status = el('div', { role: 'status', class: 'status' });
  const main = el('main');
  document.body.append(top, main);

  const drawStatus = (t: Translate): void => {
    const [message, isError = false] = said;
    status.classList.toggle('status-error', isError);
    status.textContent = message ? message(t) : '';
  };
  const change = async (next: Partial<Settings>): Promise<boolean> => {
    settings = { ...settings, ...next };
    draw();
    const isStored = await saveSettings(next);
    if (!isStored) say((t) => t('extension.notSaved'), true);
    return isStored;
  };
  const draw = (): void => {
    const { locale, theme } = settings;
    const t = createTranslator(locale);
    document.documentElement.lang = locale;
    document.documentElement.dataset.theme = theme;
    document.title = `AI Hub · ${t(titleKey)}`;
    const focused = document.activeElement?.id;
    top.replaceChildren(
      el('span', { class: 'wordmark' }, 'AI Hub'),
      choice<Locale>(
        'locale',
        t('settings.language'),
        LOCALE_AUTONYMS,
        locale,
        (chosen) => void change({ locale: chosen }),
        true,
      ),
      choice<Theme>(
        'theme',
        t('settings.theme'),
        { dark: t('settings.themeDark'), light: t('settings.themeLight') },
        theme,
        (chosen) => void change({ theme: chosen }),
      ),
    );
    const parts = content({ t, settings });
    // The place for messages is never taken out, or a screen reader would miss them.
    for (const old of [...main.children]) if (old !== status) old.remove();
    if (!status.isConnected) main.append(status);
    status.before(el('h1', { id: 'title', tabindex: '-1' }, t(titleKey)));
    status.after(...parts.filter((part) => part !== null && part !== false));
    drawStatus(t);
    if (focused) document.getElementById(focused)?.focus();
  };
  const say: Page['say'] = (...next) => {
    said = next;
    drawStatus(createTranslator(settings.locale));
  };
  return { draw, say, change };
};
