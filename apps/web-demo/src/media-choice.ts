import type { MediaOptions, OutputFormat } from '@ai-hub/contracts';
import { MEDIA_LIMITS } from '@ai-hub/contracts';
import type { Translate } from '@ai-hub/i18n';
import { formatText } from './demo-text.ts';

export type MediaFormat = Extract<OutputFormat, 'image' | 'video' | 'audio'>;
export type MediaShape = NonNullable<MediaOptions['shape']>;

/** The prepared video and sound have this length. A browser test compares it with the files. */
export const SAMPLE_SECONDS = 6;
/** The length of the samples, and the lengths at which the price rises. */
export const MEDIA_SECONDS = [SAMPLE_SECONDS, 10, 20, MEDIA_LIMITS.seconds] as const;
export const MEDIA_COUNTS: readonly number[] = Array.from(
  { length: MEDIA_LIMITS.images },
  (_, index) => index + 1,
);
export const MEDIA_SHAPES = ['square', 'portrait', 'landscape'] as const satisfies MediaShape[];

/** What the person has chosen. The other format keeps its choices. */
export interface MediaChoice {
  readonly count: number;
  /** Null until the person chooses one. */
  readonly shape: MediaShape | null;
  readonly seconds: number;
}

export const NO_MEDIA_CHOICE: MediaChoice = { count: 1, shape: null, seconds: SAMPLE_SECONDS };

const isMediaFormat = (format: OutputFormat | null): format is MediaFormat =>
  format === 'image' || format === 'video' || format === 'audio';

/** Only what fits the format. `makesFiles` is false for the demo, whose image is a prepared one. */
export const mediaOptionsOf = (
  format: OutputFormat | null,
  { count, shape, seconds }: MediaChoice,
  makesFiles: boolean,
): MediaOptions | undefined => {
  if (!isMediaFormat(format)) return undefined;
  return format === 'image'
    ? { count, shape: shape ?? (makesFiles ? 'square' : 'portrait') }
    : { count: 1, seconds };
};

/** What the cost belongs to, because the estimate has one amount for all media. */
export const mediaText = (
  t: Translate,
  format: OutputFormat | null,
  { count, shape, seconds }: MediaOptions,
): string =>
  format === 'image' || format === null
    ? [t('media.images', { count }), shape && t(`media.${shape}`)].filter(Boolean).join(' · ')
    : [formatText(t, format), seconds !== undefined && t('media.seconds', { seconds })]
        .filter(Boolean)
        .join(' · ');

/** What the person gets whatever they choose, or what the sound is. Said before the start. */
export const mediaNote = (
  t: Translate,
  format: OutputFormat | null,
  makesFiles: boolean,
): string | null => {
  switch (format) {
    case 'video':
      return t('media.fixedVideo', { seconds: SAMPLE_SECONDS });
    case 'audio':
      return makesFiles ? t('media.tones') : t('media.fixedAudio', { seconds: SAMPLE_SECONDS });
    case 'image':
      return makesFiles ? null : t('media.fixedImage');
    default:
      return null;
  }
};
