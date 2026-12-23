import { z } from 'zod';

/** Raise this for every contract change. ADR-007 says which part to raise. */
export const CONTRACT_VERSION = '2.1.0';

export const UuidSchema = z.uuid();
export type Uuid = z.infer<typeof UuidSchema>;

/** ISO-8601 in UTC, for example 2026-12-23T04:56:38.000Z. Offsets are rejected. */
export const TimestampSchema = z.iso.datetime();
export type Timestamp = z.infer<typeof TimestampSchema>;

export const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

export const CountSchema = z.int().nonnegative();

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

/** Model IDs are opaque strings. Real IDs come from provider metadata only. */
export const ModelIdSchema = z.string().min(1).max(200);
