import {
  FileNameSchema,
  MAX_FILES_PER_PROJECT,
  MAX_UPLOAD_BYTES,
  UploadKindSchema,
  type ErrorCode,
  type LocalState,
  type Locale,
  type Uuid,
} from '@ai-hub/contracts';
import { FORMAT_LOCALE } from '@ai-hub/i18n';
import type { StoredSpace } from './extension.ts';

/**
 * Stored with a consent. Change it whenever the meaning of the consent text changes. The page for
 * the local server asks for something else than the demo, so neither accepts the other's.
 */
export const CONSENT_VERSION = {
  demo: 'project-memory-2',
  server: 'server-project-memory-2',
} as const;

type WithConsents = Pick<LocalState, 'consents'>;

/** The consent that lets the service keep something, whichever text it was given to. */
export const activeConsentOf = ({ consents }: WithConsents) =>
  consents.find(({ purpose, revokedAt }) => purpose === 'project_memory' && revokedAt === null);

/** The consent to exactly the text that this page shows. Only this one lets a task use anything. */
export const memoryConsentOf = (state: WithConsents, canStoreFiles: boolean) => {
  const consent = activeConsentOf(state);
  const version = CONSENT_VERSION[canStoreFiles ? 'server' : 'demo'];
  return consent?.consentVersion === version ? consent : undefined;
};

const KIB = 1024;
export const formatSize = (locale: Locale, bytes: number): string => {
  const [value, unit] =
    bytes < KIB
      ? [bytes, 'byte']
      : bytes < KIB * KIB
        ? [bytes / KIB, 'kilobyte']
        : [bytes / KIB / KIB, 'megabyte'];
  return new Intl.NumberFormat(FORMAT_LOCALE[locale], {
    style: 'unit',
    unit,
    // Short, a browser writes "47 byte" in English.
    unitDisplay: unit === 'byte' ? 'long' : 'short',
    maximumFractionDigits: 1,
  }).format(value);
};

/** Why a file was not stored. The first ones are found before anything is sent. */
export type UploadProblem =
  | 'kind'
  | 'name'
  | 'size'
  | 'empty'
  | 'not_text'
  | 'unreadable'
  | 'room'
  | 'count'
  | ErrorCode
  | 'unexpected';

/** Endings that the server accepts. It decides in the same way, whatever the browser says. */
const kindOf = (name: string) =>
  UploadKindSchema.safeParse(/[^.]\.([^.]+)$/.exec(name)?.[1]?.toLowerCase());

/** All control characters but tab, line feed and carriage return. */
const NOT_TEXT = /[^\P{Cc}\t\n\r]/u;

/** What can be said without reading the file, so a huge one is never loaded. */
export const checkFile = ({
  name,
  size,
}: {
  readonly name: string;
  readonly size: number;
}): UploadProblem | null => {
  if (!kindOf(name).success) return 'kind';
  if (!FileNameSchema.safeParse(name).success) return 'name';
  if (size === 0) return 'empty';
  return size > MAX_UPLOAD_BYTES ? 'size' : null;
};

export const checkContent = (bytes: Uint8Array): UploadProblem | null => {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (NOT_TEXT.test(text)) return 'not_text';
    return text.trim() === '' ? 'empty' : null;
  } catch {
    return 'not_text';
  }
};

export const checkRoom = (
  state: LocalState,
  projectId: Uuid,
  size: number,
  /** Unknown until the service has told it. Then the service alone decides. */
  space: StoredSpace | null,
): UploadProblem | null => {
  const inProject = state.files.filter((file) => file.projectId === projectId);
  if (inProject.length >= MAX_FILES_PER_PROJECT) return 'count';
  return space && space.usedBytes + size > space.limitBytes ? 'room' : null;
};
