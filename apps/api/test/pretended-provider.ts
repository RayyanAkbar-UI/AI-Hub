import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PretendedProvider } from '../src/live-transport.ts';

/*
 * A pretended provider on this computer, with a certificate of an issuer that exists only during the
 * test. Every key is invented when the test runs. Nothing here has ever talked to a real provider.
 */

export const inventKey = (): string => `invented-${randomBytes(24).toString('hex')}`;

export interface Arrived {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

interface Issued {
  readonly key: string;
  readonly cert: string;
  readonly ca: string;
}

/** A certificate for these names, from an issuer of its own. */
export const issueCertificate = (name = 'api.openai.com', days = 2): Issued => {
  const folder = mkdtempSync(join(tmpdir(), 'ai-hub-certificate-'));
  const openssl = (...args: readonly string[]) =>
    execFileSync('openssl', args, { cwd: folder, stdio: ['ignore', 'ignore', 'pipe'] });
  const newKey = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'];
  try {
    openssl(
      ...['req', '-x509', ...newKey, '-keyout', 'ca.key', '-out', 'ca.crt', '-days', '2'],
      ...['-subj', '/CN=Invented issuer', '-addext', 'keyUsage=critical,keyCertSign'],
    );
    openssl('req', ...newKey, '-keyout', 'own.key', '-out', 'own.csr', '-subj', '/CN=Invented');
    writeFileSync(join(folder, 'names'), `subjectAltName=DNS:${name}`);
    openssl(
      ...['x509', '-req', '-in', 'own.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key'],
      ...['-CAcreateserial', '-out', 'own.crt', '-days', String(days), '-extfile', 'names'],
    );
    const read = (file: string) => readFileSync(join(folder, file), 'utf8');
    return { key: read('own.key'), cert: read('own.crt'), ca: read('ca.crt') };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

export type Answering = (response: ServerResponse, request: IncomingMessage) => void;

export interface RunningProvider {
  readonly target: PretendedProvider;
  /** Every request that arrived as a whole. */
  readonly arrived: readonly Arrived[];
  /** Connections, also those that never became a request. */
  readonly connections: () => number;
  answering: Answering;
  /** Breaks every open connection with a reset, as a network does. */
  readonly reset: () => void;
  readonly stop: () => Promise<void>;
}

export const startPretendedProvider = async (
  answering: Answering,
  issued = issueCertificate(),
): Promise<RunningProvider> => {
  const arrived: Arrived[] = [];
  const sockets = new Set<Socket>();
  let connections = 0;
  const server = createServer({ key: issued.key, cert: issued.cert }, (request, response) => {
    const pieces: Buffer[] = [];
    request.on('data', (piece: Buffer) => pieces.push(piece));
    request.on('end', () => {
      const { method, url, headers } = request;
      arrived.push({ method, url, headers, body: Buffer.concat(pieces).toString('utf8') });
      running.answering(response, request);
    });
  });
  server.on('connection', (socket) => {
    connections += 1;
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('tlsClientError', () => undefined);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const running: RunningProvider = {
    target: { host: '127.0.0.1', port: (server.address() as AddressInfo).port, ca: issued.ca },
    arrived,
    connections: () => connections,
    answering,
    reset: () => {
      for (const socket of sockets) socket.resetAndDestroy();
    },
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
      }),
  };
  return running;
};
