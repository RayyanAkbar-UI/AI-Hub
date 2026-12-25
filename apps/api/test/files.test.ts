import { describe, expect, it } from 'vitest';
import { checkUpload, downloadHeaders, requireStorable } from '../src/files.ts';

const check = (name: string, content: string | Buffer) =>
  checkUpload({ name, contentBase64: Buffer.from(content).toString('base64') });
const refused = expect.objectContaining({ code: 'INVALID_INPUT' }) as Error;

describe('an uploaded file', () => {
  it.each([
    ['catatan.txt', 'txt'],
    ['README.MD', 'md'],
    ['data.2026.Csv', 'csv'],
  ])('%s is a %s file', (name, kind) => {
    const text = '\uFEFFNama;Harga\r\n\tKopi é 😀\n';
    const checked = check(name, text);
    expect(checked.kind).toBe(kind);
    expect(checked.content.toString('utf8')).toBe(text);
  });

  it.each(['a', 'txt', '.txt', 'a.docx', 'a.txt.exe', 'a.html', 'a.txt ', 'a.', 'a.svg'])(
    'is refused with the name "%s"',
    (name) => {
      expect(() => check(name, 'text')).toThrow(refused);
    },
  );

  it.each([
    ['nothing', ''],
    ['only spaces', ' \n\t\r\n'],
    ['only a byte order mark', '\uFEFF'],
    ['a zero byte', 'a\0b'],
    ['an escape character', 'a\u001b[31mb'],
    ['a control character of the second group', 'a\u0085b'],
    ['a picture', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    ['a ZIP archive, which Office files are', Buffer.from('PK\u0003\u0004')],
    ['UTF-16', Buffer.from('Kopi', 'utf16le')],
    ['Latin-1', Buffer.from('é', 'latin1')],
    ['an overlong form', Buffer.from([0xc0, 0xaf])],
    ['half a character', Buffer.from('😀').subarray(0, 2)],
  ])('is refused if it holds %s', (_name, content) => {
    expect(() => check('a.txt', content)).toThrow(refused);
  });

  it.each([
    ['other bits at the end', 'YR=='],
    ['no padding', 'YQ'],
    ['a line break', 'YWFh\nYWFh'],
    ['the alphabet for addresses', 'Pz8_'],
    ['other characters', 'YWF*'],
  ])('is refused if its Base64 has %s', (_name, contentBase64) => {
    expect(() => checkUpload({ name: 'a.txt', contentBase64 })).toThrow(refused);
  });
});

describe('a download', () => {
  it.each([
    ['laporan.pdf', 'laporan.pdf', 'laporan.pdf'],
    ['a\'b (1)*é;\r\n".txt', 'a_b _1____;__.txt', 'a%27b%20%281%29%2A%C3%A9%3B%0D%0A%22.txt'],
  ])('is an attachment with a safe name: %s', (name, plain, encoded) => {
    const header = downloadHeaders(name)['Content-Disposition'] ?? '';
    expect(header).toMatch(/^attachment; filename="[A-Za-z0-9._ -]+"; filename\*=UTF-8''[\w.%-]+$/);
    expect(header.endsWith(`UTF-8''${encoded}`)).toBe(true);
    expect(header).toContain(`filename="${plain.replaceAll(';', '_')}"`);
  });
});

it('refuses text that the database cannot store', () => {
  requireStorable('Kopi 😀\n');
  for (const text of ['a\0', '\ud800']) expect(() => requireStorable(text)).toThrow(refused);
});
