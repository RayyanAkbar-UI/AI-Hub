import {
  AccountExportSchema,
  EXPORT_EXPLANATIONS,
  EXPORT_REAL_RUNS,
  AccountSchema,
  AiHubError,
  type Account,
  type AccountAccess,
  type AccountExport,
  type ConsentRecord,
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
import { createPrivacy, type Privacy } from './privacy.ts';

export type SignedOutReason =
  | 'signed_out'
  /** The session is over, or somebody else has signed out in another tab. */
  | 'ended'
  | 'deleted'
  /** The person asked for the deletion, but the server never confirmed it. */
  | 'deletion_unconfirmed'
  /** The person deleted the data in this browser, whatever became of the account. */
  | 'local_deleted';

const DeletionSchema = z.object({
  /** The one of the account. */
  epoch: z.uuid(),
  at: z.iso.datetime(),
  /** Only the answer of the server to this deletion makes it true. */
  isConfirmed: z.boolean(),
});
/** A deletion that is not finished in this browser. */
export type PendingDeletion = Readonly<z.infer<typeof DeletionSchema>> & {
  /**
   * Nobody asked for it here: the server deletes an account some time after the end of its access,
   * and by the clock of this computer that time, `at`, is over.
   */
  readonly isExpired?: true;
};

/**
 * This browser cannot keep the note about a deletion. Nothing was sent to the server, because an
 * interrupted deletion could leave data here that nobody would know about.
 */
export class DeletionNotNotedError extends Error {
  override readonly name = 'DeletionNotNotedError';
}

export type SessionView =
  | { readonly status: 'loading' }
  /** Nobody knows yet whether somebody is signed in. */
  | { readonly status: 'unreachable' }
  | {
      readonly status: 'signed_out';
      readonly reason: SignedOutReason | null;
    }
  | { readonly status: 'signed_in'; readonly account: Account; readonly client: ServerClient };

/** What the server keeps. The page shows it together with the state of the browser. */
type FromServer =
  'simulatedCreditBalance' | 'projects' | 'notes' | 'files' | 'artifacts' | 'memoryRevision';

/** What `exportData` returns. Everything is in the part of the place that keeps it. */
export interface FullExport {
  readonly server: AccountExport;
  readonly browser: Omit<LocalState, FromServer>;
}

export interface ServerSession {
  readonly view: Observable<SessionView>;
  readonly connection: Observable<ConnectionState>;
  /**
   * The access of the person who is signed in, from the newest answer. It can end while the
   * account stays signed in, so `view` keeps the one of the sign-in. Null if there is no limit.
   */
  readonly access: Observable<AccountAccess | null>;
  /** The consent to usage statistics that counts now. Null if there is none. */
  readonly statisticsConsent: Observable<ConsentRecord | null>;
  readonly privacy: Privacy;
  /** Asks the server for the access again. The time of this computer decides nothing. */
  readonly refreshAccess: () => Promise<void>;
  /**
   * Deletions of any account that left data in this browser, the oldest first. Without the
   * unconfirmed one of the person who is signed in, because that account still exists.
   */
  readonly pending: Observable<readonly PendingDeletion[]>;
  /** Asks who is signed in. Call it once. */
  readonly start: () => void;
  readonly redeem: (input: RedeemInviteRequest) => Promise<void>;
  readonly signIn: (input: SignInRequest) => Promise<void>;
  readonly signOut: () => Promise<void>;
  readonly exportData: () => Promise<FullExport>;
  /**
   * Deletes the account on the server, and only after its answer the data in this browser. Without
   * an answer, the data stays and the deletion is `pending`. Fails before it asks the server if
   * the browser cannot note the deletion.
   */
  readonly deleteAccount: () => Promise<void>;
  /** Deletes the data of a `pending` account in this browser. Says nothing to the server. */
  readonly deleteLeftovers: (epoch: Uuid) => Promise<void>;
  readonly close: () => Promise<void>;
}

export interface SessionOptions {
  readonly fetch: typeof fetch;
  readonly base?: string;
  readonly locks: Pick<LockManager, 'request'>;
  /**
   * Each account has data of its own in this browser, named after its epoch. Only this call may
   * create it. It is made while the server says that the account exists and nobody can delete it.
   * `onMissing`: the data was there and is gone.
   */
  readonly openStore: (
    epoch: Uuid,
    onMissing: () => void,
  ) => Promise<{ readonly store: StateStore; readonly tabs?: TabSignal }>;
  /**
   * Deletes all data of this account in the browser. Called only while no tab shows the account.
   * Fails if anything of it may be left.
   */
  readonly deleteStore: (epoch: Uuid) => Promise<void>;
  /** Tells the other tabs that the session or the credits have changed. */
  readonly tabs?: TabSignal | undefined;
  /** For notes about deletions. Never for a password, an invite or a session. */
  readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & {
    readonly keys: () => readonly string[];
    /** Calls back when another tab has changed something. */
    readonly subscribe?: (listener: () => void) => () => void;
  };
  /** How long a deletion waits for the other tabs to close the account. */
  readonly leaveLimitMs?: number;
  readonly wait?: Wait;
  readonly now?: () => Date;
  readonly newId?: () => Uuid;
}

/** One note for each account, so that no deletion can replace the note of another. */
const DELETION_KEY = 'ai-hub.server.deletion.';
/**
 * The day on which the server deletes an account that was open here, and nothing else. Afterwards
 * the server answers as if the session were over, so without it nobody would say that the data in
 * this browser is still there.
 */
const ACCESS_KEY = 'ai-hub.server.access.';

const parseJson = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? 'null');
  } catch {
    return null;
  }
};

