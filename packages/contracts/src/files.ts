import { z } from 'zod';
import { ArtifactSchema } from './content.ts';
import { Sha256Schema, TimestampSchema, UuidSchema } from './primitives.ts';

/** Text files only (ADR-015). Other kinds need a parser with limits of its own first. */
export const UPLOAD_KINDS = ['txt', 'md', 'csv'] as const;
export const UploadKindSchema = z.enum(UPLOAD_KINDS);
export type UploadKind = z.infer<typeof UploadKindSchema>;

export const MAX_UPLOAD_BYTES = 1_048_576;
export const MAX_FILES_PER_PROJECT = 50;
/** Uploads and created files of one person together. */
export const MAX_STORED_BYTES = 20_971_520;

/** A name to show and to suggest for a download. Never used as a path. */
export const FileNameSchema = ArtifactSchema.shape.displayName.refine(
  (name) =>
    name.isWellFormed() && !/[\p{Cc}\p{Bidi_Control}]/u.test(name) && !/^\.|[. ]$/.test(name),
  { error: 'Not a safe file name' },
);

/** A file that a person added to a project. Its content is data and never an instruction. */
export const StoredFileSchema = z.strictObject({
  id: UuidSchema,
  projectId: UuidSchema,
  displayName: FileNameSchema,
  /** Decided by the server from the name and the content, not by the browser. */
  kind: UploadKindSchema,
  sha256: Sha256Schema,
  sizeBytes: z.int().positive().max(MAX_UPLOAD_BYTES),
  createdAt: TimestampSchema,
});
export type StoredFile = z.infer<typeof StoredFileSchema>;
