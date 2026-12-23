import type { Locale } from '@ai-hub/contracts';
import { LOCALE_AUTONYMS } from '@ai-hub/i18n';
import type { Theme } from '@ai-hub/ui';
import { Coins, Moon, Sun } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { usePreferences } from './preferences.tsx';

interface Option<T extends string> {
  readonly value: T;
  readonly label: ReactNode;
  /** Set when the label is written in another language than the page. */
  readonly lang?: string;
}

const SegmentedChoice = <T extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  readonly legend: string;
  readonly options: readonly Option<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
}) => {
  const name = useId();
  return (
    <fieldset className="segmented">
      <legend className="visually-hidden">{legend}</legend>
      {options.map((option) => (
        <label key={option.value} lang={option.lang}>
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </fieldset>
  );
};

const LANGUAGE_OPTIONS = (Object.keys(LOCALE_AUTONYMS) as Locale[]).map((locale) => ({
  value: locale,
  label: LOCALE_AUTONYMS[locale],
  lang: locale,
}));

export const ModeBadge = () => {
  const { t } = usePreferences();
  return (
    <span className="badge">
      <span className="badge-dot" aria-hidden="true" />
      {t('mode.mock')}
    </span>
  );
};

export const Header = ({ credits }: { readonly credits: number | null }) => {
  const { t, locale, theme, setLocale, setTheme } = usePreferences();
  const themeOptions: readonly Option<Theme>[] = [
    {
      value: 'dark',
      label: (
        <>
          <Moon size={16} aria-hidden="true" /> {t('settings.themeDark')}
        </>
      ),
    },
    {
      value: 'light',
      label: (
        <>
          <Sun size={16} aria-hidden="true" /> {t('settings.themeLight')}
        </>
      ),
    },
  ];

  return (
    <header className="app-header" aria-label={t('nav.header')}>
      <span className="wordmark">AI Hub</span>
      <ModeBadge />
      {credits !== null && (
        <span className="credits">
          <Coins size={16} aria-hidden="true" />
          {t('billing.balance', { credits })}
        </span>
      )}
      <div className="header-settings">
        <SegmentedChoice
          legend={t('settings.language')}
          options={LANGUAGE_OPTIONS}
          value={locale}
          onChange={setLocale}
        />
        <SegmentedChoice
          legend={t('settings.theme')}
          options={themeOptions}
          value={theme}
          onChange={setTheme}
        />
      </div>
    </header>
  );
};
