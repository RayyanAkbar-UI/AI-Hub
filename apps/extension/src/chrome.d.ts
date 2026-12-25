/** The few parts of the Chrome API that the extension uses. Written by hand, see ADR-021. */
declare namespace chrome {
  interface Tab {
    readonly id?: number;
    readonly windowId: number;
    readonly status?: 'unloaded' | 'loading' | 'complete';
    /** The next two are only there for a tab that the extension may read. */
    readonly url?: string;
    readonly title?: string;
    readonly discarded: boolean;
    readonly frozen?: boolean;
    readonly lastAccessed?: number;
  }

  namespace tabs {
    const query: (filter: {
      readonly active?: boolean;
      readonly currentWindow?: boolean;
      readonly url?: string;
    }) => Promise<Tab[]>;
    const get: (tabId: number) => Promise<Tab>;
    const getCurrent: () => Promise<Tab | undefined>;
    const create: (options: {
      readonly url: string;
      readonly active?: boolean;
      readonly openerTabId?: number;
    }) => Promise<Tab>;
    const update: (tabId: number, change: { readonly active: boolean }) => Promise<unknown>;
    const remove: (tabId: number) => Promise<void>;
  }

  namespace windows {
    const update: (windowId: number, change: { readonly focused: boolean }) => Promise<unknown>;
  }

  namespace scripting {
    /** `func` runs in the page and knows nothing from outside but its arguments. */
    const executeScript: <A extends readonly unknown[], R>(injection: {
      readonly target: { readonly tabId: number; readonly allFrames?: boolean };
      readonly func: (...args: A) => R;
      readonly args?: A;
    }) => Promise<{ readonly frameId: number; readonly result?: Awaited<R> }[]>;
  }

  namespace permissions {
    interface Hosts {
      readonly origins: readonly string[];
    }
    const contains: (hosts: Hosts) => Promise<boolean>;
    const request: (hosts: Hosts) => Promise<boolean>;
  }

  namespace storage.local {
    const get: (keys: readonly string[]) => Promise<Record<string, unknown>>;
    const set: (values: Readonly<Record<string, unknown>>) => Promise<void>;
  }

  namespace runtime {
    const getURL: (path: string) => string;
  }

  namespace dom {
    const openOrClosedShadowRoot: (element: HTMLElement) => ShadowRoot | null;
  }
}