const LOCK = 'ai-hub-server-session';
/**
 * Every tab holds the one of the account that it shows, shared, until it can store nothing more.
 * A deletion needs it alone. Tabs take it only while they hold `LOCK`.
 */
const ACCOUNT_LOCK = 'ai-hub-server-account-';
const LEAVE_LIMIT_MS = 5_000;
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
  const pending = createObservable<readonly PendingDeletion[]>([]);
  const access = createObservable<AccountAccess | null>(null);
  const statisticsConsent = createObservable<ConsentRecord | null>(null);
  const noteAccount = (account: Account): void => {
    const next = account.access ?? null;
    if (JSON.stringify(next) !== JSON.stringify(access.get())) access.set(next);
    const consent = account.statisticsConsent ?? null;
    if (JSON.stringify(consent) !== JSON.stringify(statisticsConsent.get())) {
      statisticsConsent.set(consent);
    }
    const key = ACCESS_KEY + account.epoch;
    try {
      if (!next?.deletesAt) storage.removeItem(key);
      else if (storage.getItem(key) !== next.deletesAt) storage.setItem(key, next.deletesAt);
    } catch {
      // Only the reminder on the entrance is missing then.
    }
  };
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

  /**
   * Confirmations that the browser refused to store. After the page is closed, the stored note
   * counts again, which calls the deletion unconfirmed and leaves the rest to the person.
   */
  const unstored = new Map<Uuid, PendingDeletion>();
  const readNotes = (): readonly PendingDeletion[] => {
    try {
      return storage.keys().flatMap((key) => {
        if (!key.startsWith(DELETION_KEY)) return [];
        const { data } = DeletionSchema.safeParse(parseJson(storage.getItem(key)));
        return data && key === DELETION_KEY + data.epoch ? [data] : [];
      });
    } catch {
      return [];
    }
  };
  const readExpired = (): readonly PendingDeletion[] => {
    try {
      const now = (options.now?.() ?? new Date()).getTime();
      return storage.keys().flatMap((key) => {
        if (!key.startsWith(ACCESS_KEY)) return [];
        const at = storage.getItem(key);
        const { data } = DeletionSchema.safeParse({
          epoch: key.slice(ACCESS_KEY.length),
          at,
          isConfirmed: false,
        });
        return data && Date.parse(data.at) < now ? [{ ...data, isExpired: true }] : [];
      });
    } catch {
      return [];
    }
  };
  const readDeletions = (): readonly PendingDeletion[] => {
    // What a person has asked for says more, so it takes the place of the other one.
    const found = new Map<Uuid, PendingDeletion>();
    for (const deletion of [...readExpired(), ...readNotes()]) found.set(deletion.epoch, deletion);
    for (const deletion of unstored.values()) found.set(deletion.epoch, deletion);
    return [...found.values()].sort((a, b) => a.at.localeCompare(b.at));
  };
  /** True if a note about this account is really stored, also if it is an older one. */
  const noteDeletion = (deletion: PendingDeletion): boolean => {
    try {
      storage.setItem(DELETION_KEY + deletion.epoch, JSON.stringify(deletion));
    } catch {
      // Read below, because not every browser says that it has stored nothing.
    }
    return readNotes().some(({ epoch }) => epoch === deletion.epoch);
  };
  const confirmDeletion = (deletion: PendingDeletion): void => {
    noteDeletion(deletion);
    const isStored = readNotes().some((one) => one.epoch === deletion.epoch && one.isConfirmed);
    if (!isStored) unstored.set(deletion.epoch, deletion);
  };
  const forgetDeletion = (epoch: Uuid): void => {
    unstored.delete(epoch);
    try {
      storage.removeItem(DELETION_KEY + epoch);
    } catch {
      // It is shown again. To delete the same data twice does no harm.
    }
  };
  const forgetAccess = (epoch: Uuid): void => {
    try {
      storage.removeItem(ACCESS_KEY + epoch);
    } catch {
      // As above.
    }
  };
  /** This account answers, so nothing was deleted. */
  const accountExists = ({ epoch }: Account): void => {
    if (readDeletions().some((one) => one.epoch === epoch && !one.isConfirmed)) {
      forgetDeletion(epoch);
    }
  };

  const publishPending = (account: Account | null): void => {
    const next = readDeletions().filter(
      ({ epoch, isConfirmed }) => isConfirmed || epoch !== account?.epoch,
    );
    if (JSON.stringify(next) !== JSON.stringify(pending.get())) pending.set(next);
  };

  /** Only with the lock. False if anything may be left, or if a tab still shows the account. */
  const deleteLocal = async ({ epoch }: PendingDeletion): Promise<boolean> => {
    const signal = AbortSignal.timeout(options.leaveLimitMs ?? LEAVE_LIMIT_MS);
    try {
      await locks.request(ACCOUNT_LOCK + epoch, { mode: 'exclusive', signal }, () =>
        options.deleteStore(epoch),
      );
      forgetDeletion(epoch);
      forgetAccess(epoch);
      return true;
    } catch {
      return false;
    }
  };

  const clientOf = (): ServerClient | undefined => {
    const current = view.get();
    return current.status === 'signed_in' ? current.client : undefined;
  };

  /** Holds the lock of the account until the returned function is called. */
  const holdAccount = (epoch: Uuid): Promise<() => void> =>
    new Promise((resolve, reject) => {
      locks
        .request(ACCOUNT_LOCK + epoch, { mode: 'shared' }, () => {
          const { promise, resolve: release } = Promise.withResolvers<undefined>();
          resolve(() => release(undefined));
          return promise;
        })
        .catch(reject);
    });

  let releaseAccount: (() => void) | undefined;
  /** The account that was last on the screen, until `apply` has said what became of it. */
  let left: Uuid | undefined;
  /** The data of this client is gone, for example because somebody cleared it by hand. */
  let emptied: ServerClient | undefined;
  let leaving: Promise<void> = Promise.resolve();
  /** Takes the workspace off the screen. Once it resolves, this tab stores nothing any more. */
  const leave = (): Promise<void> => {
    const client = clientOf();
    if (client) {
      const release = releaseAccount;
      left = client.account.epoch;
      view.set({ status: 'loading' });
      leaving = client.close().finally(release);
    }
    return leaving;
  };
  /**
   * Without `LOCK`, because the tab that deletes the account holds it and waits for this one.
   * `check` then finds out what to show.
   */
  const leaveIfDeleted = (): void => {
    const epoch = clientOf()?.account.epoch;
    if (readNotes().some((note) => note.epoch === epoch && note.isConfirmed)) {
      void leave();
      void check();
    }
  };

  /**
   * Only with the lock. Shows the workspace of this account, or the entrance. Finishes deletions
   * that the server has confirmed. All others wait for the person: an account that is no longer
   * signed in may be deleted, but its session may just as well have expired.
   */
  const apply = async (account: Account | null, reason: SignedOutReason): Promise<void> => {
    if (isClosed()) return;
    const { status } = view.get();
    const client = clientOf();
    const isSame = account
      ? client !== undefined && client !== emptied && client.account.epoch === account.epoch
      : status === 'signed_out';
    if (isSame) {
      if (account) noteAccount(account);
      publishPending(account);
      return;
    }
    // Off the screen first. Then nothing of the first person can be stored any more.
    await leave();
    const previous = left;
    left = undefined;
    const deletions = readDeletions();
    const confirmed = deletions.filter(({ isConfirmed }) => isConfirmed);
    await Promise.all(confirmed.map(deleteLocal));
    publishPending(account);
    if (account) {
      const release = await holdAccount(account.epoch);
      const next = await openClient(account).catch((error: unknown) => {
        release();
        throw error;
      });
      if (isClosed()) {
        await next.close();
        release();
        return;
      }
      releaseAccount = release;
      noteAccount(account);
      view.set({ status: 'signed_in', account, client: next });
      return;
    }
    const own = deletions.find(({ epoch, isExpired }) => epoch === previous && !isExpired);
    view.set({
      status: 'signed_out',
      reason: ((): SignedOutReason | null => {
        if (own) return own.isConfirmed ? 'deleted' : 'deletion_unconfirmed';
        if (previous) return reason;
        // The page was closed between the two parts of a deletion.
        return confirmed.length > 0 ? 'deleted' : null;
      })(),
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

  const openClient = async (account: Account): Promise<ServerClient> => {
    const data = await options.openStore(account.epoch, () => {
      emptied = client;
      // Not awaited, because the caller is in the queue that `leave` waits for.
      void check();
    });
    const client = createServerClient({
      http,
      account,
      ...data,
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
    return client;
  };

  /** Runs `work` only if the browser is still signed in to this account, and stays so. */
  const withAccount = async <T>(
    { epoch }: Account,
    mode: LockMode,
    work: () => Promise<T>,
  ): Promise<T> => {
    try {
      return await locked(mode, async () => {
        const account = await readAccount();
        if (account?.epoch !== epoch) {
          throw refusal('NOT_SIGNED_IN', 'This account is no longer signed in');
        }
        if (clientOf()?.account.epoch === epoch) noteAccount(account);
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
    await locked('exclusive', async () => {
      const account = await work();
      accountExists(account);
      await apply(account, 'ended');
    });
    tabs?.post();
  };

  const privacy = createPrivacy({
    http,
    repeat: async (work) => {
      const { account } = requireClient();
      try {
        return await repeat(() => withAccount(account, 'shared', () => work(account.epoch)));
      } catch (error) {
        // The access may have ended.
        if (hasCode(error, 'FORBIDDEN')) void check();
        throw error;
      }
    },
    onAccount: (account) => {
      if (clientOf()?.account.epoch === account.epoch) noteAccount(account);
      tabs?.post();
    },
  });

  // The note can arrive after the signal, so both are watched.
  const unsubscribeStorage = storage.subscribe?.(leaveIfDeleted);
  const unsubscribe = tabs?.subscribe(() => {
    leaveIfDeleted();
    void check();
    void clientOf()?.refreshCredits();
    void clientOf()?.real.refresh();
    void clientOf()?.refreshLibrary();
  });

  return {
    view,
    connection,
    access,
    statisticsConsent,
    privacy,
    refreshAccess: async () => {
      await check();
    },
    pending,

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
        accountExists(client.account);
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
          http.send('GET', `/me/data?include=${EXPORT_EXPLANATIONS}&include=${EXPORT_REAL_RUNS}`, {
            schema: AccountExportSchema,
          }),
        ),
      );
      const {
        simulatedCreditBalance: _balance,
        projects: _projects,
        notes: _notes,
        files: _files,
        artifacts: _artifacts,
        memoryRevision: _revision,
        ...browser
      } = await client.loadState();
      const consents = browser.consents.filter(({ purpose }) => purpose !== 'project_memory');
      return { server, browser: { ...browser, consents } };
    },

    deleteAccount: async () => {
      const client = requireClient();
      const { epoch } = client.account;
      await withAccount(client.account, 'exclusive', async () => {
        const at = (options.now?.() ?? new Date()).toISOString();
        const note = { epoch, at, isConfirmed: false };
        if (!noteDeletion(note)) {
          throw new DeletionNotNotedError('The browser did not store the note about a deletion');
        }
        const isConfirmed = await repeat(async (attempt) => {
          try {
            await http.send('DELETE', '/me/data');
            return true;
          } catch (error) {
            // An earlier try had no answer. It may have deleted the account, or the session may
            // have expired. The server gives the same answer to both.
            if (attempt > 1 && hasCode(error, 'NOT_SIGNED_IN')) return false;
            // A refusal. The account and its data in this browser stay as they are.
            if (!isFault(error)) forgetDeletion(epoch);
            throw error;
          }
        });
        if (isConfirmed) confirmDeletion({ ...note, isConfirmed });
        // The other tabs close their stores.
        tabs?.post();
        await apply(null, 'ended');
      }).catch((error: unknown) => {
        throw told(error);
      });
    },

    deleteLeftovers: (epoch) =>
      locked('exclusive', async () => {
        const deletion = readDeletions().find((one) => one.epoch === epoch);
        const account = deletion?.isConfirmed === false ? await readAccount() : null;
        if (account?.epoch === epoch) {
          // Signed in from another tab, so the account exists and its data is in use.
          await apply(account, 'ended');
          return;
        }
        // A tab that has not noticed the end yet closes the account.
        if (deletion) tabs?.post();
        if (deletion && !(await deleteLocal(deletion))) {
          throw refusal('SERVER_FAILED', 'The browser did not delete the data');
        }
        publishPending(clientOf()?.account ?? null);
        if (deletion && view.get().status === 'signed_out') {
          const reason = deletion.isConfirmed ? 'deleted' : 'local_deleted';
          view.set({ status: 'signed_out', reason });
        }
        tabs?.post();
      }).catch((error: unknown) => {
        throw told(error);
      }),

    close: async () => {
      closing.abort();
      unsubscribe?.();
      unsubscribeStorage?.();
      await clientOf()?.close();
      await leaving;
      releaseAccount?.();
    },
  };
};
