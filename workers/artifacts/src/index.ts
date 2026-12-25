import type { RenderRequest } from '@ai-hub/contracts';

/** A finished file. The caller adds the owner, the hash and the place where it is stored. */
export interface RenderedFile {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly mime: string;
  readonly extension: RenderRequest['plan']['format'];
}

/**
 * Turns a plan into a file (ADR-015). It checks the plan again, reads no file, opens no
 * connection and runs nothing from the plan. The same request gives the same bytes. P3-01
 * implements it.
 */
export type RenderDocument = (request: RenderRequest, signal: AbortSignal) => Promise<RenderedFile>;
