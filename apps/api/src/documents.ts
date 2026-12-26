import { renderDocument, RenderRefusedError, RENDER_LIMITS } from '@ai-hub/artifacts';
import {
  AiHubError,
  type Artifact,
  type DocumentPlan,
  type ErrorCode,
  type Locale,
  type RenderRequest,
  type RunMode,
  type Uuid,
} from '@ai-hub/contracts';
import type { DocumentWork } from '@ai-hub/orchestrator';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { errorData } from './errors.ts';
import type { CreatedFile } from './executor.ts';
import { describeError, type Log } from './log.ts';

/**
 * No file could be made from what the model described. The model call itself was complete, so
 * unlike other errors with the same code, this one says nothing about its usage.
 */
export class DocumentError extends AiHubError {
  constructor(code: ErrorCode) {
    super(errorData(code, randomUUID()));
    this.name = 'DocumentError';
  }
}

export interface DocumentOptions {
  readonly runId: Uuid;
  readonly format: DocumentPlan['format'];
  readonly locale: Locale;
  readonly mode: RunMode;
  readonly signal: AbortSignal;
  readonly checkRoom: (...files: readonly CreatedFile[]) => Promise<void>;
  readonly storeFile: (file: CreatedFile) => Promise<Artifact>;
  readonly log?: Log | undefined;
}

const MAX_NAME_CHARS = 80;

/** The title comes from a model. Only letters and digits of it get into the name of the file. */
export const fileNameOf = (title: string, extension: string): string => {
  const words =
    title
      .normalize('NFC')
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const name = Array.from(words.join('-')).slice(0, MAX_NAME_CHARS).join('').replace(/-$/, '');
  // Windows keeps a few short names for devices, and a title can have no letter at all.
  const isUsable = name !== '' && !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(name);
  return `${isUsable ? name : `ai-hub${name && `-${name}`}`}.${extension}`;
};

/** Reads no more than a request may have, and leaves the check of the plan to the renderer. */
const readPlan = (description: string, format: DocumentPlan['format']) => {
  const refuse = (): DocumentError => new DocumentError('PROVIDER_INVALID_RESPONSE');
  if (Buffer.byteLength(description) > RENDER_LIMITS.requestBytes) throw refuse();
  let plan: unknown;
  try {
    plan = JSON.parse(description);
  } catch {
    throw refuse();
  }
  // Another kind of file than the person asked for is not what they pay for.
  const head = z.object({ format: z.literal(format), title: z.string() }).safeParse(plan);
  if (!head.success) throw refuse();
  return { plan: plan as DocumentPlan, title: head.data.title };
};

/** Makes the file of one task from the description of a model, which is not trusted. */
export const createDocumentWork = (options: DocumentOptions): DocumentWork => {
  const { runId, format, locale, mode, signal, log } = options;
  let file: CreatedFile | undefined;
  const finished = (): CreatedFile => {
    if (!file) throw new TypeError('The file was not made yet');
    return file;
  };

  return {
    format,
    build: async (description) => {
      // Only simulated files are allowed. Any other one would need its own label and approval.
      if (mode !== 'mock') throw new DocumentError('MODE_DISABLED');
      const { plan, title } = readPlan(description, format);
      const request: RenderRequest = {
        plan,
        locale,
        sourceMode: mode,
        createdAt: new Date().toISOString(),
      };
      try {
        const { bytes, mime, extension, preview } = await renderDocument(request, signal);
        const displayName = fileNameOf(title, extension);
        file = { id: randomUUID(), displayName, mime, extension, content: bytes, preview };
      } catch (error) {
        if (signal.aborted) throw error;
        if (error instanceof RenderRefusedError) {
          throw new DocumentError('PROVIDER_INVALID_RESPONSE');
        }
        log?.('run.file_failed', { runId, ...describeError(error) });
        throw new DocumentError('SERVER_FAILED');
      }
    },
    check: () => options.checkRoom(finished()),
    store: () => options.storeFile(finished()),
  };
};
