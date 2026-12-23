import type { Locale } from '@ai-hub/contracts';
import { LOCALE_AUTONYMS } from '@ai-hub/i18n';
import type { Theme } from '@ai-hub/ui';
import { Moon, Sun } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { usePreferences } from './preferences.tsx';

export interface Option<T extends string> {
  readonly value: T;
  readonly label: ReactNode;
  /** Set when the label is written in another language than the page. */
  readonly lang?: string;
}

export const SegmentedChoice = <T extends string>({
  legend,
  options,
  value,
  disabled = false,
  showLegend = false,
  onChange,
}: {
  readonly legend: string;
  readonly options: readonly Option<T>[];
  readonly value: T;
  readonly disabled?: boolean;
  readonly showLegend?: boolean;
  readonly onChange: (value: T) => void;
}) => {
  const name = useId();
  return (
    <fieldset className="segmented-field" disabled={disabled}>
      <legend className={showLegend ? 'segmented-legend' : 'visually-hidden'}>{legend}</legend>
      <div className="segmented">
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
      </div>
    </fieldset>
  );
};

const LANGUAGE_OPTIONS = (Object.keys(LOCALE_AUTONYMS) as Locale[]).map((locale) => ({
  value: locale,
  label: LOCALE_AUTONYMS[locale],
  lang: locale,
}));

export const LanguageChoice = ({ showLegend = false }: { readonly showLegend?: boolean }) => {
  const { t, locale, setLocale } = usePreferences();
  return (
    <SegmentedChoice
      legend={t('settings.language')}
      options={LANGUAGE_OPTIONS}
      value={locale}
      showLegend={showLegend}
      onChange={setLocale}
    />
  );
};

export const ThemeChoice = ({ showLegend = false }: { readonly showLegend?: boolean }) => {
  const { t, theme, setTheme } = usePreferences();
  const options: readonly Option<Theme>[] = [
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
    <SegmentedChoice
      legend={t('settings.theme')}
      options={options}
      value={theme}
      showLegend={showLegend}
      onChange={setTheme}
    />
  );
};
