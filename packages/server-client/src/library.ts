import type { Library, Uuid } from '@ai-hub/contracts';
import { delayBefore, isFault, type Wait } from './http.ts';

/** What the server keeps for the person, as this tab knows it (ADR-015). */
export interface LibraryService {
  /** Undefined until the server has answered for the first time. */
  readonly get: () => Library | undefined;
  /**
   * Notes, files and instructions that were deleted: a request that was sent after their first mention came back
   * without them. One that is only absent may be new, because another tab can mention it first.
   */
  readonly gone: () => ReadonlySet<Uuid>;
  /** Asks the server if something is mentioned that is neither in the library nor gone. */
  readonly confirm: () => void;
  /** Resolves with the first library, or once the tab gives up the account. */
  readonly ready: Promise<void>;
  /** One request. Everybody sees the answer before this resolves. */
  readonly read: () => Promise<Library>;
  /** Asks until the server answers. Never fails. */
  readonly refresh: () => Promise<void>;
  /**
   * `send` answers with the library after the change. After a failure, the screen gets the newest
   * library, because the person may have acted on an older one.
   */
  readonly change: (send: () => Promise<Library>) => Promise<Library>;
}

const idsIn = ({ notes, files, artifacts, instructions }: Library): Set<Uuid> =>
  new Set([...notes, ...files, ...artifacts, ...instructions].map(({ id }) => id));

/**
 * Requests for the library run one at a time. The library has no version number, so only this
 * order makes sure that a late answer never replaces a newer one.
 */
export const createLibrary = (options: {
  readonly fetch: () => Promise<Library>;
  /** Every note, file and instruction that this tab knows to have existed. */
  readonly mentioned: () => readonly Uuid[];
  /** Shows the newest library. Resolves once it is on the screen. */
  readonly publish: () => Promise<void>;
  /** The server answers, but not with a library. */
  readonly onError: (error: unknown) => void;
  readonly wait: Wait;
  readonly signal: AbortSignal;
}): LibraryService => {
  const { publish, wait, signal } = options;
  let current: Library | undefined;
  let gone: ReadonlySet<Uuid> = new Set();
  const first = Promise.withResolvers<undefined>();
  signal.addEventListener('abort', () => first.resolve(undefined), { once: true });

  let last: Promise<unknown> = Promise.resolve();
  const inTurn = async (request: () => Promise<Library>): Promise<Library> => {
    const answer = last.then(async () => {
      const mentioned = options.mentioned();
      current = await request();
      const present = idsIn(current);
      const missing = mentioned.filter((id) => !present.has(id) && !gone.has(id));
      if (missing.length > 0) gone = new Set([...gone, ...missing]);
      return current;
    });
    last = answer.catch(() => undefined);
    const library = await answer;
    first.resolve(undefined);
    await publish();
    return library;
  };

  const read = (): Promise<Library> => inTurn(options.fetch);

  /** True if something may have changed after the last request was sent. */
  let isStale = false;
  let refreshing: Promise<void> | undefined;
  const work = async (): Promise<void> => {
    for (let attempt = 1; isStale && !signal.aborted; attempt += 1) {
      try {
        await inTurn(() => {
          isStale = false;
          return options.fetch();
        });
        attempt = 0;
      } catch (error) {
        // Somebody else is signed in, or nobody. This tab is about to notice it.
        if (!isFault(error)) break;
        isStale = true;
        options.onError(error);
        await wait(delayBefore(attempt), signal);
      }
    }
    refreshing = undefined;
  };
  const refresh = (): Promise<void> => {
    isStale = true;
    refreshing ??= work();
    return refreshing;
  };

  return {
    get: () => current,
    gone: () => gone,
    confirm: () => {
      // The first library is on its way.
      if (!current) return;
      const present = idsIn(current);
      if (options.mentioned().some((id) => !present.has(id) && !gone.has(id))) void refresh();
    },
    ready: first.promise,
    read,
    refresh,
    change: async (send) => {
      try {
        return await inTurn(send);
      } catch (error) {
        if (isFault(error)) void refresh();
        else await read().catch(() => void refresh());
        throw error;
      }
    },
  };
};
