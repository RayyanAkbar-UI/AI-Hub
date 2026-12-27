import { createTranslator } from '@ai-hub/i18n';
import { chooseLanguage, expect, test } from './fixtures.ts';

const NAMES = ['OpenAI', 'Anthropic', 'Google Gemini', 'OpenRouter'];
const DAYS = { id: '27 Des 2026', en: 'Dec 27, 2026' } as const;

for (const locale of ['id', 'en'] as const) {
  test(`lists the real providers as not available, without a way to use one (${locale})`, async ({
    page,
  }) => {
    const t = createTranslator(locale);
    await page.goto('/');
    await chooseLanguage(page, locale);
    await page.goto('/#settings');
    const panel = page.getByRole('region', { name: t('providers.title') });
    await expect(panel.getByRole('heading', { level: 3 })).toHaveText(NAMES);
    await expect(panel.getByText(t('providers.off'), { exact: true })).toHaveCount(NAMES.length);
    for (const key of ['openai', 'anthropic', 'gemini', 'openrouter'] as const) {
      await expect(panel).toContainText(t(`providers.${key}`));
    }
    await expect(panel).toContainText(t('providers.checked', { day: DAYS[locale] }));
    await expect(panel.locator('a, button, input, select')).toHaveCount(0);
  });
}
