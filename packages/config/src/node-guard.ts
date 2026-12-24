import dgram from 'node:dgram';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import workerThreads from 'node:worker_threads';
import { isLoopbackHost, NetworkBlockedError } from './network-policy.ts';

type ConnectOptions = Record<string, unknown>;

const isObject = (value: unknown): value is object => value !== null && typeof value === 'object';

/** Reads every value once, so that Node connects to exactly what was checked. */
const copyOptions = (options: object): ConnectOptions => {
  // Without a prototype, a key named __proto__ is copied like any other.
  const copy = Object.create(null) as ConnectOptions;
  for (const name in options) copy[name] = Reflect.get(options, name);
  return copy;
};

/** The arguments of a connect call in the way Node understands them. */
const readArguments = (args: readonly unknown[]): [options: ConnectOptions, done: unknown] => {
  const [first, second] = args;
  const done = args.findLast((arg) => typeof arg === 'function');
  if (Array.isArray(first)) {
    // net.connect() passes the arguments it has already read as one marked array.
    const [options, callback] = first as unknown[];
    const isMarked = Object.getOwnPropertySymbols(first).some(
      ({ description }) => description === 'normalizedArgs',
    );
    if (!isMarked || !isObject(options)) throw new NetworkBlockedError('an invalid host');
    return [copyOptions(options), callback ?? undefined];
  }
  if (isObject(first)) return [copyOptions(first), done];
  // Node takes text such as '0x1bb' as a port, and any other text as a path.
  if (typeof first === 'string' && !(Number(first) >= 0)) return [{ path: first }, done];
  return [{ port: first, ...(typeof second === 'string' && { host: second }) }, done];
};

/**
 * Two slashes can lead to another computer, also behind a prefix as in `\\\\?\\UNC\\server`.
 * Only the pipes of this computer are let through.
 */
const isRemotePath = (path: string): boolean => {
  const name = path.replaceAll('/', '\\');
  if (name.startsWith('\\??\\')) return true;
  return name.startsWith('\\\\') && !/^\\\\[.?]\\pipe\\(?!.*\.\.)/i.test(name);
};

/** Throws unless the connection stays on this computer. */
const assertLocalTarget = ({ host, path, lookup }: ConnectOptions): void => {
  // Node ignores an empty path and connects to the host instead.
  if (path) {
    if (typeof path !== 'string' || isRemotePath(path)) {
      throw new NetworkBlockedError('a pipe on another computer');
    }
    return;
  }
  // Without a host, Node connects to localhost.
  if (host !== undefined && host !== null && !(typeof host === 'string' && isLoopbackHost(host))) {
    throw new NetworkBlockedError(typeof host === 'string' ? host : 'an invalid host');
  }
  // Its own lookup could give localhost any address.
  if (typeof lookup === 'function') throw new NetworkBlockedError('a host with its own lookup');
};

/** Node keeps the proxy of an agent under a symbol, also after its options have changed. */
const usesProxy = (agent: http.Agent): boolean => {
  const options: unknown = Reflect.get(agent, 'options');
  return (
    (isObject(options) && Boolean(Reflect.get(options, 'proxyEnv'))) ||
    Object.getOwnPropertySymbols(agent).some(
      (symbol) => symbol.description === 'kProxyConfig' && Boolean(Reflect.get(agent, symbol)),
    )
  );
};

type AnyFunction = (...args: unknown[]) => unknown;

/**
 * Rejects every non-loopback TCP connection in this process. fetch, http, https, tls
 * and database drivers all open net.Socket connections, so guarding connect covers
 * them, and it runs before any DNS lookup. UDP and DNS queries are blocked too, and so
 * are worker threads, because each would start with its own unguarded modules. Child
 * processes and native modules are not covered, and neither is code that itself speaks to a
 * proxy on this computer. Proxies that Node uses on its own are refused.
 */
export const installNodeNetworkGuard = (): (() => void) => {
  // Node reads this setting when it starts, so it is too late to switch it off here.
  if (usesProxy(http.globalAgent)) {
    throw new NetworkBlockedError(
      'a proxy. Unset NODE_USE_ENV_PROXY and --use-env-proxy, then start again',
    );
  }
  const undo: (() => void)[] = [];
  const replace = (
    target: object,
    name: string,
    change: (original: AnyFunction) => unknown,
  ): void => {
    const original = Reflect.get(target, name) as unknown;
    if (typeof original !== 'function') return;
    Reflect.set(target, name, change(original as AnyFunction));
    undo.push(() => Reflect.set(target, name, original));
  };

  replace(
    net.Socket.prototype,
    'connect',
    (original) =>
      function (this: net.Socket, ...args: unknown[]) {
        const [options, done] = readArguments(args);
        assertLocalTarget(options);
        return original.call(this, options, done);
      },
  );
  for (const name of ['send', 'connect']) {
    replace(dgram.Socket.prototype, name, () => () => {
      throw new NetworkBlockedError('a UDP destination');
    });
  }

  // A proxy on this computer would look like a local connection and carry requests outside.
  // Every request passes here, however its agent was made.
  for (const { prototype } of [http.Agent, https.Agent]) {
    replace(
      prototype,
      'addRequest',
      (original) =>
        function (this: http.Agent, ...args: unknown[]) {
          if (usesProxy(this)) throw new NetworkBlockedError('a proxy');
          return original.apply(this, args);
        },
    );
  }
  replace(http, 'setGlobalProxyFromEnv', () => () => {
    throw new NetworkBlockedError('a proxy');
  });

  // Connecting to localhost needs lookup, which reads it from this computer.
  const assertLocalName = (name: unknown): void => {
    if (typeof name !== 'string' || !(net.isIP(name) || isLoopbackHost(name))) {
      throw new NetworkBlockedError(typeof name === 'string' ? name : 'an invalid host');
    }
  };
  replace(dns, 'lookup', (original) => (...args: unknown[]) => {
    assertLocalName(args[0]);
    return original(...args);
  });
  replace(dns.promises, 'lookup', (original) => async (...args: unknown[]) => {
    assertLocalName(args[0]);
    return original(...args);
  });
  const blockQueries = (target: object, block: () => unknown): void => {
    for (const name of Object.getOwnPropertyNames(target)) {
      if (/^(?:resolve|reverse|lookupService)/.test(name)) replace(target, name, () => block);
    }
  };
  const blockQuery = (): never => {
    throw new NetworkBlockedError('a DNS server');
  };
  const rejectQuery = async (): Promise<never> => blockQuery();
  blockQueries(dns, blockQuery);
  blockQueries(dns.Resolver.prototype, blockQuery);
  blockQueries(dns.promises, rejectQuery);
  blockQueries(dns.promises.Resolver.prototype, rejectQuery);

  replace(
    workerThreads,
    'Worker',
    () =>
      function () {
        throw new NetworkBlockedError('a worker thread, which would start unguarded');
      },
  );
  // Without this, `import { lookup } from 'node:dns'` would still give the original.
  syncBuiltinESMExports();

  return () => {
    for (const restore of undo.reverse()) restore();
    syncBuiltinESMExports();
  };
};
