import {
  simulatedCredits,
  type Artifact,
  type Capability,
  type MediaOptions,
  type OutputFormat,
  type SimulatedCredits,
  type TaskRequest,
} from '@ai-hub/contracts';

export type MediaFormat = Extract<OutputFormat, 'image' | 'video' | 'audio'>;

/** Creates the real files of a "studio" task. Each step can throw AiHubError, which ends the task. */
export interface MediaWork {
  /** Makes the next part: one image, or a piece of a sound. Called once for each part. */
  readonly build: () => Promise<void>;
  /** Whether all finished files can be stored, before a person reads an answer about them. */
  readonly check: () => Promise<void>;
  /** The last step of the task, after its answer is complete. Stores all files or none. */
  readonly store: () => Promise<readonly Artifact[]>;
}

/** What a "studio" task makes and costs. Everything follows from the request (ADR-025). */
export interface MediaPlan {
  readonly format: MediaFormat;
  readonly capability: Capability;
  readonly count: number;
  readonly shape: NonNullable<MediaOptions['shape']>;
  /** Of a video or a sound. */
  readonly seconds: number;
  /** The progress counts these. */
  readonly parts: number;
  readonly credits: SimulatedCredits;
}

/** The price of a video or a sound rises with every started unit of this length. */
export const PRICED_SECONDS = 10;
const DEFAULT_SECONDS = 10;
const CREDITS = { image: 10, video: 20, audio: 5 } as const;

export const planMedia = ({
  outputFormat = 'image',
  media,
}: Pick<TaskRequest, 'outputFormat' | 'media'>): MediaPlan => {
  const { count = 1, shape = 'square', seconds = DEFAULT_SECONDS } = media ?? {};
  const units = Math.ceil(seconds / PRICED_SECONDS);
  const shared = { count, shape, seconds };
  switch (outputFormat) {
    case 'audio':
      return {
        ...shared,
        format: 'audio',
        capability: 'audio_out',
        parts: units,
        credits: simulatedCredits(CREDITS.audio * units),
      };
    case 'video':
      // One prepared file, whatever its length should be.
      return {
        ...shared,
        format: 'video',
        capability: 'video_output',
        parts: 1,
        credits: simulatedCredits(CREDITS.video * units),
      };
    default:
      return {
        ...shared,
        format: 'image',
        capability: 'image_output',
        parts: count,
        credits: simulatedCredits(CREDITS.image * count),
      };
  }
};
