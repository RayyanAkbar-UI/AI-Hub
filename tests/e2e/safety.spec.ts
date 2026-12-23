import { createServer, type AddressInfo } from 'node:net';
import { expect, openApp, runTask, test } from './support.ts';

test('the page policy blocks outbound calls without help from the script guard', async ({
  page,
}) => {
  // A real listener on another port, so that a blocked call can't be mistaken for a dead host.
  let connections = 0;
  const server = createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const target = `127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    await openApp(page);
    const result = await page.evaluate(async (host) => {
      // A new frame has untouched browser APIs, but inherits the page's policy.
      const frame = document.body.appendChild(document.createElement('iframe'));
      const clean = frame.contentWindow as unknown as typeof globalThis;
      const violations: string[] = [];
      for (const source of [document, frame.contentDocument]) {
        source?.addEventListener('securitypolicyviolation', (event) => {
          violations.push(event.effectiveDirective);
        });
      }
      const outcome = (action: Promise<unknown>) =>
        action.then(
          () => 'allowed',
          () => 'blocked',
        );
      const loaded = (target: EventTarget, success: string) =>
        new Promise((resolve, reject) => {
          target.addEventListener(success, resolve);
          target.addEventListener('error', () => reject(new Error('refused')));
        });

      const image = new Image();
      const imageLoaded = loaded(image, 'load');
      image.src = `http://${host}/pixel.png`;
      const script = document.createElement('script');
      script.textContent = 'globalThis.inlineScriptRan = true';
      document.head.append(script);

      return {
        usesCleanFetch: clean.fetch !== globalThis.fetch,
        fetch: await outcome(clean.fetch(`http://${host}/v1`)),
        socket: await outcome(loaded(new clean.WebSocket(`ws://${host}/v1`), 'open')),
        image: await outcome(imageLoaded),
        inlineScriptRan: 'inlineScriptRan' in globalThis,
        violations: violations.sort(),
      };
    }, target);
    expect(result).toMatchObject({
      usesCleanFetch: true,
      fetch: 'blocked',
      socket: 'blocked',
      image: 'blocked',
      inlineScriptRan: false,
    });
    expect(result.violations).toEqual(['connect-src', 'connect-src', 'img-src', 'script-src-elem']);
    expect(connections).toBe(0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('shows markup in a prompt as plain text, also after a reload', async ({ page }) => {
  const prompt = '<img src=x onerror="document.title=1"><b>Halo</b> {credits} 你好';
  await openApp(page);
  await runTask(page, prompt);
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    const message = page.locator('.message-user .message-text');
    await expect(message).toHaveText(prompt);
    await expect(message.locator('img, b')).toHaveCount(0);
    await expect(page).toHaveTitle('AI Hub · Demo simulasi');
  }
});

test('the outbound guard of these tests refuses and records requests and sockets', async ({
  page,
  outbound,
}) => {
  // A blank page has neither the app's policy nor its script guard.
  await page.goto('about:blank');
  const results = await page.evaluate(async () => {
    const request = await fetch('https://provider.invalid/v1', { mode: 'no-cors' }).then(
      () => 'allowed',
      () => 'refused',
    );
    const socket = await new Promise((resolve) => {
      const connection = new WebSocket('wss://socket.invalid/v1');
      connection.addEventListener('message', () => resolve('allowed'));
      connection.addEventListener('close', () => resolve('refused'));
    });
    return { request, socket };
  });
  expect(results).toEqual({ request: 'refused', socket: 'refused' });
  // Emptied here, because anything left would rightly fail this test too.
  expect(outbound.splice(0)).toEqual(['provider.invalid', 'socket.invalid']);
});
