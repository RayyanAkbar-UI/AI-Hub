import { fakeVoice, say, voiceCalls } from '../e2e/voice-browser.ts';
import { enter, expect, newPerson, redeem, signOut, startTask, test } from './fixtures.ts';
import { wordsOf } from './library.ts';

for (const locale of ['id', 'en'] as const) {
  const { t } = wordsOf(locale);

  test(`the agreement to speak ends with a sign-out, and nothing is sent (${locale})`, async ({
    page,
    server,
  }) => {
    test.setTimeout(60_000);
    const sent: string[] = [];
    page.on('request', (request) => sent.push(request.postData() ?? ''));
    await fakeVoice(page);
    await enter(page, server, { locale });
    await page.goto('/#chat/new');
    const speak = page.getByRole('button', { name: t('voice.speak'), exact: true });
    const question = page.getByRole('dialog', { name: t('voice.consentTitle') });
    await speak.click();
    await question.getByRole('button', { name: t('voice.consentYes') }).click();
    await say(page, 'kata rahasia');
    await page.getByRole('button', { name: t('voice.finish'), exact: true }).click();
    const prompt = page.getByRole('textbox', { name: t('composer.promptLabel') });
    await expect(prompt).toHaveValue('kata rahasia');
    expect(sent.join('\n')).not.toContain('rahasia');
    await startTask(page, locale, 'Halo');
    await page.getByRole('button', { name: t('voice.read'), exact: true }).click();
    await expect.poll(async () => (await voiceCalls(page)).spoken.length).toBeGreaterThan(0);

    // The microphone is open when the person leaves.
    await expect(speak).toBeEnabled();
    await speak.click();
    await expect(page.locator('.microphone-open')).toBeVisible();
    await signOut(page, locale);
    await expect(page.locator('.microphone-open')).toHaveCount(0);
    await redeem(page, await newPerson(server), locale);
    await page.goto('/#chat/new');
    await speak.click();
    await expect(question).toBeVisible();
    expect((await voiceCalls(page)).install).toBe(0);
  });
}
