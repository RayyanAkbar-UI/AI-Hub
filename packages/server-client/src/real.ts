import {
  AiHubError,
  EstimateSchema,
  LIVE_REFUSAL_CODES,
  LiveHeldListSchema,
  LiveStatusSchema,
  type Account,
  type Estimate,
  type EstimateInput,
  type Job,
  type LiveHeldList,
  type LiveStatus,
  type MicroIdr,
  type StartRunInput,
  type Uuid,
} from '@ai-hub/contracts';
import type { Http } from './http.ts';
import { createObservable, type Observable } from './observable.ts';

/** Only for an administrator. Nothing here starts, raises or prolongs an approval. */
export interface RealAdministration {
  /** Ends the approval for good. Has the same effect however often it is repeated. */
  readonly end: () => Promise<LiveStatus>;
  readonly readHeld: () => Promise<LiveHeldList['reservations']>;
  /** Books what the provider really billed. Returns what is still held. */
  readonly settle: (id: Uuid, billed: MicroIdr) => Promise<LiveHeldList['reservations']>;
}

/** Answers of a real provider, paid with real money (ADR-027). The server decides everything. */
export interface RealAnswers {
  /**
   * Null if the server has no real calls, or none for this account. Then nothing on the page may
   * speak of them.
   */
  readonly status: Observable<LiveStatus | null>;
  /** Asks the server, unless it has said before that there is nothing for this account. */
  readonly refresh: () => Promise<void>;
  /** The same, and fails if there is no answer. */
  readonly read: () => Promise<LiveStatus>;
  readonly estimate: (input: EstimateInput) => Promise<Estimate>;
  /** Everything after the start is the same as for a simulated task. */
  readonly start: (input: StartRunInput) => Promise<Job>;
  readonly administration: RealAdministration | undefined;
}

/** The server answers a lost start with one of these only if it does not have the run. */
export const isRealRefusal = (error: unknown): boolean =>
  error instanceof AiHubError &&
  typeof error.data.details.reason === 'string' &&
  Object.hasOwn(LIVE_REFUSAL_CODES, error.data.details.reason);

export const createRealAnswers = ({
  http,
  account,
  once,
  repeat,
  prepare,
  start,
}: {
  readonly http: Pick<Http, 'send'>;
  readonly account: Account;
  /** Runs a request as the person on the screen, and as nobody else. */
  readonly once: <T>(work: () => Promise<T>) => Promise<T>;
  /** The same, and again after a fault. */
  readonly repeat: <T>(work: () => Promise<T>) => Promise<T>;
  /** Checks the request as before every other task. Returns what may be sent. */
  readonly prepare: (input: EstimateInput) => Promise<EstimateInput['request']>;
  readonly start: (input: StartRunInput) => Promise<Job>;
}): RealAnswers => {
  const status = createObservable<LiveStatus | null>(null);
  let isRefused = false;
  /** Only the newest answer counts, whichever question it belongs to. */
  let turn = 0;
  const isAdmin = account.role === 'admin';

  const ask = async (work: () => Promise<LiveStatus>): Promise<LiveStatus> => {
    turn += 1;
    const own = turn;
    const next = await work();
    // Without an approval, the server answers everybody. Nobody but an administrator needs that.
    if (turn === own) status.set(next.approval || isAdmin ? next : null);
    return next;
  };
  const fetchStatus = (): Promise<LiveStatus> =>
    http.send('GET', '/real', { schema: LiveStatusSchema });
  const read = (): Promise<LiveStatus> => ask(() => repeat(fetchStatus));
  const refresh = async (): Promise<void> => {
    if (isRefused) return;
    try {
      await ask(() => once(fetchStatus));
    } catch (error) {
      // The server was started without real calls, or the approval names somebody else.
      if (
        error instanceof AiHubError &&
        (error.data.code === 'INVALID_INPUT' || error.data.code === 'FORBIDDEN')
      ) {
        isRefused = true;
        status.set(null);
      }
      // Without an answer, the last one stays. The page shows a lost connection.
    }
  };

  const readList = ({ reservations }: LiveHeldList): LiveHeldList['reservations'] => reservations;
  return {
    status,
    refresh,
    read,
    estimate: async (input) => {
      const request = await prepare(input);
      const body = { request, epoch: account.epoch };
      const estimate = await repeat(() =>
        http.send('POST', '/real/estimates', { body, schema: EstimateSchema }),
      );
      return { ...estimate, epoch: input.epoch };
    },
    start,
    administration: isAdmin
      ? {
          end: () =>
            ask(() => repeat(() => http.send('POST', '/real/stop', { schema: LiveStatusSchema }))),
          readHeld: async () =>
            readList(
              await repeat(() => http.send('GET', '/real/held', { schema: LiveHeldListSchema })),
            ),
          settle: async (id, billedMicroIdr) =>
            readList(
              await repeat(() =>
                http.send('POST', `/real/held/${id}/settle`, {
                  body: { billedMicroIdr },
                  schema: LiveHeldListSchema,
                }),
              ).finally(() => void refresh()),
            ),
        }
      : undefined,
  };
};
