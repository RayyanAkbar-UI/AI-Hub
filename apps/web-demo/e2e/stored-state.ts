import type { Page } from '@playwright/test';

export type Stored = Record<string, unknown> & {
  readonly epoch: string;
  readonly schedules: Record<string, unknown>[];
  readonly workflows: Record<string, unknown>[];
  readonly occurrences: { readonly dueAt: string; readonly outcome: string }[];
  readonly workflowRuns: unknown[];
};

export const storedState = (page: Page): Promise<Stored> =>
  page.evaluate(
    () =>
      new Promise<Stored>((resolve, reject) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onerror = () => reject(new Error('open failed'));
        open.onsuccess = () => {
          const read = open.result.transaction('state').objectStore('state').get('current');
          read.onerror = () => reject(new Error('read failed'));
          read.onsuccess = () => {
            resolve(read.result as Stored);
            open.result.close();
          };
        };
      }),
  );

/** Changes the stored state, and no page hears of it. */
export const changeStored = (page: Page, change: Record<string, unknown>): Promise<void> =>
  page.evaluate(
    (given) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onerror = () => reject(new Error('open failed'));
        open.onsuccess = () => {
          const write = open.result.transaction('state', 'readwrite');
          const store = write.objectStore('state');
          const read = store.get('current');
          read.onsuccess = () => store.put({ ...(read.result as object), ...given }, 'current');
          write.onerror = () => reject(new Error('write failed'));
          write.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
    change,
  );
