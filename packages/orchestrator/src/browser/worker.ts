import type { BrowserAction, BrowserStepResult } from '@ai-hub/contracts';

/*
 * What the engine needs from a browser. The browser itself is in `workers/agent`, so that nothing of
 * it gets into the page or the Windows app.
 */

export interface NotDone {
  readonly outcome: 'blocked' | 'failed';
  readonly reason: NonNullable<BrowserStepResult['reason']>;
}

export interface PageText {
  readonly url: string;
  readonly title: string;
  readonly text: string;
}

export type ActResult =
  | {
      readonly outcome: 'done';
      /** Of `read`. */
      readonly page?: PageText;
      /** Of `screenshot`, as PNG. */
      readonly image?: Uint8Array;
    }
  | NotDone;

/** What would be sent, read from the real form. */
export interface PreparedForm {
  readonly destination: string;
  /** The text of the button on the page. */
  readonly button: string;
  readonly fields: readonly {
    /** Empty if the page shows no name for it. */
    readonly label: string;
    readonly name: string;
    readonly value: string;
    readonly isHidden: boolean;
  }[];
}

/**
 * One browser of its own for one task. It decides from the real page what is allowed. One call after
 * the other. After `close`, every open call ends.
 */
export interface BrowserSession {
  readonly act: (action: Exclude<BrowserAction, { type: 'submit' }>) => Promise<ActResult>;
  /** Sends nothing. */
  readonly prepareForm: (target: string) => Promise<PreparedForm | NotDone>;
  /**
   * Sends the form of the last `prepareForm`, once. Fails without sending anything if the page, the
   * destination or a value is no longer the same.
   */
  readonly sendForm: () => Promise<ActResult>;
  /** Ends the browser and deletes its profile. Idempotent, and never throws. */
  readonly close: () => Promise<void>;
}

export interface BrowserWorker {
  /** Whether there is a browser on this computer. */
  readonly isAvailable: () => boolean;
  /** Ends the browser by itself if the signal is aborted. */
  readonly open: (signal: AbortSignal) => Promise<BrowserSession>;
}
