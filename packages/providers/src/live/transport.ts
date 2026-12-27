/*
 * The only way out for an adapter, and this repository has none. Whoever creates an adapter has to
 * pass a transport. The address of the provider and the way to sign in belong to the transport, so an
 * adapter knows neither. See ADR-026.
 */

export interface LiveRequest {
  /** Fixed for each adapter. Nothing of a task ever becomes a part of it. */
  readonly path: '/v1/responses' | '/v1/messages';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Readonly<Record<string, unknown>>;
}

export interface LiveResponse {
  readonly status: number;
  /** The stream as it arrives, cut anywhere. */
  readonly body: AsyncIterable<Uint8Array>;
}

/** Sends a request once. It must not repeat it, follow a redirect or keep anything of it. */
export type LiveTransport = (request: LiveRequest, signal: AbortSignal) => Promise<LiveResponse>;
