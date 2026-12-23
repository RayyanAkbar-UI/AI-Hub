import { isLoopbackHost, NetworkBlockedError } from './network-policy.ts';

const LOCAL_PROTOCOLS = new Set(['blob:', 'data:']);

/** Same-origin, loopback and in-memory URLs only. Errors name the host, never the full URL. */
export const assertBrowserUrlAllowed = (input: string | URL, base: string): void => {
  const url = new URL(input, base);
  if (LOCAL_PROTOCOLS.has(url.protocol)) return;
  if (url.host === new URL(base).host || isLoopbackHost(url.hostname)) return;
  throw new NetworkBlockedError(url.hostname);
};

/**
 * Second layer behind the page's Content-Security-Policy. Wraps the browser's
 * request APIs so that an outbound call fails before anything is sent.
 */
export const installBrowserNetworkGuard = (target: typeof globalThis): void => {
  const base = target.location.href;

  const originalFetch = target.fetch.bind(target);
  target.fetch = async (input, init) => {
    assertBrowserUrlAllowed(input instanceof target.Request ? input.url : input, base);
    return originalFetch(input, init);
  };

  const xhr = target.XMLHttpRequest.prototype;
  const originalOpen = Reflect.get(xhr, 'open') as (...args: unknown[]) => void;
  Reflect.set(xhr, 'open', function (this: XMLHttpRequest, ...args: unknown[]) {
    assertBrowserUrlAllowed(String(args[1]), base);
    originalOpen.apply(this, args);
  });

  const guardConstructor = <C extends new (...args: never[]) => object>(constructor: C): C =>
    new Proxy(constructor, {
      construct(inner, args: unknown[], newTarget) {
        assertBrowserUrlAllowed(String(args[0]), base);
        return Reflect.construct(inner, args, newTarget) as object;
      },
    });
  target.WebSocket = guardConstructor(target.WebSocket);
  target.EventSource = guardConstructor(target.EventSource);

  const navigator = target.navigator;
  const originalBeacon = navigator.sendBeacon.bind(navigator);
  navigator.sendBeacon = (url, data) => {
    assertBrowserUrlAllowed(url, base);
    return originalBeacon(url, data);
  };
};
