import { describe, expect, it } from 'vitest';
import { chooseSelection, type FrameAnswer } from '../src/read-selection.ts';
import { parsePort, parseSettings } from '../src/settings.ts';

const text = (content: string, hasFocus = false): FrameAnswer => ({
  kind: 'text',
  text: content,
  hasFocus,
});
const none = (hasFocus = false): FrameAnswer => ({ kind: 'none', hasFocus });

describe('the selection of a page with frames', () => {
  it.each<[string, readonly FrameAnswer[], object]>([
    ['one text', [text('a', true)], { kind: 'text', text: 'a', removed: 0 }],
    ['the frame with the focus', [text('a'), text('b', true)], { text: 'b' }],
    ['the first text if the focus is elsewhere', [none(true), text('a'), text('b')], { text: 'a' }],
    [
      'a password with the focus, whatever else is selected',
      [text('a'), { kind: 'password', hasFocus: true }],
      { kind: 'password' },
    ],
    [
      'a password without the focus',
      [text('a', true), { kind: 'password', hasFocus: false }],
      { text: 'a' },
    ],
    ['no text', [none(true)], { kind: 'none' }],
    ['a focus in a frame that Chrome keeps closed', [none(), none()], { kind: 'frame' }],
    ['a PDF file', [{ kind: 'document', hasFocus: true }], { kind: 'protected' }],
    ['a text without its hidden signs', [text(' a\u202e\u200b ', true)], { text: 'a', removed: 2 }],
    ['only hidden signs', [text('\u200b\u2060', true)], { kind: 'none' }],
    ['the limit', [text('x'.repeat(8_000), true)], { kind: 'text' }],
    ['more than the limit', [text('x'.repeat(8_001), true)], { kind: 'too_long', length: 8_001 }],
    [
      'the limit after cleaning',
      [text(`${'x'.repeat(8_000)}${'\u200b'.repeat(9)}`, true)],
      { kind: 'text', removed: 9 },
    ],
    [
      'a very long text',
      [{ kind: 'too_long', length: 200_000, hasFocus: true }],
      { kind: 'too_long', length: 200_000 },
    ],
  ])('is %s', (_name, answers, expected) => {
    expect(chooseSelection(answers)).toMatchObject(expected);
  });
});

describe('the settings', () => {
  it('are Indonesian, dark and port 8787 without a valid choice', () => {
    const defaults = { locale: 'id', theme: 'dark', port: 8787 };
    expect(parseSettings({})).toEqual(defaults);
    expect(parseSettings({ locale: 'fr', theme: 1, port: '80 90' })).toEqual(defaults);
    expect(parseSettings({ locale: 'en', theme: 'light', port: 9000 })).toEqual({
      ...{ locale: 'en', theme: 'light', port: 9000 },
    });
  });

  it.each([
    ['1', 1],
    [' 65535 ', 65_535],
    ['0', undefined],
    ['65536', undefined],
    ['-1', undefined],
    ['8787/x', undefined],
    ['0x50', undefined],
    ['80.5', undefined],
    ['', undefined],
  ])('read the port %j as %s', (typed, port) => {
    expect(parsePort(typed)).toBe(port);
  });
});
