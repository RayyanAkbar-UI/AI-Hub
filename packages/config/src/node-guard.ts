import dgram from 'node:dgram';
import net from 'node:net';
import { isLoopbackHost, NetworkBlockedError } from './network-policy.ts';

interface ConnectTarget {
  readonly host?: unknown;
  readonly path?: unknown;
}

const targetOf = (args: readonly unknown[]): ConnectTarget => {
  // net.connect() passes its already normalized arguments as one nested array.
  const first: unknown = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first !== null && typeof first === 'object') return first;
  if (typeof first === 'string' && !/^\d+$/.test(first)) return { path: first };
  return { host: typeof args[1] === 'string' ? args[1] : undefined };
};

/**
 * Rejects every non-loopback TCP connection in this process. fetch, http, https, tls
 * and database drivers all open net.Socket connections, so guarding connect covers
 * them, and it runs before any DNS lookup. UDP is blocked too. Child processes and
 * native modules are not covered.
 */
export const installNodeNetworkGuard = (): (() => void) => {
  const socket = net.Socket.prototype;
  const originalConnect = Reflect.get(socket, 'connect') as (...args: unknown[]) => net.Socket;
  Reflect.set(socket, 'connect', function (this: net.Socket, ...args: unknown[]) {
    const { host, path } = targetOf(args);
    // Without a host, Node connects to localhost. A path is a local socket or pipe.
    const isLocal = typeof path === 'string' || host === undefined || host === null;
    if (!isLocal && !(typeof host === 'string' && isLoopbackHost(host))) {
      throw new NetworkBlockedError(typeof host === 'string' ? host : 'an invalid host');
    }
    return originalConnect.apply(this, args);
  });

  const udp = dgram.Socket.prototype;
  const originalSend = Reflect.get(udp, 'send') as unknown;
  Reflect.set(udp, 'send', () => {
    throw new NetworkBlockedError('a UDP destination');
  });

  return () => {
    Reflect.set(socket, 'connect', originalConnect);
    Reflect.set(udp, 'send', originalSend);
  };
};
