import { practiceSite, type PracticeSite } from '@ai-hub/fixtures';
import type { BrowserWorker } from '@ai-hub/orchestrator';
import { findBrowser } from './find-browser.ts';
import { launchBrowser } from './launch.ts';
import { createSession } from './session.ts';

export interface BrowserWorkerOptions {
  /** Undefined if there is none. Without this option, AI Hub looks for one that is installed. */
  readonly executablePath?: (() => string | undefined) | undefined;
  readonly site?: PracticeSite | undefined;
}

/**
 * Browsers of their own for the tasks of AI Hub. Each task gets a new one with an empty profile. It
 * never touches the browser of the person, and it reaches only the practice site, which is in memory.
 */
export const createBrowserWorker = (options: BrowserWorkerOptions = {}): BrowserWorker => {
  const { executablePath = findBrowser, site = practiceSite } = options;
  return {
    isAvailable: () => executablePath() !== undefined,
    open: async (signal) => {
      const path = executablePath();
      if (path === undefined) throw new Error('There is no browser on this computer');
      signal.throwIfAborted();
      const browser = await launchBrowser(path);
      try {
        // It may have been stopped while it started.
        signal.throwIfAborted();
        return await createSession(browser, site, signal);
      } catch (error) {
        await browser.close();
        throw error;
      }
    },
  };
};
