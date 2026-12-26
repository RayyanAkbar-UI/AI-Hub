import type { Artifact, Locale, TaskRequest, Uuid } from '@ai-hub/contracts';
import { loadSampleBytes, SAMPLE_SECONDS, sampleFileFor } from '@ai-hub/fixtures';
import { createTranslator } from '@ai-hub/i18n';
import { createAudio, describeMedia, renderImage, type MediaFile } from '@ai-hub/media';
import { planMedia, type MediaWork } from '@ai-hub/orchestrator';
import { randomUUID } from 'node:crypto';
import { DocumentError, fileNameOf } from './documents.ts';
import type { CreatedFile } from './executor.ts';
import { describeError, type Log } from './log.ts';

export interface MediaWorkOptions {
  readonly runId: Uuid;
  readonly request: Pick<TaskRequest, 'mode' | 'outputFormat' | 'media'>;
  readonly locale: Locale;
  readonly signal: AbortSignal;
  readonly checkRoom: (...files: readonly CreatedFile[]) => Promise<void>;
  readonly storeFiles: (files: readonly CreatedFile[]) => Promise<readonly Artifact[]>;
  readonly log?: Log | undefined;
}

/** No code makes a video. The task gets a copy of the prepared one, which has a fixed length. */
const copyVideo = async (locale: Locale): Promise<MediaFile> => {
  const sample = sampleFileFor('video', locale);
  const bytes = sample && (await loadSampleBytes(sample.id));
  if (!bytes) throw new TypeError('There is no prepared video');
  const t = createTranslator(locale);
  const title = t('media.videoTitle');
  const facts = t('media.videoFacts', { seconds: SAMPLE_SECONDS.video });
  const { mime, extension } = sample;
  return { bytes, mime, extension, title, preview: describeMedia(title, facts, locale) };
};

/** Makes the images, the sound or the video of one task. No model and no text of the person. */
export const createMediaWork = (options: MediaWorkOptions): MediaWork => {
  const { runId, request, locale, signal, log } = options;
  const { format, count, shape, seconds, parts } = planMedia(request);
  const createdAt = new Date().toISOString();
  const files: CreatedFile[] = [];
  let built = 0;

  const add = ({ bytes, mime, extension, title, preview }: MediaFile): void => {
    const displayName = fileNameOf(title, extension);
    files.push({ id: randomUUID(), displayName, mime, extension, content: bytes, preview });
  };
  const audio = format === 'audio' ? createAudio({ seconds, locale, createdAt }) : undefined;
  const finished = (): readonly CreatedFile[] => {
    if (built !== parts || files.length !== count) throw new TypeError('A file is missing');
    return files;
  };

  return {
    build: async () => {
      // Only simulated files are allowed. Any other one would need its own label and approval.
      if (request.mode !== 'mock') throw new DocumentError('MODE_DISABLED');
      try {
        built += 1;
        if (audio) {
          await audio.addPart(signal);
          if (built === parts) add(audio.finish());
        } else if (format === 'video') {
          add(await copyVideo(locale));
        } else {
          add(await renderImage({ shape, number: built, count, locale, createdAt }, signal));
        }
      } catch (error) {
        if (signal.aborted) throw error;
        log?.('run.file_failed', { runId, ...describeError(error) });
        throw new DocumentError('SERVER_FAILED');
      }
    },
    check: () => options.checkRoom(...finished()),
    store: () => options.storeFiles(finished()),
  };
};
