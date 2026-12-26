import type { ArtifactPreview, Locale } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';

/** A finished file. The caller adds the owner, the hash and the place where it is stored. */
export interface MediaFile {
  readonly bytes: Uint8Array;
  readonly mime: string;
  readonly extension: string;
  readonly title: string;
  /** What the file is, as text (contract 2.6.0). */
  readonly preview: ArtifactPreview;
}

/** What is said about a file: that it is simulated comes first. */
export const describeMedia = (title: string, facts: string, locale: Locale): ArtifactPreview => ({
  sections: [
    {
      title,
      blocks: [createTranslator(locale)('document.simulated'), facts].map((text) => ({
        type: 'paragraph' as const,
        text,
      })),
    },
  ],
  isPartial: false,
});
