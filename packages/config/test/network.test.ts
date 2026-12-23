import dgram from 'node:dgram';
import http from 'node:http';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import tls from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertBrowserUrlAllowed, isLoopbackHost, NetworkBlockedError } from '../src/index.ts';

/** The guard is installed for every test file by vitest.config.ts. */
const PROVIDER_HOSTS = [
  'api.openai.com',
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
  'openrouter.ai',
];

describe('outbound network guard', () => {
  it.each(PROVIDER_HOSTS)('rejects fetch to %s', async (host) => {
    const failure: unknown = await fetch(`https://${host}/v1/models`).catch(
      (error: unknown) => error,
    );
    expect((failure as Error).cause).toBeInstanceOf(NetworkBlockedError);
  });

  it('rejects http, https, tls and plain sockets before a DNS lookup', () => {
    const lookup = () => {
      throw new Error('A DNS lookup was attempted');
    };
    expect(() => http.get({ host: 'api.openai.com', lookup })).toThrow(NetworkBlockedError);
    expect(() => https.get({ host: 'api.openai.com', lookup })).toThrow(NetworkBlockedError);
    expect(() => tls.connect({ host: 'api.openai.com', port: 443, lookup })).toThrow(
      NetworkBlockedError,
    );
    expect(() => net.connect({ host: 'api.openai.com', port: 443, lookup })).toThrow(
      NetworkBlockedError,
    );
    expect(() => net.connect(443, '203.0.113.7')).toThrow(NetworkBlockedError);
  });

  it('rejects UDP', () => {
    const socket = dgram.createSocket('udp4');
    expect(() => socket.send('x', 53, '203.0.113.7')).toThrow(NetworkBlockedError);
    socket.close();
  });

  describe('with a loopback server', () => {
    const server = http.createServer((_request, response) => response.end('ok'));
    beforeAll(() => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)));
    afterAll(() => new Promise((resolve) => server.close(resolve)));

    it('still allows loopback', async () => {
      const { port } = server.address() as AddressInfo;
      expect(await (await fetch(`http://127.0.0.1:${port}`)).text()).toBe('ok');
    });
  });
});

describe('address rules', () => {
  it('recognizes loopback only', () => {
    for (const host of ['localhost', '127.0.0.1', '127.1.2.3', '::1', '[::1]']) {
      expect(isLoopbackHost(host)).toBe(true);
    }
    for (const host of [
      '0.0.0.0',
      '10.0.0.1',
      '169.254.169.254',
      '127.0.0.1.example.com',
      'localhost.example.com',
      '1270.0.0.1',
    ]) {
      expect(isLoopbackHost(host)).toBe(false);
    }
  });

  it('allows a page to reach its own origin and memory URLs only', () => {
    const base = 'https://demo.example/app/';
    for (const url of ['./sw.js', '/x', 'blob:https://demo.example/1', 'data:text/plain,x']) {
      expect(() => assertBrowserUrlAllowed(url, base)).not.toThrow();
    }
    for (const url of ['https://api.openai.com/v1', 'wss://api.openai.com', '//evil.example/x']) {
      expect(() => assertBrowserUrlAllowed(url, base)).toThrow(NetworkBlockedError);
    }
  });

  it('names only the host in the error, never the path or query', () => {
    expect(() =>
      assertBrowserUrlAllowed('https://api.openai.com/v1?key=hidden', 'http://localhost/'),
    ).toThrow(/api\.openai\.com\. Mock mode/);
  });
});
