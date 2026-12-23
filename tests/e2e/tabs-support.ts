import type { BrowserContext, Page } from '@playwright/test';
import { expect, openApp } from './support.ts';

/** Removes the signal between tabs, as if every one of them were missed. */
export const switchSignalOff = async (context: BrowserContext): Promise<void> => {
  await context.addInitScript(() => {
    Reflect.deleteProperty(globalThis, 'BroadcastChannel');
  });
};

const setVisibility = (page: Page, value: DocumentVisibilityState): Promise<void> =>
  page.evaluate((visibility) => {
    Object.defineProperty(document, 'visibilityState', { value: visibility, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);

/** Playwright keeps every tab visible, so tests change what the page is told. */
export const sendToBackground = (page: Page): Promise<void> => setVisibility(page, 'hidden');
export const resume = (page: Page): Promise<void> => setVisibility(page, 'visible');

export interface StoredState {
  readonly schemaVersion: number;
  readonly epoch: string;
  readonly origin: string;
  readonly conversations: readonly { readonly id: string }[];
  readonly messages: readonly {
    readonly role: string;
    readonly conversationId: string;
    readonly contentParts: readonly { readonly text: string }[];
  }[];
  readonly draft: { readonly text: string };
  readonly simulatedCreditBalance: number;
}

/** Opens the database without a version, so it never upgrades anything. */
export const readDatabase = (
  page: Page,
): Promise<{ readonly version: number; readonly state: StoredState }> =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onerror = () => reject(new Error('open failed'));
        open.onsuccess = () => {
          const database = open.result;
          const saved = database.transaction('state').objectStore('state').get('current');
          saved.onsuccess = () => {
            resolve({ version: database.version, state: saved.result as StoredState });
            database.close();
          };
        };
      }),
  );

export const setBalance = (page: Page, credits: number): Promise<void> =>
  page.evaluate(
    (balance) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onerror = () => reject(new Error('open failed'));
        open.onsuccess = () => {
          const transaction = open.result.transaction('state', 'readwrite');
          const store = transaction.objectStore('state');
          const saved = store.get('current');
          saved.onsuccess = () => {
            store.put({ ...(saved.result as object), simulatedCreditBalance: balance }, 'current');
          };
          transaction.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
    credits,
  );

export const userMessages = (page: Page) => page.locator('.message-user .message-text');
export const allMessages = (page: Page) => page.locator('.message-text');
export const credits = (page: Page) => page.locator('.credits');
export const prompt = (page: Page) => page.getByRole('textbox');

/**
 * Opens every conversation of the rail and compares what this tab shows with the stored data.
 * Tabs that start at the same time create separate conversations, and the screen shows one at a
 * time. Never reloads, so the tab must have learned about the work of the others by itself.
 */
export const expectStoredConversations = async (page: Page): Promise<void> => {
  const { state } = await readDatabase(page);
  const links = page.locator('.rail .conversation-list a');
  const listed = () =>
    links.evaluateAll((items) =>
      items.map((item) => (item.getAttribute('href') ?? '').replace('#chat/', '')).sort(),
    );
  await expect
    .poll(listed, 'the rail lists exactly the stored conversations')
    .toEqual(state.conversations.map(({ id }) => id).sort());

  let shown = 0;
  for (const { id } of state.conversations) {
    await page.locator(`.rail .conversation-list a[href="#chat/${id}"]`).click();
    const texts = state.messages
      .filter(({ conversationId }) => conversationId === id)
      .map(({ contentParts }) => contentParts[0]?.text ?? '');
    await expect(allMessages(page), 'the messages of one conversation, in order').toHaveText(texts);
    shown += await allMessages(page).count();
  }
  expect(shown, 'every stored message is shown once').toBe(state.messages.length);
};

/** Pause of the mock service before each of the five chunks of an answer. */
const CHUNK_MS = 120;

interface HeldPage {
  /** Lets one waiting chunk through, or returns false if none is waiting. */
  releaseChunk: () => boolean;
  releaseAll: () => void;
}

/** Opens the app in a tab whose runs wait before every chunk. Other tabs are not affected. */
export const openWithHeldRuns = async (page: Page) => {
  await page.addInitScript((chunkMs) => {
    const held = new Map<number, () => void>();
    let holding = true;
    const originalSet = globalThis.setTimeout.bind(globalThis) as (
      callback: () => void,
      delay?: number,
      ...args: unknown[]
    ) => number;
    const originalClear = globalThis.clearTimeout.bind(globalThis);
    let nextId = 1_000_000;
    Object.assign(globalThis, {
      setTimeout: (callback: () => void, delay?: number, ...args: unknown[]): number => {
        if (!holding || delay !== chunkMs) return originalSet(callback, delay, ...args);
        nextId += 1;
        held.set(nextId, callback);
        return nextId;
      },
      clearTimeout: (id: number): void => {
        if (!held.delete(id)) originalClear(id);
      },
      releaseChunk: (): boolean => {
        const [next] = held;
        if (!next) return false;
        held.delete(next[0]);
        next[1]();
        return true;
      },
      releaseAll: (): void => {
        holding = false;
        for (const callback of held.values()) callback();
        held.clear();
      },
    });
  }, CHUNK_MS);
  await openApp(page);
  return {
    stream: async (chunks: number): Promise<void> => {
      for (let chunk = 0; chunk < chunks; chunk += 1) {
        await page.waitForFunction(() => (globalThis as unknown as HeldPage).releaseChunk());
      }
    },
    finish: (): Promise<void> =>
      page.evaluate(() => (globalThis as unknown as HeldPage).releaseAll()),
  };
};

export const expectDefaults = async (page: Page): Promise<void> => {
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('radio', { name: 'Bahasa Indonesia' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Gelap' })).toBeChecked();
};

export const expectEmpty = async (page: Page): Promise<void> => {
  await expect(page.getByText('Belum ada percakapan.')).toBeVisible();
  await expect(allMessages(page)).toHaveCount(0);
  await expect(prompt(page)).toHaveValue('');
  await expect(credits(page)).toHaveText('1.000 kredit demo');
};
