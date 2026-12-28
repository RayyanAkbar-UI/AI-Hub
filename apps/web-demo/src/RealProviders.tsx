import { formatDay, type MessageKey } from '@ai-hub/i18n';
import { usePreferences } from './preferences.tsx';

/**
 * Texts of the page and nothing of the adapters, which no page may contain. A link would put the
 * address of a provider into the page, so there is none. The reasons come from
 * packages/providers/docs/PRICES-AND-TERMS.md, read on this day.
 */
const CHECKED_ON = '2026-12-27';
const PROVIDERS = [
  ['OpenAI', 'providers.openai'],
  ['Anthropic', 'providers.anthropic'],
  ['Google Gemini', 'providers.gemini'],
  ['OpenRouter', 'providers.openrouter'],
] as const satisfies readonly (readonly [string, MessageKey])[];

/** Which real providers were looked at, and why none of them can be used. */
export const RealProviders = () => {
  const { t, locale } = usePreferences();
  return (
    <section className="panel" aria-labelledby="providers-title">
      <h2 id="providers-title">{t('providers.title')}</h2>
      <p>{t('providers.intro')}</p>
      <p>{t('providers.why')}</p>
      <ul className="providers">
        {PROVIDERS.map(([name, reason]) => (
          <li key={name}>
            <h3>{name}</h3>
            <p className="provider-state">{t('providers.off')}</p>
            <p>{t(reason)}</p>
          </li>
        ))}
      </ul>
      <p className="helper">{t('providers.checked', { day: formatDay(locale, CHECKED_ON) })}</p>
    </section>
  );
};
