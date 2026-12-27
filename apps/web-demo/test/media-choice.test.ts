import { MEDIA_LIMITS, MediaOptionsSchema } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import { describe, expect, it } from 'vitest';
import {
  MEDIA_COUNTS,
  MEDIA_SECONDS,
  mediaNote,
  mediaOptionsOf,
  mediaText,
  NO_MEDIA_CHOICE,
  SAMPLE_SECONDS,
} from '../src/media-choice.ts';

describe('mediaOptionsOf', () => {
  const choice = { count: 3, shape: 'landscape', seconds: 20 } as const;

  it('takes only what fits the format', () => {
    expect(mediaOptionsOf('image', choice, true)).toEqual({ count: 3, shape: 'landscape' });
    expect(mediaOptionsOf('video', choice, true)).toEqual({ count: 1, seconds: 20 });
    expect(mediaOptionsOf('audio', choice, false)).toEqual({ count: 1, seconds: 20 });
    for (const format of ['docx', 'pdf', null] as const) {
      expect(mediaOptionsOf(format, choice, true)).toBeUndefined();
    }
  });

  it('begins with what the prepared files are, so that nobody asks for something else unknowingly', () => {
    expect(mediaOptionsOf('image', NO_MEDIA_CHOICE, false)).toEqual({
      count: 1,
      shape: 'portrait',
    });
    expect(mediaOptionsOf('image', NO_MEDIA_CHOICE, true)).toEqual({ count: 1, shape: 'square' });
    expect(mediaOptionsOf('video', NO_MEDIA_CHOICE, true)?.seconds).toBe(SAMPLE_SECONDS);
  });

  it('offers nothing that the contract refuses', () => {
    for (const count of MEDIA_COUNTS) {
      expect(MediaOptionsSchema.safeParse({ count }).success).toBe(true);
    }
    for (const seconds of MEDIA_SECONDS) {
      expect(MediaOptionsSchema.safeParse({ count: 1, seconds }).success).toBe(true);
    }
    expect(MEDIA_COUNTS).toEqual([1, 2, 3, 4]);
    expect(MEDIA_SECONDS.at(-1)).toBe(MEDIA_LIMITS.seconds);
  });
});

describe('the texts of a choice', () => {
  const id = createTranslator('id');
  const en = createTranslator('en');

  it('name what the cost belongs to', () => {
    expect(mediaText(id, 'image', { count: 2, shape: 'square' })).toBe('2 gambar · Persegi (1:1)');
    expect(mediaText(en, 'image', { count: 1, shape: 'portrait' })).toBe(
      '1 image · Portrait (2:3)',
    );
    expect(mediaText(id, 'video', { count: 1, seconds: 10 })).toBe('Video pendek · 10 detik');
    expect(mediaText(en, 'audio', { count: 1, seconds: 6 })).toBe('Short audio · 6 seconds');
  });

  it('say before the start what is always the same', () => {
    expect(mediaNote(id, 'video', true)).toContain('6 detik');
    expect(mediaNote(en, 'video', false)).toContain('6 seconds');
    expect(mediaNote(en, 'audio', false)).toContain('same sample audio');
    expect(mediaNote(en, 'audio', true)).toContain('tones');
    expect(mediaNote(en, 'image', false)).toContain('single sample image');
    expect(mediaNote(en, 'image', true)).toBeNull();
    expect(mediaNote(en, 'docx', true)).toBeNull();
  });
});
