/** Limits of the renderer itself (ADR-016). `DOCUMENT_LIMITS` bounds the plan. */
export const RENDER_LIMITS = {
  /** A request as JSON, before it is parsed. The largest valid plan needs about 3 MB. */
  requestBytes: 4_194_304,
  /** The same limit for a request that is already an object. Each value counts 8 besides its text. */
  requestUnits: 4_194_304,
  requestDepth: 12,
  /** A finished file. */
  fileBytes: 10_485_760,
  pdfPages: 1_000,
  /** With the slides that continue a long table. */
  slides: 200,
} as const;
