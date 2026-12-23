import type { Browser } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect } from './support.ts';

/**
 * A proxy on this computer that forwards nothing. Everything a browser context sends to
 * another host reaches it, so it can refuse and record the attempt.
 */
const startRefusingProxy = async (outbound: string[]) => {
  const server = createServer((request, response) => {
    outbound.push(new URL(request.url ?? '').hostname);
    // Closed without an answer, because even an error page would count as a response.
    response.destroy();
  });
  // HTTPS and every kind of WebSocket ask for a tunnel first.
  server.on('connect', (request, socket) => {
    outbound.push(new URL(`http://${request.url ?? ''}`).hostname);
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    address: `127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
};

/**
 * Tabs that Playwright does not manage. It keeps its own tabs visible, and a visible tab is
 * never frozen. Its request routing does not reach these tabs either, so their browser context
 * gets the refusing proxy, which adds to the same `outbound` list as the guard in support.ts.
 */
export const openUnmanagedTabs = async (browser: Browser, outbound: string[]) => {
  const proxy = await startRefusingProxy(outbound);
  const session = await browser.newBrowserCDPSession();
  const { browserContextId } = await session.send('Target.createBrowserContext', {
    proxyServer: proxy.address,
    // Only the app's own address is reached directly.
    proxyBypassList: '<-loopback>;127.0.0.1',
  });
  const openTab = async (url: string) => {
    const { targetId } = await session.send('Target.createTarget', { url, browserContextId });
    const { sessionId } = await session.send('Target.attachToTarget', { targetId, flatten: false });
    let lastId = 0;
    const waiting = new Map<number, (reply: { result?: unknown; error?: unknown }) => void>();
    session.on('Target.receivedMessageFromTarget', (event) => {
      if (event.sessionId !== sessionId) return;
      const reply = JSON.parse(event.message) as { id?: number; result?: unknown };
      if (reply.id !== undefined) waiting.get(reply.id)?.(reply);
    });
    const send = async (method: string, params: object = {}): Promise<unknown> => {
      lastId += 1;
      const id = lastId;
      const { promise, resolve } = Promise.withResolvers<{ result?: unknown; error?: unknown }>();
      waiting.set(id, resolve);
      const message = JSON.stringify({ id, method, params });
      await session.send('Target.sendMessageToTarget', { sessionId, message });
      const { result, error } = await promise;
      expect(error).toBeUndefined();
      return result;
    };
    const evaluate = async (expression: string): Promise<unknown> => {
      const reply = (await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })) as { result: { value?: unknown }; exceptionDetails?: unknown };
      expect(reply.exceptionDetails).toBeUndefined();
      return reply.result.value;
    };
    return {
      evaluate,
      texts: (selector: string) =>
        evaluate(`[...document.querySelectorAll('${selector}')].map((item) => item.textContent)`),
      press: (selector: string) => evaluate(`document.querySelector('${selector}').click()`),
      setLifecycle: (state: 'frozen' | 'active') => send('Page.setWebLifecycleState', { state }),
      type: async (text: string): Promise<void> => {
        await evaluate(`document.querySelector('textarea').focus()`);
        await send('Input.insertText', { text });
      },
    };
  };
  return {
    openTab,
    close: async (): Promise<void> => {
      await session.send('Target.disposeBrowserContext', { browserContextId });
      await proxy.close();
    },
  };
};
