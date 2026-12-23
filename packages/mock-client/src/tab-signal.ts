/** Tells other tabs that the stored state may have changed. It carries no content. */
export interface TabSignal {
  post(): void;
  /** Calls the listener when the state should be read again. */
  subscribe(listener: () => void): () => void;
}

/**
 * Also asks for a read when the page is shown again, because a sleeping tab can miss a
 * signal. Only the screen depends on this: every write checks the stored epoch itself.
 */
export const createBrowserTabSignal = (
  page: Window & typeof globalThis,
  name = 'ai-hub-demo',
): TabSignal => {
  const open = (): BroadcastChannel | undefined => {
    try {
      return new page.BroadcastChannel(name);
    } catch {
      return undefined;
    }
  };
  const channel = open();

  return {
    post: () => channel?.postMessage(null),
    subscribe: (listener) => {
      const onVisible = (): void => {
        if (page.document.visibilityState === 'visible') listener();
      };
      channel?.addEventListener('message', listener);
      page.document.addEventListener('visibilitychange', onVisible);
      page.addEventListener('pageshow', listener);
      return () => {
        channel?.removeEventListener('message', listener);
        page.document.removeEventListener('visibilitychange', onVisible);
        page.removeEventListener('pageshow', listener);
      };
    },
  };
};
