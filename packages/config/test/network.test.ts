import { spawnSync } from 'node:child_process';
import dgram from 'node:dgram';
import dns, { lookup as namedLookup } from 'node:dns';
import { resolve4 as namedResolve4 } from 'node:dns/promises';
import http from 'node:http';
import https, { Agent as NamedAgent } from 'node:https';
import net, { type AddressInfo } from 'node:net';
import tls from 'node:tls';
import { Worker } from 'node:worker_threads';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertBrowserUrlAllowed, isLoopbackHost, NetworkBlockedError } from '../src/index.ts';
import { installNodeNetworkGuard } from '../src/node-guard.ts';

/** The guard is installed for every test file by vitest.config.ts. */
const PROVIDER_HOSTS = [
  'api.openai.com',
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
  'openrouter.ai',
];

/** Calls the method with arguments that its types do not allow. */
const connectSocket = (...args: unknown[]): unknown => {
  const socket = new net.Socket();
  return (Reflect.get(socket, 'connect') as (...args: unknown[]) => unknown).apply(socket, args);
};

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
    expect(() => socket.connect(53, 'api.openai.com')).toThrow(NetworkBlockedError);
    socket.close();
  });

  it('rejects a host next to an empty path, which Node ignores', () => {
    expect(() => net.connect({ host: '203.0.113.7', port: 443, path: '' })).toThrow(
      NetworkBlockedError,
    );
  });

  it.each(['\\\\server\\pipe\\name', '//server/pipe/name'])(
    'rejects the pipe %s on another computer',
    (path) => {
      expect(() => net.connect(path)).toThrow(NetworkBlockedError);
      expect(() => net.connect({ path })).toThrow(NetworkBlockedError);
    },
  );

  it.each(['\\\\.\\pipe\\ai-hub-none', '\\\\?\\pipe\\ai-hub-none', '/tmp/ai-hub-none.sock'])(
    'lets the local pipe or socket %s pass',
    async (path) => {
      const failure = await new Promise((resolve) => net.connect(path).on('error', resolve));
      expect(failure).not.toBeInstanceOf(NetworkBlockedError);
    },
  );

  it.each([
    '\\\\?\\UNC\\server\\pipe\\name',
    '\\\\.\\UNC\\server\\pipe\\name',
    '//?/UNC/server/pipe/name',
    '\\\\.\\GLOBALROOT\\Device\\Mup\\server\\pipe\\name',
    '\\??\\UNC\\server\\pipe\\name',
    '\\\\.\\pipe\\..\\UNC\\server\\pipe\\name',
  ])('rejects %s, which could lead to another computer', (path) => {
    expect(() => net.connect(path)).toThrow(NetworkBlockedError);
  });

  it.each(['0x1bb', ' 443', '443.0', '4.43e2', '+443', '0b110111011', 443])(
    'rejects an address behind the port %j',
    (port) => {
      expect(() => connectSocket(port, '203.0.113.7')).toThrow(NetworkBlockedError);
      expect(() => connectSocket({ port, host: '203.0.113.7' })).toThrow(NetworkBlockedError);
    },
  );

  it('rejects an array that carries a host', () => {
    const forged = Object.assign([{ port: 1 }, null], { host: '203.0.113.7', port: 443 });
    expect(() => connectSocket(forged)).toThrow(NetworkBlockedError);
  });

  it('reads a host only once', async () => {
    let reads = 0;
    const options = {
      port: 1,
      get host() {
        reads += 1;
        return reads === 1 ? '127.0.0.1' : '203.0.113.7';
      },
    };
    const failure = await new Promise((resolve) =>
      new net.Socket().connect(options).on('error', resolve),
    );
    expect(failure).toMatchObject({ code: 'ECONNREFUSED', address: '127.0.0.1' });
    expect(reads).toBe(1);
  });

  it('copies a key named __proto__ like any other', async () => {
    const options = JSON.parse('{"port":1,"__proto__":{"host":"203.0.113.7"}}') as object;
    const failure = await new Promise((resolve) => {
      const socket = connectSocket(options);
      if (socket instanceof net.Socket) socket.on('error', resolve);
    });
    expect(failure).toMatchObject({ code: 'ECONNREFUSED' });
    expect(failure).not.toMatchObject({ address: '203.0.113.7' });
  });

  describe("with Node's own proxy support", () => {
    const proxyEnv = { HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9' };
    const make = (type: unknown, options: object): unknown =>
      (type as (options: object) => unknown)(options);
    class OwnAgent extends https.Agent {}

    it.each<[string, () => unknown]>([
      ['a new agent', () => new https.Agent({ proxyEnv })],
      ['an agent from a named import', () => new NamedAgent({ proxyEnv })],
      ['an agent made without new', () => make(https.Agent, { proxyEnv })],
      ['an agent of an own class', () => new OwnAgent({ proxyEnv })],
      [
        'an agent from the constructor of another one',
        () => Reflect.construct(https.globalAgent.constructor, [{ proxyEnv }]) as unknown,
      ],
      [
        'an agent whose options have changed',
        () => {
          const agent = new https.Agent({ proxyEnv });
          Reflect.deleteProperty(Reflect.get(agent, 'options'), 'proxyEnv');
          return agent;
        },
      ],
    ])('rejects %s', (_name, agent) => {
      expect(() => https.get({ host: 'localhost', agent: agent() as https.Agent })).toThrow(
        NetworkBlockedError,
      );
    });

    it('rejects an http agent and a proxy for the whole process', () => {
      expect(() => http.get({ host: 'localhost', agent: new http.Agent({ proxyEnv }) })).toThrow(
        NetworkBlockedError,
      );
      expect(() => http.setGlobalProxyFromEnv(proxyEnv)).toThrow(NetworkBlockedError);
    });
  });

  it.each([{ NODE_USE_ENV_PROXY: '1' }, { NODE_OPTIONS: '--use-env-proxy' }])(
    'refuses to start with %j',
    (setting) => {
      const guard = new URL('../src/node-guard.ts', import.meta.url).href;
      const script = `import(${JSON.stringify(guard)}).then((g) => g.installNodeNetworkGuard())`;
      const run = (extra: Record<string, string>) =>
        spawnSync(process.execPath, ['-e', script], {
          env: { PATH: process.env['PATH'], HTTPS_PROXY: 'http://127.0.0.1:9', ...extra },
          encoding: 'utf8',
        });
      expect(run({})).toMatchObject({ status: 0 });
      const { status, stderr } = run(setting);
      expect(status).toBe(1);
      expect(stderr).toContain('Unset NODE_USE_ENV_PROXY');
    },
  );

  it('rejects localhost with a lookup of its own', () => {
    const lookup = () => {
      throw new Error('The lookup was used');
    };
    expect(() => net.connect({ host: 'localhost', port: 443, lookup })).toThrow(
      NetworkBlockedError,
    );
  });

  it('rejects DNS queries of every kind', async () => {
    const ignore = () => undefined;
    const host = 'api.openai.com';
    expect(() => dns.lookup(host, ignore)).toThrow(NetworkBlockedError);
    expect(() => namedLookup(host, ignore)).toThrow(NetworkBlockedError);
    expect(() => dns.lookupService('203.0.113.7', 443, ignore)).toThrow(NetworkBlockedError);
    expect(() => dns.reverse('203.0.113.7', ignore)).toThrow(NetworkBlockedError);
    await expect(dns.promises.lookup(host)).rejects.toThrow(NetworkBlockedError);
    await expect(namedResolve4(host)).rejects.toThrow(NetworkBlockedError);

    const queries = Object.keys(dns).filter((name) => name.startsWith('resolve'));
    expect(queries.length).toBeGreaterThan(10);
    const call = (target: object, name: string, ...args: unknown[]): unknown =>
      (Reflect.get(target, name) as (...args: unknown[]) => unknown).apply(target, args);
    for (const name of queries) {
      for (const target of [dns, new dns.Resolver()]) {
        expect(() => call(target, name, host, ignore)).toThrow(NetworkBlockedError);
      }
      for (const target of [dns.promises, new dns.promises.Resolver()]) {
        await expect(call(target, name, host)).rejects.toThrow(NetworkBlockedError);
      }
    }
  });

  it('still finds localhost', async () => {
    expect(isLoopbackHost((await dns.promises.lookup('localhost')).address)).toBe(true);
  });

  it('rejects a worker thread, which would start without the guard', () => {
    expect(() => new Worker('process.exit()', { eval: true })).toThrow(NetworkBlockedError);
  });

  it('gives everything back when it is removed', () => {
    const parts = (): unknown[] => [
      Reflect.get(net.Socket.prototype, 'connect'),
      Reflect.get(dgram.Socket.prototype, 'send'),
      Reflect.get(http.Agent.prototype, 'addRequest'),
      Reflect.get(https.Agent.prototype, 'addRequest'),
      dns.lookup,
      namedLookup,
      dns.resolve4,
      dns.promises.resolve4,
      Worker,
    ];
    const before = parts();
    const remove = installNodeNetworkGuard();
    parts().forEach((part, index) => expect(part).not.toBe(before[index]));
    remove();
    parts().forEach((part, index) => expect(part).toBe(before[index]));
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
