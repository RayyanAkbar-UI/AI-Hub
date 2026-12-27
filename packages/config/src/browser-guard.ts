import { isLoopbackHost, NetworkBlockedError } from './network-policy.ts';

const LOCAL_PROTOCOLS = new Set(['blob:', 'data:']);

/** Same-origin, loopback and in-memory URLs only. Errors name the host, never the full URL. */
export const assertBrowserUrlAllowed = (input: string | URL, base: string): void => {
  const url = new URL(input, base);
  if (LOCAL_PROTOCOLS.has(url.protocol)) return;
  if (url.host === new URL(base).host || isLoopbackHost(url.hostname)) return;
  throw new NetworkBlockedError(url.hostname);
};

/** Constructors that connect to the address in their first argument. */
const LIMITED_CONSTRUCTORS = ['WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport'];

/**
 * Constructors that AI Hub never needs. The first ones connect to other devices, and the page's
 * policy has no rule for them. A worker would start without this guard.
 */
const REFUSED_CONSTRUCTORS = [
  'RTCPeerConnection',
  'webkitRTCPeerConnection',
  'mozRTCPeerConnection',
  'PresentationRequest',
  'PaymentRequest',
  'Worker',
  'SharedWorker',
];

/** Methods that AI Hub never needs, by the class that has them. They go on without the page. */
const REFUSED_METHODS = [
  ['PushManager', 'subscribe'],
  ['BackgroundFetchManager', 'fetch'],
  ['SyncManager', 'register'],
  ['PeriodicSyncManager', 'register'],
  ['RemotePlayback', 'prompt'],
] as const;

/**
 * Every global name that the guard changes. A browser test compares it with the names that the
 * browser has, so that a new way to connect is noticed.
 */
export const GUARDED_NAMES: readonly string[] = [
  'fetch',
  'fetchLater',
  'XMLHttpRequest',
  ...LIMITED_CONSTRUCTORS,
  ...REFUSED_CONSTRUCTORS,
  ...REFUSED_METHODS.map(([name]) => name),
];

type AnyFunction = (this: unknown, ...args: unknown[]) => unknown;
type AnyConstructor = new (...args: unknown[]) => object;

/**
 * Second layer behind the page's Content-Security-Policy. Wraps the browser's ways to connect, so
 * that an outbound call fails before anything is sent. The page's own server, this computer and
 * addresses in memory stay reachable with the usual calls. A browser does not have every name.
 */
export const installBrowserNetworkGuard = (target: typeof globalThis): void => {
  const base = target.location.href;
  const read = (name: string): unknown => Reflect.get(target, name);
  /** The address of a request, or of anything else that an API accepts as one. */
  const assertAllowed = (input: unknown): void =>
    assertBrowserUrlAllowed(input instanceof target.Request ? input.url : String(input), base);

  const originalFetch = target.fetch.bind(target);
  target.fetch = async (input, init) => {
    assertAllowed(input);
    return originalFetch(input, init);
  };

  const wrap = (
    owner: object | undefined,
    name: string,
    check: (args: readonly unknown[]) => void,
  ): void => {
    const original = owner && (Reflect.get(owner, name) as unknown);
    if (!owner || typeof original !== 'function') return;
    Reflect.set(owner, name, function (this: unknown, ...args: unknown[]) {
      check(args);
      return (original as AnyFunction).apply(this, args);
    });
  };
  const refuse = (name: string) => (): never => {
    throw new NetworkBlockedError(`${name}, which AI Hub does not use`);
  };

  wrap(target, 'fetchLater', ([input]) => assertAllowed(input));
  wrap(target.XMLHttpRequest.prototype, 'open', ([, url]) => assertAllowed(url));
  wrap(target.navigator, 'sendBeacon', ([url]) => assertAllowed(url));
  for (const [name, method] of REFUSED_METHODS) {
    const owner = read(name);
    if (typeof owner === 'function') {
      wrap(owner.prototype as object, method, refuse(`${name}.${method}`));
    }
  }

  const guardConstructor = (name: string, check: (args: readonly unknown[]) => void): void => {
    const original = read(name);
    if (typeof original !== 'function') return;
    const guarded = new Proxy(original as AnyConstructor, {
      construct(inner, args: unknown[], newTarget) {
        check(args);
        return Reflect.construct(inner, args, newTarget) as object;
      },
    });
    Reflect.set(target, name, guarded);
    Reflect.set(original.prototype as object, 'constructor', guarded);
  };
  for (const name of LIMITED_CONSTRUCTORS) guardConstructor(name, ([url]) => assertAllowed(url));
  for (const name of REFUSED_CONSTRUCTORS) guardConstructor(name, refuse(name));
};
