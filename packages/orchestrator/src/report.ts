import type { Citation, SourceCheck, Uuid } from '@ai-hub/contracts';
import type { ReadSource } from '@ai-hub/providers';

/** An answer that fixed code writes around the claims that were checked. */
export interface TaskReport {
  /** Of research: the sources that were read, now that it is known whether a claim quotes them. */
  readonly sources: readonly SourceCheck[];
  readonly before: string;
  readonly citations: readonly Citation[];
  readonly after: string;
}

/** What `writeReport` of the engine needs, for research and for the browser. */
export interface ReportWork {
  /** For the model, each page once. */
  readonly sources: () => readonly ReadSource[];
  /** What there is to say about the sources if there is no report. */
  readonly unused: () => readonly SourceCheck[];
  /** Checks what the model claims. Undefined if nobody can read the proposal. */
  readonly report: (proposal: string, answerId: Uuid) => Promise<TaskReport | undefined>;
}
