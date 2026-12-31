import { z } from 'zod';

/** Raise this for every contract change. ADR-007 says which part to raise. */
export const CONTRACT_VERSION = '2.13.0';

/**
 * Why a complete task has an answer that is not complete. Only answers of a real model have it, and
 * a page has to ask for live mode first, so an older page never gets it (ADR-027).
 */
export const CutOffSchema = z.literal('output_limit');
export type CutOff = z.infer<typeof CutOffSchema>;

export const UuidSchema = z.uuid();
export type Uuid = z.infer<typeof UuidSchema>;

/** ISO-8601 in UTC, for example 2026-12-23T04:56:38.000Z. Offsets are rejected. */
export const TimestampSchema = z.iso.datetime();
export type Timestamp = z.infer<typeof TimestampSchema>;

export const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

export const CountSchema = z.int().nonnegative();

/**
 * Rises by one with every change of the memory consent. Whoever adds, allows
 * or uses something names the revision that was on the screen when the person acted, and nobody on
 * the way replaces it by a newer one. So a late request from before a withdrawal restores and uses
 * nothing, also if the person has consented again since.
 */
export const MemoryRevisionSchema = CountSchema;

export const RunModeSchema = z.enum(['mock', 'local', 'live']);
export type RunMode = z.infer<typeof RunModeSchema>;

export const CapabilitySchema = z.enum([
  'text',
  'reasoning',
  'image_input',
  'file_input',
  'tools',
  'image_output',
  'video_output',
  'audio_in',
  'audio_out',
  'search',
  'computer',
  'code',
]);
export type Capability = z.infer<typeof CapabilitySchema>;

/** The part an answer plays in an AI Council. */
export const CouncilStageSchema = z.enum(['draft', 'critique', 'synthesis']);
export type CouncilStage = z.infer<typeof CouncilStageSchema>;

/** A council, or the review of one answer by another model (contract 2.7.0). */
export const AnswerStageSchema = z.enum([...CouncilStageSchema.options, 'review']);
export type AnswerStage = z.infer<typeof AnswerStageSchema>;

/** Model IDs are opaque strings. Real IDs come from provider metadata only. */
export const ModelIdSchema = z.string().min(1).max(200);
