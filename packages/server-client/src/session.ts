import {
  AccountExportSchema,
  AccountSchema,
  AiHubError,
  type Account,
  type AccountExport,
  type LocalState,
  type RedeemInviteRequest,
  type SignInRequest,
  type Uuid,
} from '@ai-hub/contracts';
import type { StateStore, TabSignal } from '@ai-hub/mock-client/local-state';
import { z } from 'zod';
import { createServerClient, type ConnectionState, type ServerClient } from './client.ts';
import {
  createHttp,
  defaultWait,
  delayBefore,
  hasCode,
  isFault,
  NoAnswerError,
  type Wait,
} from './http.ts';
import { createObservable, type Observable } from './observable.ts';

export type SignedOutReason =
  | 'signed_out'
  /** The session is over, or somebody else has signed out in another tab. */
  | 'ended'
  | 'deleted'
  /** The person asked for the deletion, but the server never confirmed it. */
  | 'deletion_unconfirmed';

export type SessionView =
  | { readonly status: 'loading' }
  /** Nobody knows yet whether somebody is signed in. */
  | { readonly status: 'unreachable' }
  | {
      readonly status: 'signed_out';
      readonly reason: SignedOutReason | null;
      /** The data in this browser could not be deleted. */
      readonly hasLeftovers: boolean;
    }
  | { readonly status: 'signed_in'; readonly account: Account; readonly client: ServerClient };

/** What `exportData` returns. The credits are only in the part of the server. */
export interface FullExport {
  readonly server: AccountExport;
  readonly browser: Omit<LocalState, 'simulatedCreditBalance'>;
}

export interface ServerSession {
  readonly view: Observable<SessionView>;
  readonly connection: Observable<ConnectionState>;
  /** Asks who is signed in. Call it once. */
  readonly start: () => void;
  readonly redeem: (input: RedeemInviteRequest) => Promise<void>;
  readonly signIn: (input: SignInRequest) => Promise<void>;
  readonly signOut: () => Promise<void>;
  readonly exportData: () => Promise<FullExport>;
  /** Deletes the account on the server, and then its data in this browser. */
  readonly deleteAccount: () => Promise<void>;
  /** Tries again to delete what `hasLeftovers` is about. */
  readonly deleteLeftovers: () => Promise<void>;
  readonly close: () => Promise<void>;
}

export interface SessionOptions {
  readonly fetch: typeof fetch;
  readonly base?: string;
  readonly locks: Pick<LockManager, 'request'>;
  /** Each account has data of its own in this browser, named after its epoch. */
  readonly openStore: (epoch: Uuid) => { readonly store: StateStore; readonly tabs?: TabSignal };
  /** Deletes all data of this account in the browser. */
  readonly deleteStore: (epoch: Uuid) => Promise<void>;
  /** Tells the other tabs that the session or the credits have changed. */
  readonly tabs?: TabSignal | undefined;
  /** For the note that a deletion has begun. Never for a password, an invite or a session. */
  readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  readonly wait?: Wait;
  readonly now?: () => Date;
  readonly newId?: () => Uuid;
}

const DELETION_KEY = 'ai-hub.server.deletion';
const DeletionSchema = z.strictObject({ epoch: z.uuid(), isConfirmed: z.boolean() });
type Deletion = z.infer<typeof DeletionSchema>;

const LOCK = 'ai-hub-server-session';
const ATTEMPTS = 3;

/**
 * Who is signed in, for every tab of this browser. The session itself is a cookie that no script
 * can read, so the server is always asked. A lock makes the tabs take turns: nobody signs in or
 * out between the question who is signed in and the use of its answer.
 */
