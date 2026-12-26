import type { Locale, Uuid } from '@ai-hub/contracts';
import { screenshotName } from '@ai-hub/fixtures';
import type { BrowserWork, BrowserWorker } from '@ai-hub/orchestrator';
import { randomUUID } from 'node:crypto';
import type { RunExecutor } from './executor.ts';
import { describeError, type Log } from './log.ts';

export interface BrowsingOptions extends Pick<
  Parameters<RunExecutor['run']>[0],
  'checkRoom' | 'storeFile'
> {
  readonly runId: Uuid;
  readonly locale: Locale;
  readonly worker: BrowserWorker;
  readonly log?: Log | undefined;
}

/** The browser of one task. Its screenshots are created files of the person. */
export const createBrowserWork = (options: BrowsingOptions): BrowserWork => {
  const { runId, locale, worker, checkRoom, storeFile, log } = options;
  return {
    open: async (signal) => {
      try {
        return await worker.open(signal);
      } catch (error) {
        if (!signal.aborted) log?.('run.browser_failed', { runId, ...describeError(error) });
        throw error;
      }
    },
    checkRoom: () => checkRoom(),
    storeScreenshot: (content, count) =>
      storeFile({
        id: randomUUID(),
        displayName: screenshotName(count, locale),
        mime: 'image/png',
        extension: 'png',
        content,
        // A picture has no text to show in advance.
        preview: { sections: [], isPartial: true },
      }),
  };
};
