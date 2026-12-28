import { GUARDED_NAMES } from '@ai-hub/config';
import { expect, type Page } from '@playwright/test';

/** Names that sound like a connection, and why the guard leaves them alone. */
const HARMLESS = [
  // Exists only beside a connection that the guard refuses or limits.
  /^RTC(?!PeerConnection$)/,
  /^WebTransport.|^WebSocketError$|^XMLHttpRequest.|^FetchLaterResult$/,
  /^Push(?!Manager$)|^BackgroundFetchRe|^Presentation(?!Request$)|^Payment(?!Request$)/,
  // The page's policy limits it to the files of the app, and the demo works offline with one.
  /^ServiceWorker/,
  // Only with recognition on this device. See voice-listener.ts and its tests.
  /^(?:webkit)?Speech|^speechSynthesis$/,
  // Not a connection.
  /^Worklet$|^AudioWorklet|^WorkletGlobal/,
];
const SOUNDS_LIKE_ONE =
  /RTC|Transport|Socket|EventSource|[Ff]etch|XMLHttp|Worker|Push|Presentation|Payment|SyncManager|RemotePlayback|[Ss]peech/;

/** The page must refuse or limit every way to connect that this browser has. */
export const expectEveryWayGuarded = async (page: Page): Promise<void> => {
  const names = await page.evaluate(() => Object.getOwnPropertyNames(globalThis));
  const connecting = names.filter((name) => SOUNDS_LIKE_ONE.test(name));
  expect(connecting).toContain('WebSocket');
  expect(
    connecting.filter(
      (name) => !GUARDED_NAMES.includes(name) && !HARMLESS.some((known) => known.test(name)),
    ),
    'names that nobody has looked at',
  ).toEqual([]);

  const results = await page.evaluate(async () => {
    const outcome = async (action: () => unknown) => {
      try {
        await action();
        return 'allowed';
      } catch (error) {
        return (error as Error).name;
      }
    };
    const construct = (name: string, ...args: unknown[]) =>
      Reflect.construct(Reflect.get(globalThis, name) as new () => object, args) as object;
    const call = (name: string, method: string) => {
      const { prototype } = Reflect.get(globalThis, name) as { prototype: object };
      return (Reflect.get(prototype, method) as () => unknown).call(undefined);
    };
    const away = 'https://provider.invalid/v1';
    const actions: Record<string, () => unknown> = {
      fetch: () => fetch(away),
      fetchLater: () => (Reflect.get(globalThis, 'fetchLater') as (url: string) => unknown)(away),
      xhr: () => new XMLHttpRequest().open('GET', away),
      beacon: () => navigator.sendBeacon(away, 'x'),
      WebSocket: () => construct('WebSocket', 'wss://provider.invalid/v1'),
      WebSocketStream: () => construct('WebSocketStream', 'wss://provider.invalid/v1'),
      EventSource: () => construct('EventSource', away),
      WebTransport: () => construct('WebTransport', away),
      RTCPeerConnection: () => construct('RTCPeerConnection'),
      webkitRTCPeerConnection: () => construct('webkitRTCPeerConnection'),
      ofPrototype: () => {
        const { constructor } = RTCPeerConnection.prototype as { constructor: unknown };
        return new (constructor as new () => object)();
      },
      PresentationRequest: () => construct('PresentationRequest', away),
      PaymentRequest: () => construct('PaymentRequest', [{ supportedMethods: away }], {}),
      Worker: () => construct('Worker', './sw.js'),
      SharedWorker: () => construct('SharedWorker', './sw.js'),
      push: () => call('PushManager', 'subscribe'),
      backgroundFetch: () => call('BackgroundFetchManager', 'fetch'),
      playback: () => call('RemotePlayback', 'prompt'),
    };
    return Promise.all(
      Object.entries(actions).map(async ([name, action]) => `${name}: ${await outcome(action)}`),
    );
  });
  expect(results.filter((result) => !result.endsWith(': NetworkBlockedError'))).toEqual([]);
};