export const createServerSession = (options: SessionOptions): ServerSession => {
  const { locks, storage, tabs } = options;
  const wait = options.wait ?? defaultWait;
  const view = createObservable<SessionView>({ status: 'loading' });
  const connection = createObservable<ConnectionState>('ok');
  const closing = new AbortController();
  const isClosed = (): boolean => closing.signal.aborted;

  let isProbing = false;
  /** Asks again until the server answers, so that the page recovers without a click. */
  const probe = async (): Promise<void> => {
    if (isProbing) return;
    isProbing = true;
    for (let attempt = 1; !isClosed(); attempt += 1) {
      await wait(delayBefore(attempt), closing.signal);
      if (isClosed() || (await check())) break;
    }
    isProbing = false;
  };

  const http = createHttp({
    fetch: options.fetch,
    ...(options.base !== undefined && { base: options.base }),
    wait,
    onReached: (isReached) => {
      connection.set(isReached ? 'ok' : 'lost');
      if (!isReached) void probe();
    },
  });

  const locked = <T>(mode: LockMode, work: () => Promise<T>): Promise<T> =>
    locks.request(LOCK, { mode }, work);

  const repeat = async <T>(work: (attempt: number) => Promise<T>): Promise<T> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await work(attempt);
      } catch (error) {
        if (!isFault(error) || attempt >= ATTEMPTS) throw told(error);
        await wait(delayBefore(attempt), closing.signal);
      }
    }
  };

  const refusal = (code: 'NOT_SIGNED_IN' | 'SERVER_FAILED', humanMessage: string): AiHubError =>
    new AiHubError({
      code,
      humanMessage,
      requestId: options.newId?.() ?? crypto.randomUUID(),
      retryable: code === 'SERVER_FAILED',
      details: {},
    });
  /** For the interface, which knows only the errors of the contract. */
  const told = (error: unknown): unknown =>
    error instanceof NoAnswerError ? refusal('SERVER_FAILED', error.message) : error;

  const readAccount = async (): Promise<Account | null> => {
    try {
      return await http.send('GET', '/me', { schema: AccountSchema });
    } catch (error) {
      if (hasCode(error, 'NOT_SIGNED_IN')) return null;
      throw error;
    }
  };

  /** Only for a browser that refuses to store the note. */
  let unstored: Deletion | null = null;
  const readDeletion = (): Deletion | null => {
    if (unstored) return unstored;
    try {
      const stored: unknown = JSON.parse(storage.getItem(DELETION_KEY) ?? 'null');
      return DeletionSchema.safeParse(stored).data ?? null;
    } catch {
      return null;
    }
  };
  const noteDeletion = (deletion: Deletion | null): void => {
    unstored = null;
    try {
      if (deletion) storage.setItem(DELETION_KEY, JSON.stringify(deletion));
      else storage.removeItem(DELETION_KEY);
    } catch {
      // Works until the page is closed.
      unstored = deletion;
    }
  };

  const deleteLocal = async ({ epoch }: Deletion): Promise<boolean> => {
    try {
      await options.deleteStore(epoch);
      noteDeletion(null);
      return true;
    } catch {
      return false;
    }
  };

  /**
   * Continues a deletion that a closed page or a lost connection interrupted. The account cannot
   * sign in after a deletion, so if it is signed in, nothing was deleted.
   */
  const continueDeletion = async (
    account: Account | null,
  ): Promise<{ reason: SignedOutReason; hasLeftovers: boolean } | undefined> => {
    const deletion = readDeletion();
    if (!deletion) return undefined;
    if (!deletion.isConfirmed && deletion.epoch === account?.epoch) {
      noteDeletion(null);
      return undefined;
    }
    return {
      reason: deletion.isConfirmed ? 'deleted' : 'deletion_unconfirmed',
      hasLeftovers: !(await deleteLocal(deletion)),
    };
  };

  const clientOf = (): ServerClient | undefined => {
    const current = view.get();
    return current.status === 'signed_in' ? current.client : undefined;
  };

  /** Only with the lock. Shows the workspace of this account, or the entrance. */
  const apply = async (account: Account | null, reason: SignedOutReason): Promise<void> => {
    if (isClosed()) return;
    const before = view.get();
    const client = clientOf();
    if (account && client?.account.epoch === account.epoch) {
      await continueDeletion(account);
      return;
    }
    // Off the screen first. Then nothing of the first person can be stored any more.
    if (client) view.set({ status: 'loading' });
    await client?.close();
    const deletion = await continueDeletion(account);
    if (account) {
      view.set({ status: 'signed_in', account, client: openClient(account) });
      return;
    }
    if (before.status === 'signed_out' && !deletion) return;
    view.set({
      status: 'signed_out',
      reason: deletion?.reason ?? (client ? reason : null),
      hasLeftovers: deletion?.hasLeftovers ?? false,
    });
  };

  let checking: Promise<boolean> | undefined;
  /** Compares this tab with the session of the browser. False if the server does not answer. */
  const check = (): Promise<boolean> => {
    const ask = async (): Promise<boolean> => {
      // A change after this point needs a check of its own.
      checking = undefined;
      try {
        await apply(await readAccount(), 'ended');
        return true;
      } catch {
        if (view.get().status === 'loading') view.set({ status: 'unreachable' });
        return false;
      }
    };
    // A free lock can call `ask` at once, so this waits until `checking` is set.
    checking ??= Promise.resolve().then(() => locked('shared', ask));
    return checking;
  };

  const openClient = (account: Account): ServerClient =>
    createServerClient({
      http,
      account,
      ...options.openStore(account.epoch),
      locks,
      withAccount: (work) => withAccount(account, 'shared', work),
      checkAccount: async () => {
        await check();
      },
      tellTabs: () => tabs?.post(),
      ...(options.now && { now: options.now }),
      ...(options.newId && { newId: options.newId }),
      wait,
    });

  /** Runs `work` only if the browser is still signed in to this account, and stays so. */
  const withAccount = async <T>(
    { epoch }: Account,
    mode: LockMode,
    work: () => Promise<T>,
  ): Promise<T> => {
    try {
      return await locked(mode, async () => {
        if ((await readAccount())?.epoch !== epoch) {
          throw refusal('NOT_SIGNED_IN', 'This account is no longer signed in');
        }
        return work();
      });
    } catch (error) {
      if (hasCode(error, 'NOT_SIGNED_IN')) void check();
      throw error;
    }
  };

  const requireClient = (): ServerClient => {
    const client = clientOf();
    if (!client) throw refusal('NOT_SIGNED_IN', 'Nobody is signed in');
    return client;
  };

  const signIn = ({ email, password }: SignInRequest): Promise<Account> =>
    http.send('POST', '/auth/sign-in', { body: { email, password }, schema: AccountSchema });

  const enter = async (work: () => Promise<Account>): Promise<void> => {
    await locked('exclusive', async () => apply(await work(), 'ended'));
    tabs?.post();
  };

  const unsubscribe = tabs?.subscribe(() => {
    void check();
    void clientOf()?.refreshCredits();
  });

  return {
    view,
    connection,

    start: () => {
      void check();
    },

    redeem: (input) =>
      enter(() =>
        repeat(async (attempt) => {
          // An invite works once. After a lost answer, only a sign-in shows whether it did.
          if (attempt > 1) {
            try {
              return await signIn(input);
            } catch (error) {
              if (!hasCode(error, 'INVALID_INPUT')) throw error;
            }
          }
          return http.send('POST', '/auth/invite/redeem', { body: input, schema: AccountSchema });
        }),
      ),

    signIn: (input) => enter(() => repeat(() => signIn(input))),

    signOut: async () => {
      const client = requireClient();
      // What the person typed last belongs to their data.
      await client.settled();
      await withAccount(client.account, 'exclusive', async () => {
        await repeat(() => http.send('POST', '/auth/sign-out'));
        await apply(null, 'signed_out');
      }).catch((error: unknown) => {
        // The session was over already.
        if (!hasCode(error, 'NOT_SIGNED_IN')) throw told(error);
      });
      tabs?.post();
    },

    exportData: async () => {
      const client = requireClient();
      const server = await repeat(() =>
        withAccount(client.account, 'shared', () =>
          http.send('GET', '/me/data', { schema: AccountExportSchema }),
        ),
      );
      const { simulatedCreditBalance: _balance, ...browser } = await client.loadState();
      return { server, browser };
    },

    deleteAccount: async () => {
      const client = requireClient();
      const { epoch } = client.account;
      await withAccount(client.account, 'exclusive', async () => {
        noteDeletion({ epoch, isConfirmed: false });
        await repeat(async (attempt) => {
          try {
            await http.send('DELETE', '/me/data');
          } catch (error) {
            // The answer to an earlier try was lost, but the try was not.
            if (attempt > 1 && hasCode(error, 'NOT_SIGNED_IN')) return;
            // A refusal. The account and its data in this browser stay as they are.
            if (!isFault(error)) noteDeletion(null);
            throw error;
          }
        });
        noteDeletion({ epoch, isConfirmed: true });
        // The other tabs close their stores.
        tabs?.post();
        await apply(null, 'deleted');
      }).catch((error: unknown) => {
        throw told(error);
      });
    },

    deleteLeftovers: async () => {
      const deletion = readDeletion();
      if (deletion && !(await deleteLocal(deletion))) {
        throw refusal('SERVER_FAILED', 'The browser did not delete the data');
      }
      const current = view.get();
      if (current.status === 'signed_out') view.set({ ...current, hasLeftovers: false });
    },

    close: async () => {
      closing.abort();
      unsubscribe?.();
      await clientOf()?.close();
    },
  };
};
