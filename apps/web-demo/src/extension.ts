import type { CreditStatement, Job, Uuid } from '@ai-hub/contracts';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ExtraView } from './route.ts';

/** What the ledger of the service says about one run. */
export interface RunCredits {
  readonly used: number;
  readonly released: number;
  readonly held: number;
}

/** What uploads, created files and their previews use on the service together. */
export interface StoredSpace {
  readonly usedBytes: number;
  readonly limitBytes: number;
}

/** A value outside React, with the shape that `useSyncExternalStore` needs. */
export interface Readable<T> {
  readonly get: () => T;
  readonly subscribe: (listener: () => void) => () => void;
}

/** What a service can do whose runs go on without this page. The demo has none of it. */
export interface RunService {
  readonly statement: Readable<CreditStatement | null>;
  /** Null until the service has told it. A new value comes before the state it belongs to. */
  readonly space: Pick<Readable<StoredSpace | null>, 'get'>;
  /** Notes and files that were deleted for certain. Also comes before the state. */
  readonly gone: Pick<Readable<ReadonlySet<Uuid>>, 'get'>;
  /** Null if the final credits cannot be read now. */
  readonly creditsOf: (runId: Uuid) => Promise<RunCredits | null>;
  /** The run that has begun although its start failed in this browser. */
  readonly runBehind: (error: unknown) => Uuid | null;
  /** Finds the runs that began before this page was loaded. */
  readonly restore: () => Promise<{
    readonly run: {
      readonly job: Job;
      readonly modelId: string;
      readonly questionId: Uuid;
    } | null;
    readonly hasLostStart: boolean;
  }>;
}

export interface ExtraPage {
  readonly view: ExtraView;
  readonly icon: LucideIcon;
  readonly label: 'nav.credits' | 'nav.account';
  readonly content: ReactNode;
}

/** The parts of the interface that only the page for the local server has. See ADR-014. */
export interface Extension {
  readonly service: RunService;
  readonly pages: readonly ExtraPage[];
  /** Above the notices of every view. */
  readonly banner: ReactNode;
  /** Changes when an estimate may turn out differently, for example after a lost connection. */
  readonly estimateKey: string;
  /** The person has just signed in, and what had the focus is gone. */
  readonly takesFocus: boolean;
}
