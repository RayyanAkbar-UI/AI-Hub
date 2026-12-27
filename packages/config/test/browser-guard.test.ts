import { describe, expect, it, vi } from 'vitest';
import { GUARDED_NAMES, installBrowserNetworkGuard, NetworkBlockedError } from '../src/index.ts';

/** A page with stand-ins, so that a call that gets through is counted and connects to nothing. */
const createPage = (without: readonly string[] = []) => {
  const reached = vi.fn<(name: string) => void>();
  const standIn = (name: string) =>
    class {
      constructor() {
        reached(name);
      }
      open() {
        reached(name);
      }
    };
  const page: Record<string, unknown> = {
    location: { href: 'http://127.0.0.1:4173/#settings' },
    Request,
    navigator: { sendBeacon: () => reached('sendBeacon') },
  };
  for (const name of GUARDED_NAMES) {
    if (!without.includes(name)) page[name] = standIn(name);
  }
  page['fetch'] = async () => reached('fetch');
  if (!without.includes('fetchLater')) page['fetchLater'] = () => reached('fetchLater');
  installBrowserNetworkGuard(page as unknown as typeof globalThis);
  const make = (name: string, ...args: unknown[]) =>
    Reflect.construct(page[name] as new () => object, args) as object;
  return { page, reached, make };
};

describe('the guard of the page', () => {
  const LIMITED = ['WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport'];

  it.each(LIMITED)('lets %s reach only the own server and this computer', (name) => {
    const { reached, make } = createPage();
    for (const address of ['/v1/runs', 'http://127.0.0.1:4173/x', 'http://localhost:9/']) {
      make(name, address);
      make(name, new URL(address, 'http://127.0.0.1:4173'));
    }
    expect(reached).toHaveBeenCalledTimes(6);
    for (const address of [
      'https://provider.invalid/',
      '//provider.invalid/x',
      'wss://203.0.113.7',
    ]) {
      expect(() => make(name, address)).toThrow(NetworkBlockedError);
      expect(() => make(name, new URL(address, 'http://127.0.0.1:4173'))).toThrow(
        NetworkBlockedError,
      );
    }
    expect(reached).toHaveBeenCalledTimes(6);
  });

  it('limits every kind of request, also with a Request object', async () => {
    const { page, reached } = createPage();
    const { fetch, fetchLater, navigator } = page as unknown as {
      fetch: (input: unknown) => Promise<unknown>;
      fetchLater: (input: unknown) => unknown;
      navigator: Navigator;
    };
    for (const input of ['https://provider.invalid/', new Request('https://provider.invalid/')]) {
      await expect(fetch(input)).rejects.toThrow(NetworkBlockedError);
      expect(() => fetchLater(input)).toThrow(NetworkBlockedError);
    }
    expect(() => navigator.sendBeacon('https://provider.invalid/')).toThrow(NetworkBlockedError);
    expect(reached).not.toHaveBeenCalled();
    await fetch('/v1/account');
    await fetch('blob:http://127.0.0.1:4173/1');
    await fetch(new Request('http://127.0.0.1:4173/v1/account'));
    fetchLater('/v1/account');
    navigator.sendBeacon('/v1/account');
    expect(reached).toHaveBeenCalledTimes(5);
  });

  it.each([
    'RTCPeerConnection',
    'webkitRTCPeerConnection',
    'mozRTCPeerConnection',
    'PresentationRequest',
    'PaymentRequest',
    'Worker',
    'SharedWorker',
  ])('never makes a %s, not even for this computer', (name) => {
    const { reached, make } = createPage();
    expect(() => make(name)).toThrow(NetworkBlockedError);
    expect(() => make(name, 'http://127.0.0.1:4173/x.js')).toThrow(NetworkBlockedError);
    expect(reached).not.toHaveBeenCalled();
  });

  it('works in a browser without the newer names', () => {
    const { page, make } = createPage(
      GUARDED_NAMES.filter(
        (name) => !['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].includes(name),
      ),
    );
    expect(page).not.toHaveProperty('WebTransport');
    expect(page).not.toHaveProperty('fetchLater');
    expect(() => make('WebSocket', 'wss://provider.invalid/')).toThrow(NetworkBlockedError);
  });
});
