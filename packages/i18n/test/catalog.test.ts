import { ErrorCodeSchema } from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import { catalogs, createTranslator, ERROR_MESSAGE_KEYS, messageParams } from '../src/index.ts';
import { findCatalogProblems } from '../src/validate.ts';

const { id, en } = catalogs;

describe('catalog completeness', () => {
  it('has the same keys and parameters in Indonesian and English', () => {
    expect(findCatalogProblems(id, { en }, messageParams)).toEqual([]);
  });

  it('declares parameters only for messages that exist', () => {
    expect(Object.keys(messageParams).filter((key) => !(key in id))).toEqual([]);
  });

  it('detects a missing, extra, empty, malformed or mismatched message', () => {
    const { 'run.stop': _removed, ...withoutStop } = en;
    const check = (translation: Record<string, string>) =>
      findCatalogProblems(id, { en: translation }, messageParams);

    expect(check(withoutStop)).toEqual(['en.run.stop: missing']);
    expect(check({ ...en, 'run.extra': 'Extra' })).toEqual([
      'en.run.extra: not in the Indonesian catalog',
    ]);
    expect(check({ ...en, 'run.stop': ' ' })).toEqual(['en.run.stop: empty message']);
    expect(check({ ...en, 'run.stop': '{broken' })).toEqual(['en.run.stop: invalid ICU syntax']);
    expect(check({ ...en, 'artifact.downloaded': '{file} downloaded.' })).toEqual([
      'en.artifact.downloaded: parameters [file], expected [name]',
    ]);
  });

  it('has a message for every error code', () => {
    for (const code of ErrorCodeSchema.options) {
      expect(id[ERROR_MESSAGE_KEYS[code]]).toBeTruthy();
      expect(en[ERROR_MESSAGE_KEYS[code]]).not.toBe(id[ERROR_MESSAGE_KEYS[code]]);
    }
  });

  it('uses the reference copy from docs/13-LOCALIZATION-SPEC.md', () => {
    expect(id['home.title']).toBe('Apa yang ingin Anda kerjakan?');
    expect(id['mode.mock']).toBe('Demo · simulasi');
    expect(id['composer.promptLabel']).toBe('Instruksi Anda');
    expect(id['billing.estimate']).toMatch(/^Perkiraan penggunaan: /);
    expect(id['mode.mockNotice']).toMatch(/^Demo interaktif – hasil simulasi\./);
    expect(id['error.quotaExceeded']).toBe('Kredit tidak mencukupi.');
    expect(en['mode.mock']).toBe('Demo · simulated');
    expect(en['approval.approve']).toBe('Approve action');
  });
});

describe('translation', () => {
  it('formats plurals and numbers for each language', () => {
    const tId = createTranslator('id');
    const tEn = createTranslator('en');
    expect(tId('billing.balance', { credits: 1000 })).toBe('1.000 kredit demo');
    expect(tId('billing.balance', { credits: 1 })).toBe('1 kredit demo');
    expect(tEn('billing.balance', { credits: 1000 })).toBe('1,000 demo credits');
    expect(tEn('billing.balance', { credits: 1 })).toBe('1 demo credit');
  });

  it('inserts values as plain text, including markup and non-Latin characters', () => {
    const name = '<b>laporan</b> 報告 {x}.md';
    expect(createTranslator('id')('artifact.downloaded', { name })).toBe(`${name} diunduh.`);
  });

  it('requires the declared parameters at compile time', () => {
    const t = createTranslator('id');
    const wrongCalls = () => {
      // @ts-expect-error a parameter is required
      t('billing.balance');
      // @ts-expect-error the parameter has the wrong type
      t('billing.balance', { credits: 'many' });
      // @ts-expect-error the key does not exist
      t('billing.unknown');
      // @ts-expect-error this message takes no parameters
      t('run.stop', { credits: 1 });
    };
    expect(wrongCalls).toBeTypeOf('function');
  });
});
