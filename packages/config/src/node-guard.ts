import dgram from 'node:dgram';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import workerThreads from 'node:worker_threads';
import { isLoopbackHost, NetworkBlockedError } from './network-policy.ts';

interface ConnectTarget {
  readonly host?: unknown;
  readonly path?: unknown;
  readonly lookup?: unknown;
}

const targetOf = (args: readonly unknown[]): ConnectTarget => {
  // net.connect() passes its already normalized arguments as one nested array.
  const first: unknown = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first !== null && typeof first === 'object') return first;
  if (typeof first === 'string' && !/^\d+$/.test(first)) return { path: first };
  return { host: typeof args[1] === 'string' ? args[1] : undefined };
};

/** Windows opens a path such as `\\server\pipe\name` on another computer. */
const isRemotePipe = (path: string): boolean => /^[\\/]{2}(?![.?][\\/])/.test(path);

/** Throws unless the connection stays on this computer. */
const assertLocalTarget = ({ host, path, lookup }: ConnectTarget): void => {
  // Node ignores an empty path and connects to the host instead.
  if (typeof path === 'string' && path !== '') {
    if (isRemotePipe(path)) throw new NetworkBlockedError('a pipe on another computer');
    return;
  }
  // Without a host, Node connects to localhost.
  if (host !== undefined && host !== null && !(typeof host === 'string' && isLoopbackHost(host))) {
    throw new NetworkBlockedError(typeof host === 'string' ? host : 'an invalid host');
  }
  // Its own lookup could give localhost any address.
  if (typeof lookup === 'function') throw new NetworkBlockedError('a host with its own lookup');
};

type AnyFunction = (...args: unknown[]) => unknown;

/**
 * Rejects every non-loopback TCP connection in this process. fetch, http, https, tls
 * and database drivers all open net.Socket connections, so guarding connect covers
 * them, and it runs before any DNS lookup. UDP and DNS queries are blocked too, and so
 * are worker threads, because each would start with its own unguarded modules. Child
 * processes and native modules are not covered.
 */
export const installNodeNetworkGuard = (): (() => void) => {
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
        assertLocalTarget(targetOf(args));
        return original.apply(this, args);
      },
  );
  replace(dgram.Socket.prototype, 'send', () => () => {
    throw new NetworkBlockedError('a UDP destination');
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
