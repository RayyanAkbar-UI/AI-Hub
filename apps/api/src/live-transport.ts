import type { LiveResponse, LiveTransport } from '@ai-hub/providers/live';
import { Agent, request as createRequest } from 'node:https';
import type { IncomingMessage } from 'node:http';

/*
 * The only code of AI Hub that can send something to a provider (ADR-027). It logs nothing, and what
 * it throws says nothing about the request.
 */

/** Fixed here. No setting, request or answer can change it. */
const ADDRESSES = {
  openai: { host: 'api.openai.com', path: '/v1/responses' },
} as const;
export type SendingProvider = keyof typeof ADDRESSES;

/**
 * Only for tests: a pretended provider on this computer. It has to prove that it is the real address,
 * with a certificate of its own issuer. No setting leads here.
 */
export interface PretendedProvider {
  readonly host: '127.0.0.1';
  readonly port: number;
  readonly ca: string;
}

export interface LiveTransportOptions {
  readonly provider: SendingProvider;
  /** Asked for each call. Throws if there is no usable key. */
  readonly readKey: () => string;
  readonly pretended?: PretendedProvider | undefined;
  /** Told the number of the answer. Its words and headers stay here. */
  readonly onStatus?: ((status: number) => void) | undefined;
}

class TransportFailure extends Error {
  override readonly name = 'TransportFailure';
  constructor() {
    super('The connection to the provider failed');
  }
}

async function* piecesOf(response: IncomingMessage): AsyncGenerator<Uint8Array> {
  try {
    for await (const piece of response) yield piece as Uint8Array;
  } catch {
    throw new TransportFailure();
  }
}

/**
 * Sends each request once. Node repeats nothing by itself, follows no redirect and keeps no cookie.
 * An own agent for each call uses no earlier connection and none of the proxies of the environment.
 */
export const createLiveTransport = ({
  provider,
  readKey,
  pretended,
  onStatus,
}: LiveTransportOptions): LiveTransport => {
  const { host, path } = ADDRESSES[provider];
  return (request, signal) =>
    // Everything here happens at once, so nothing can come between the last check and the request.
    new Promise<LiveResponse>((resolve, reject) => {
      if (signal.aborted || request.path !== path) throw new TransportFailure();
      const body = Buffer.from(JSON.stringify(request.body));
      const outgoing = createRequest({
        host: pretended?.host ?? host,
        port: pretended?.port ?? 443,
        ...(pretended && { ca: pretended.ca }),
        servername: host,
        rejectUnauthorized: true,
        agent: new Agent({ keepAlive: false }),
        method: 'POST',
        path,
        headers: {
          ...request.headers,
          host,
          accept: 'text/event-stream',
          'accept-encoding': 'identity',
          'content-length': body.length,
          authorization: `Bearer ${readKey()}`,
        },
      });
      const stop = () => outgoing.destroy();
      signal.addEventListener('abort', stop, { once: true });
      const fail = () => reject(new TransportFailure());
      outgoing.on('error', fail);
      outgoing.once('close', () => {
        signal.removeEventListener('abort', stop);
        fail();
      });
      outgoing.once('response', (response) => {
        // Without a listener, a broken connection could end the program before somebody reads.
        response.on('error', () => undefined);
        const status = response.statusCode ?? 0;
        try {
          onStatus?.(status);
        } catch {
          // Whoever wants to know the number must not change what becomes of the call.
        }
        resolve({ status, body: piecesOf(response) });
      });
      outgoing.end(body);
    });
};
