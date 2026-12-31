import {
  AiHubError,
  ArtifactPreviewSchema,
  CreditStatementSchema,
  EstimateSchema,
  idempotencyPayload,
  isTerminalEvent,
  isTerminalJobStatus,
  JobSchema,
  LiveTaskRequestSchema,
  LibrarySchema,
  ModelListSchema,
  ModelSuggestionSchema,
  TaskRequestSchema,
  type Account,
  type AiHubClient,
  type Artifact,
  type ArtifactPreview,
  type CreditStatement,
  type FileStore,
  type Job,
  type Library,
  type LocalState,
  type MicroIdr,
  type RunEvent,
  type StartRunInput,
  type StateListener,
  type StoredFile,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { resolveResponseLanguage } from '@ai-hub/i18n';
import {
  changedRequest,
  createEmptyState,
  createLocalState,
  createScheduleStore,
  createSampleFiles,
  createStepGuard,
  createWorkflowStore,
  isAsked,
  isOpenStep,
  isStateReset,
  requireContext,
  usedIn,
  withAnswers,
  withQuestion,
  withUsedContext,
  type StateStore,
  type TabSignal,
} from '@ai-hub/mock-client/local-state';
import { createTemporaryMemory, requireTemporaryContext } from '@ai-hub/mock-client/temporary-chat';
import { createAdministration, type Administration } from './administration.ts';
import {
  defaultWait,
  delayBefore,
  FILE_LIMIT_MS,
  hasCode,
  isFault,
  NoAnswerError,
  type Http,
  type Wait,
} from './http.ts';
import { createLibrary } from './library.ts';
import { createRealAnswers, isRealRefusal, type RealAnswers } from './real.ts';
import { createObservable, type Observable } from './observable.ts';
import { recordRun } from './recording.ts';
import {
  deletionsIn,
  isDeleting,
  mentionedIn,
  parseServerState,
  withDeletedProject,
  withDeletion,
  withLibrary,
  withOpenRun,
  withoutDeletion,
  withoutOpenRun,
  type OpenRun,
  type ServerState,
} from './state.ts';

export type ConnectionState = 'ok' | 'lost';

/** What the ledger of the server says about one run. */
export interface RunCredits {
  readonly used: number;
  readonly released: number;
  /** Still reserved although the run has ended, because its usage is not confirmed. */
  readonly held: number;
}

/** A run that began before this page was loaded. */
export interface RestoredRun {
  readonly job: Job;
  readonly modelId: string;
  /** The most that the person accepted in real money. Null for a simulated task. */
  readonly highest: MicroIdr | null;
  readonly questionId: Uuid;
}

export interface Restored {
  /** To show like a run that was started here. */
  readonly run: RestoredRun | null;
  /** The page was closed or lost the server during a start, and the server never got it. */
  readonly hasLostStart: boolean;
  /** The same for a real question, of which nobody here can say whether it was sent. */
  readonly hasLostReal: boolean;
}

/** The deletion of a project that did not simply succeed. */
export interface ProjectDeletionNote {
  readonly projectId: Uuid;
  /** Null if the server had deleted the project before this page was opened. */
  readonly title: string | null;
  /** `waiting`: it goes on by itself. `refused`: the project is still there. */
  readonly status: 'waiting' | 'refused';
}

/** Uploads, created files and their previews together, as the server counts them. */
export interface StoredSpace {
  readonly usedBytes: number;
  readonly limitBytes: number;
}

export interface ServerClient extends AiHubClient {
  readonly account: Account;
  readonly files: FileStore;
  /** Absent for everybody who is no administrator. */
  readonly administration: Administration | undefined;
  /** Real money, apart from everything about credits. */
  readonly real: RealAnswers;
  readonly deletions: Observable<readonly ProjectDeletionNote[]>;
  /** Asks the server for projects, notes and files, until it answers. */
  readonly refreshLibrary: () => Promise<void>;
  /** Notes and files that the server no longer has. One that is only absent may be new. */
  readonly gone: Pick<Observable<ReadonlySet<Uuid>>, 'get'>;
  /** Null until the first library. */
  readonly space: Observable<StoredSpace | null>;
  /** The newest answer of the server. Null until the first one. */
  readonly statement: Observable<CreditStatement | null>;
  readonly refreshCredits: () => Promise<void>;
  /**
   * What may be spent, from the answer to this very request. Null if it fails, whatever another
   * request has learned in the meantime.
   */
  readonly readBalance: () => Promise<number | null>;
  /** Asks the server. Null if it does not answer or has not ended the run after a short wait. */
  readonly creditsOf: (runId: Uuid) => Promise<RunCredits | null>;
  /** Follows the open runs of this browser that no other tab follows. */
  readonly restore: () => Promise<Restored>;
  /** Resolves once everything that was changed so far is stored. */
  readonly settled: () => Promise<void>;
  /** False as soon as the workspace has to go. Then nothing of the account may be stored. */
  readonly isOpen: () => boolean;
  /** Stops everything in this tab. Nothing is stored after it has resolved. */
  readonly close: () => Promise<void>;
}

/** The server carries out the run, but this browser could not store its question. */
export class QuestionNotStoredError extends Error {
  override readonly name = 'QuestionNotStoredError';
  readonly runId: Uuid;

  constructor(runId: Uuid) {
    super('The question of a run could not be stored');
    this.runId = runId;
  }
}

export interface ServerClientOptions {
  readonly http: Http;
  readonly account: Account;
  readonly store: StateStore;
  readonly tabs?: TabSignal | undefined;
  readonly locks: Pick<LockManager, 'request'>;
  /** Runs `work` while nobody in this browser can sign in or out, and only for this account. */
  readonly withAccount: <T>(work: () => Promise<T>) => Promise<T>;
  /** Someone else may be signed in, or nobody. Resolves once that is known. */
  readonly checkAccount: () => Promise<void>;
  /** The credits have changed. */
  readonly tellTabs: () => void;
  readonly wait?: Wait | undefined;
  readonly now?: (() => Date) | undefined;
  readonly newId?: (() => Uuid) | undefined;
}

/** Where the conversation of a run is. */
interface Home {
  /** The one of the browser, in which the run began. */
  readonly epoch: Uuid;
  /** Only for a temporary chat, which is in the memory of this page and nowhere else. */
  readonly chatId: Uuid | undefined;
}

interface Run {
  readonly open: OpenRun & { readonly runId: Uuid };
  readonly home: Home;
  readonly events: RunEvent[];
  readonly abort: AbortController;
  isFinished: boolean;
  /** The server has deleted the text of a temporary run. */
  isForgotten: boolean;
  /** The answers could not be stored in the browser. */
  storageError: Error | undefined;
  readonly ended: PromiseWithResolvers<undefined>;
  changed: PromiseWithResolvers<undefined>;
}

/** A function, because a run can end while its caller waits for something else. */
const hasEnded = (run: Run): boolean => run.isFinished;

const START_ATTEMPTS = 4;

const sha256 = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

const toBase64 = (bytes: Uint8Array): string => {
  // In parts, because a function takes only so many arguments.
  const size = 0x8000;
  let text = '';
  for (let start = 0; start < bytes.length; start += size) {
    text += String.fromCharCode(...bytes.subarray(start, start + size));
  }
  return btoa(text);
};

const usesLibrary = (request: TaskRequest): boolean =>
  request.projectId !== undefined ||
  request.memoryScope !== 'none' ||
  request.attachmentIds.length > 0 ||
  request.instructionId !== undefined;

/** The same task, whatever its request ID and the limit that the person has accepted. */
const taskOf = (request: TaskRequest): string =>
  idempotencyPayload({ ...request, clientRequestId: '', maxCharge: { ...request.maxCharge } })
    // The limit is the last cost on the screen, which can differ between two tries.
    .replace(/"maxCharge":\{[^}]*\}/, '');

/**
 * The client of the local server. Conversations stay in the browser, in the store of this
 * account. Runs, events, credits, projects, notes and files belong to the server.
 *
 * There are two epochs. The interface only knows the one of the browser, and every write here
 * compares it (ADR-009). Requests to the server carry the one of the account. It belongs to one
 * person, so the server refuses a task from a page on which somebody else was signed in.
 */
export const createServerClient = (options: ServerClientOptions): ServerClient => {
  const { http, account, locks } = options;
  const wait = options.wait ?? defaultWait;
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => crypto.randomUUID());
  const closing = new AbortController();
  const isClosed = (): boolean => closing.signal.aborted;

  const statement = createObservable<CreditStatement | null>(null);
  const runs = new Map<Uuid, Run>();
  const starts = new Map<
    string,
    { readonly payload: string; readonly job: Promise<Job>; readonly chatId: Uuid | undefined }
  >();
  /** Keys of tasks whose temporary chat has ended. They hold no text. */
  const endedStarts = new Set<string>();
  let latest: ServerState | undefined;

  /** After the end of the session, nothing may bring the data of this account back. */
  const store: StateStore = {
    read: async () => {
      if (isClosed()) throw fail('NOT_SIGNED_IN', 'The session has ended');
      return options.store.read();
    },
    update: async (change) => {
      if (isClosed()) throw fail('NOT_SIGNED_IN', 'The session has ended');
      await options.store.update(change);
    },
  };

  const createEmpty = (): ServerState => ({ ...createEmptyState(newId), runs: [], deletions: [] });
  const local = createLocalState<ServerState>({
    store,
    signal: options.tabs,
    now,
    newId,
    parse: parseServerState,
    createEmpty,
    onPublish: (state) => {
      if (latest && latest.epoch !== state.epoch) void endTemporaryChat('reset');
      latest = state;
      guard.note(state);
      for (const run of runs.values()) {
        if (run.isFinished || run.home.chatId !== undefined) continue;
        const reason =
          run.home.epoch !== state.epoch
            ? 'reset'
            : isAsked(placeOf(run), state)
              ? undefined
              : 'deleted';
        if (!reason) continue;
        finish(run, { kind: 'run.cancelled', payload: { reason } });
        void stopUnwanted(run.open, run.home);
      }
      for (const { projectId } of state.deletions) void finishDeletion(projectId, state.epoch);
      showDeletions();
      library.confirm();
    },
  });
  const { fail, enqueue, commit, timestamp } = local;
  const guard = createStepGuard(fail);
  /** Never given to anything that stores, exports or sends to another tab. */
  const temporary = createTemporaryMemory<ServerState>(createEmpty, fail);

  const homeOf = (request: TaskRequest, epoch: Uuid): Home => ({
    epoch,
    chatId: request.isTemporary && temporary.state().epoch,
  });
  /** One change of the conversation of a run and of the note about it, wherever they are. */
  const change = async (
    { epoch, chatId }: Home,
    apply: (state: ServerState) => ServerState,
  ): Promise<void> => {
    if (chatId === undefined) await enqueue(() => commit(epoch, apply));
    else temporary.change(chatId, apply);
  };
  /** Undefined if a reset or the end of the chat came between. */
  const stateOf = ({ epoch, chatId }: Home): ServerState | undefined => {
    const state = chatId === undefined ? latest : temporary.state();
    return state?.epoch === (chatId ?? epoch) ? state : undefined;
  };
  const requireStored = (request: TaskRequest, state: ServerState): void => {
    if (request.isTemporary) requireTemporaryContext(request, state, fail);
    else requireContext(request, joined(state), fail);
  };
  /** The steps of workflows are in the browser, also for a request of a temporary chat. */
  const requireStep = (request: TaskRequest, state: ServerState): void =>
    guard.require(request, request.isTemporary && latest ? latest : state);

  const placeOf = ({ open: { runId, questionId, conversationId } }: Run) => ({
    runId,
    questionId,
    conversationId,
  });

  /** What the interface sees of the stored state. Before the first library, it sees nothing. */
  const joined = (state: ServerState): ServerState => {
    const current = library.get();
    return current ? withLibrary(state, current) : state;
  };
  /** The balance on the screen is always the last one of the server, never a stored one. */
  const shown = (state: ServerState): LocalState => {
    const { runs: _runs, deletions: _deletions, ...shared } = joined(state);
    const { available } = statement.get()?.balance ?? account.credits;
    return { ...shared, simulatedCreditBalance: available };
  };

  /** Every request passes here, so that the end of a session is noticed wherever it shows. */
  const ask = async <T>(work: () => Promise<T>): Promise<T> => {
    if (isClosed()) throw fail('NOT_SIGNED_IN', 'The session has ended');
    try {
      return await work();
    } catch (error) {
      // Reads the account again, so that the page knows it as well.
      if (error instanceof AiHubError && error.data.details.reason === 'access_ended') {
        void options.checkAccount();
      }
      if (!hasCode(error, 'NOT_SIGNED_IN') && !hasCode(error, 'STATE_RESET')) throw error;
      void options.checkAccount();
      throw fail('NOT_SIGNED_IN', 'This account is no longer signed in');
    }
  };

  /** For the interface, which knows only the errors of the contract. */
  const told = async <T>(work: Promise<T>): Promise<T> =>
    work.catch((error: unknown) => {
      throw error instanceof NoAnswerError ? fail('SERVER_FAILED', error.message, true) : error;
    });

  /** Repeats a request that has the same effect every time. Without a limit, until the close. */
  const repeat = async <T>(work: () => Promise<T>, attempts = Infinity): Promise<T> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await ask(work);
      } catch (error) {
        if (!isFault(error) || attempt >= attempts || isClosed()) throw error;
        await wait(delayBefore(attempt), closing.signal);
      }
    }
  };

  const listeners = new Set<StateListener>();
  const space = createObservable<StoredSpace | null>(null);
  const library = createLibrary({
    mentioned: () => [
      ...(latest ? mentionedIn(latest) : []),
      ...[...runs.values()].flatMap(({ events }) => usedIn(events)),
    ],
    // The answer names no owner, so somebody else may not have signed in meanwhile.
    fetch: () =>
      options.withAccount(() => ask(() => http.send('GET', '/library', { schema: LibrarySchema }))),
    publish: async () => {
      if (isClosed()) return;
      const current = library.get();
      if (current) {
        space.set({ usedBytes: current.storedBytes, limitBytes: current.maxStoredBytes });
      }
      local.refresh();
      await enqueue(async () => undefined);
    },
    onError: (error) => {
      // The page itself shows a lost connection.
      if (library.get() || error instanceof NoAnswerError) return;
      for (const { onError } of listeners) onError(error);
    },
    wait,
    signal: closing.signal,
  });

  /** One change on the server for the state on the screen. */
  const changeLibrary = async (
    epoch: Uuid,
    method: 'POST' | 'PUT' | 'DELETE',
    path: string,
    body: Readonly<Record<string, unknown>> = {},
    limitMs?: number,
  ): Promise<Library> => {
    await enqueue(() => local.requireEpoch(epoch));
    const changed = await told(
      library.change(() =>
        repeat(
          () =>
            http.send(method, path, {
              body: { ...body, epoch: account.epoch },
              schema: LibrarySchema,
              ...(limitMs !== undefined && { limitMs }),
            }),
          START_ATTEMPTS,
        ),
      ),
    );
    options.tellTabs();
    return changed;
  };
  const requireRevision = (memoryRevision: number | undefined): number => {
    // Never filled in. The interface has to say which consent the person saw.
    if (memoryRevision === undefined) throw fail('FORBIDDEN', 'The memory revision is missing');
    return memoryRevision;
  };

  /** Projects whose deletion takes longer than the person expects, or was refused. */
  const slow = new Map<Uuid, string | null>();
  const refused = new Map<Uuid, string>();
  const deletions = createObservable<readonly ProjectDeletionNote[]>([]);
  const titleOf = (projectId: Uuid): string | null =>
    library.get()?.projects.find(({ id }) => id === projectId)?.title ?? null;
  const showDeletions = (): void => {
    const next: ProjectDeletionNote[] = [
      ...(latest?.deletions ?? [])
        .filter(({ projectId }) => slow.has(projectId))
        .map(({ projectId }) => ({
          projectId,
          title: slow.get(projectId) ?? null,
          status: 'waiting' as const,
        })),
      ...[...refused].map(([projectId, title]) => ({
        projectId,
        title,
        status: 'refused' as const,
      })),
    ];
    if (JSON.stringify(next) !== JSON.stringify(deletions.get())) deletions.set(next);
  };

  /**
   * Deletes a noted project on the server, then its conversations here. Every tab tries it, one at
   * a time, so it does not matter which one is closed. Goes on until there is an answer.
   */
  const deleteNoted = async (
    projectId: Uuid,
    epoch: Uuid,
    onSlow: (error: unknown) => void,
  ): Promise<void> => {
    await local.methods.loadState();
    // The server may have deleted it although its answers are lost.
    const title = titleOf(projectId);
    // Another tab has finished it.
    if (!latest || latest.epoch !== epoch || !isDeleting(latest, projectId)) return;
    for (let attempt = 1; ; attempt += 1) {
      try {
        await library.change(() =>
          ask(() =>
            http.send('DELETE', `/projects/${projectId}`, {
              body: { epoch: account.epoch },
              schema: LibrarySchema,
            }),
          ),
        );
        break;
      } catch (error) {
        if (isClosed()) throw error;
        if (!isFault(error) && !hasCode(error, 'RATE_LIMITED')) {
          // The server does not know the project, or it does not allow this.
          const { projects } = await readLibrary();
          const project = projects.find(({ id }) => id === projectId);
          if (!project) break;
          refused.set(projectId, project.title);
          await enqueue(() => commit(epoch, (state) => withoutDeletion(state, projectId)));
          throw error;
        }
        if (attempt >= START_ATTEMPTS) {
          slow.set(projectId, title);
          showDeletions();
          onSlow(error);
        }
        await wait(delayBefore(attempt), closing.signal);
      }
    }
    // The answers of tasks that still run in these conversations are no longer wanted.
    await enqueue(() => commit(epoch, (state) => withDeletedProject(state, projectId)));
    options.tellTabs();
  };
  const readLibrary = async (): Promise<Library> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await library.read();
      } catch (error) {
        if (!isFault(error) || isClosed()) throw error;
        await wait(delayBefore(attempt), closing.signal);
      }
    }
  };

  /** Resolves when the project is gone, and fails as soon as the person should be told more. */
  const finishing = new Map<string, Promise<void>>();
  const finishDeletion = (projectId: Uuid, epoch: Uuid): Promise<void> => {
    const key = `${epoch} ${projectId}`;
    const known = finishing.get(key);
    if (known) return known;
    const answer = Promise.withResolvers<undefined>();
    finishing.set(key, answer.promise);
    // Reported by whoever waits for it, and otherwise by `deletions`.
    answer.promise.catch(() => undefined);
    locks
      .request(`ai-hub-server-deletion-${projectId}`, { signal: closing.signal }, () =>
        deleteNoted(projectId, epoch, answer.reject),
      )
      .then(
        () => answer.resolve(undefined),
        (error: unknown) => answer.reject(error),
      )
      .finally(() => {
        slow.delete(projectId);
        finishing.delete(key);
        showDeletions();
      });
    return answer.promise;
  };

  const send = {
    start: (request: TaskRequest, estimateId: Uuid): Promise<Job> =>
      http.send('POST', request.mode === 'live' ? '/real/runs' : '/runs', {
        body: { request, estimateId, epoch: account.epoch },
        schema: JobSchema,
      }),
    cancel: (runId: Uuid): Promise<Job> =>
      http.send('POST', `/runs/${runId}/cancel`, { schema: JobSchema }),
  };

  /** Null if the numbers could not be read. Then the old ones stay on the screen. */
  const readStatement = async (): Promise<CreditStatement | null> => {
    try {
      const next = await options.withAccount(() =>
        http.send('GET', '/credits', { schema: CreditStatementSchema }),
      );
      if (isClosed()) return null;
      statement.set(next);
      local.refresh();
      return next;
    } catch {
      // The page shows that the connection is lost, or the sign-in.
      return null;
    }
  };
  const refreshCredits = async (): Promise<void> => {
    await readStatement();
  };
  const readBalance = async (): Promise<number | null> =>
    (await readStatement())?.balance.available ?? null;
  const creditsChanged = async (): Promise<void> => {
    options.tellTabs();
    await Promise.all([refreshCredits(), real.refresh()]);
  };

  /**
   * A run whose question is gone. Nobody can see its answer, so it should not go on. It is
   * forgotten only after the stop, so that a page that was closed too early stops it later.
   */
  const stopUnwanted = async (open: OpenRun, home: Home, attempts?: number): Promise<void> => {
    const { runId } = open;
    if (runId === null) return;
    try {
      await repeat(() => send.cancel(runId), attempts);
      await forget(open, home);
      if (open.request.isTemporary) await deleteContent(runId);
    } catch {
      // Tried again after the next start of the page. For a temporary run, the server has a limit.
    }
    await creditsChanged();
  };

  /**
   * Has the server delete the text of a temporary run that has ended. Never fails: if this does not
   * arrive, the server does it later by itself.
   */
  const deleteContent = async (runId: Uuid): Promise<boolean> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await ask(() => http.send('DELETE', `/runs/${runId}/content`));
        return true;
      } catch {
        // Also a refusal is tried again, because the run may need a moment to end.
        if (attempt >= START_ATTEMPTS || isClosed()) return false;
        await wait(delayBefore(attempt), closing.signal);
      }
    }
  };
  const forgetContent = async (run: Run): Promise<void> => {
    if (!run.isForgotten) run.isForgotten = await deleteContent(run.open.runId);
  };

  /**
   * Forgets the temporary chat at once, then stops its tasks and has their text deleted. Never
   * fails.
   */
  const endTemporaryChat = async (reason: 'deleted' | 'reset'): Promise<void> => {
    const { epoch: chatId, runs: open } = temporary.state();
    temporary.clear();
    for (const [key, start] of starts) {
      if (start.chatId !== chatId) continue;
      starts.delete(key);
      endedStarts.add(key);
    }
    const work: Promise<void>[] = [];
    for (const [id, run] of runs) {
      if (run.home.chatId !== chatId) continue;
      runs.delete(id);
      if (run.isFinished) work.push(forgetContent(run));
      else {
        finish(run, { kind: 'run.cancelled', payload: { reason } });
        work.push(stopUnwanted(run.open, run.home, START_ATTEMPTS));
      }
    }
    // Starts without an answer. The server may have them. One that is still being sent finds out
    // by itself that the chat has ended.
    for (const { request, runId } of open) {
      if (runId === null && !holds.has(request.clientRequestId)) work.push(stopLost(request));
    }
    await Promise.all(work);
  };
  const stopLost = async (request: TaskRequest): Promise<void> => {
    const job = await findRun(request, START_ATTEMPTS).catch(() => null);
    if (!job) return;
    await repeat(() => send.cancel(job.id), START_ATTEMPTS).catch(() => undefined);
    await deleteContent(job.id);
    await creditsChanged();
  };

  /** True for the one tab that follows this run. It stays so until `release` or the tab ends. */
  const holds = new Map<Uuid, () => void>();
  /** Locks that this tab has let go of, until the browser has done it. */
  const releases = new Map<Uuid, Promise<void>>();
  const hold = async (id: Uuid): Promise<boolean> => {
    // Otherwise the next try of the same request would meet the lock of the one before it.
    await releases.get(id);
    return new Promise((resolve, reject) => {
      const lock = locks.request(
        `ai-hub-server-run-${id}`,
        { ifAvailable: true },
        async (granted) => {
          if (!granted || isClosed()) {
            resolve(false);
            return;
          }
          const { promise, resolve: letGo } = Promise.withResolvers<undefined>();
          holds.set(id, () => {
            const done = lock.then(() => {
              if (releases.get(id) === done) releases.delete(id);
            });
            releases.set(id, done);
            letGo(undefined);
          });
          resolve(true);
          await promise;
        },
      );
      lock.catch(reject);
    });
  };
  const release = (id: Uuid): void => {
    holds.get(id)?.();
    holds.delete(id);
  };

  type EndingBody = Pick<
    Extract<RunEvent, { kind: 'run.cancelled' | 'run.failed' }>,
    'kind' | 'payload'
  >;
  const push = (run: Run, event: RunEvent): void => {
    run.events.push(event);
    // Another tab may have added the note or file a moment ago.
    if (event.kind === 'context.used') library.confirm();
    // A task can go on for minutes after its first file, for example while it waits for a decision.
    if (event.kind === 'artifact.ready') {
      const { id } = event.payload.artifact;
      if (library.get()?.artifacts.every((one) => one.id !== id)) void library.refresh();
    }
    if (isTerminalEvent(event)) {
      run.isFinished = true;
      release(run.open.request.clientRequestId);
      run.abort.abort();
      run.ended.resolve(undefined);
    }
    const { resolve } = run.changed;
    run.changed = Promise.withResolvers();
    resolve(undefined);
  };
  /** Ends a run for this browser, whatever the server says later. */
  const finish = (run: Run, body: EndingBody): void => {
    if (run.isFinished) return;
    const seq = run.events.length + 1;
    push(run, { ...body, runId: run.open.runId, seq, timestamp: timestamp() } as RunEvent);
  };

  /** Stores the answers and forgets the open run, in one write, before anybody sees the end. */
  const complete = async (run: Run, last: RunEvent): Promise<void> => {
    const { request } = run.open;
    if (run.events.some(({ kind }) => kind === 'artifact.ready')) {
      // A stored answer names its file only by its ID, so the library comes first. The other tabs
      // may still see the answer before the file (see `gone`).
      options.tellTabs();
      await library.refresh();
    } else if (last.kind === 'run.failed' && last.payload.error.code === 'QUOTA_EXCEEDED') {
      // Another browser may have filled the space.
      void library.refresh();
    }
    const record = recordRun(
      request,
      [...run.events, last],
      resolveResponseLanguage(request.prompt, request.language),
      newId,
    );
    const write = (): Promise<void> =>
      change(run.home, (state) =>
        withoutOpenRun(
          withUsedContext(
            withAnswers(state, placeOf(run), record, timestamp(), request.mode),
            run.open.runId,
            run.events,
          ),
          run.open,
        ),
      );
    try {
      // The first write may have been stored although it reported a failure. The run ID of the
      // answers shows whether it was.
      await write().catch((error: unknown) => {
        if (error instanceof AiHubError) throw error;
        return write();
      });
    } catch (error) {
      // After a reset, the new state has already ended this run. Otherwise the run stays open in
      // the store, and the next start of the page tries again.
      if (!isStateReset(error) && !hasEnded(run)) {
        run.storageError = error instanceof Error ? error : new Error('The answer is not stored');
      }
    }
    if (!hasEnded(run)) push(run, last);
    if (run.home.chatId !== undefined) void forgetContent(run);
    void creditsChanged();
  };

  /** Reads the events until the run has ended, over as many connections as it takes. */
  const follow = async (run: Run): Promise<void> => {
    const { runId } = run.open;
    const signal = AbortSignal.any([run.abort.signal, closing.signal]);
    for (let attempt = 1; !signal.aborted; attempt += 1) {
      try {
        await ask(async () => {
          for await (const event of http.events(runId, run.events.length, signal)) {
            if (signal.aborted) return;
            if (event.runId !== runId || event.seq > run.events.length + 1) {
              throw new NoAnswerError('The server left out an event');
            }
            if (event.seq <= run.events.length) continue;
            attempt = 1;
            if (isTerminalEvent(event)) {
              await complete(run, event);
              return;
            }
            push(run, event);
          }
        });
      } catch (error) {
        if (run.abort.signal.aborted || isClosed()) return;
        if (!isFault(error)) {
          // The server does not know this run, or somebody else is signed in now.
          await options.checkAccount();
          if (isClosed()) return;
          if (error instanceof AiHubError && error.data.details.reason === 'content_deleted') {
            // Nobody read this temporary run in time. What has arrived stays on the screen.
            const { data } = fail('SERVER_FAILED', 'The server has deleted the rest of the answer');
            await complete(run, {
              kind: 'run.failed',
              payload: { error: data },
              runId,
              seq: run.events.length + 1,
              timestamp: timestamp(),
            });
            return;
          }
          const failure = fail('SERVER_FAILED', 'The server does not know this run');
          finish(run, { kind: 'run.failed', payload: { error: failure.data } });
          await forget(run.open, run.home);
          return;
        }
      }
      if (!hasEnded(run)) await wait(delayBefore(attempt), signal);
    }
  };

  const track = (open: OpenRun & { readonly runId: Uuid }, home: Home): Run => {
    const run: Run = {
      open,
      home,
      events: [],
      abort: new AbortController(),
      isFinished: false,
      isForgotten: false,
      storageError: undefined,
      ended: Promise.withResolvers(),
      changed: Promise.withResolvers(),
    };
    runs.set(open.runId, run);
    void follow(run);
    return run;
  };

  /** The server has the run. Stores its question, and only then follows it. */
  const adopt = async (intent: OpenRun, { id: runId }: Job, home: Home): Promise<Run> => {
    let open = { ...intent, runId };
    const write = (): Promise<void> =>
      change(home, (state) => {
        const { request, questionId } = intent;
        requireStep(request, state);
        // A page that was opened later has never seen a run that is deleted.
        if (intent.isStep && !isOpenStep(state, request.clientRequestId)) {
          throw fail('JOB_CANCELLED', 'The workflow of this run was deleted');
        }
        // An earlier try was stored, but reported a failure.
        const stored = state.messages.find(({ id }) => id === questionId);
        if (stored) {
          open = { ...open, conversationId: stored.conversationId };
          return withOpenRun(state, open);
        }
        // Answers to an earlier question that has been deleted in the meantime.
        if (request.questionId) throw fail('JOB_CANCELLED', 'The question was deleted');
        // A conversation that is gone gets no successor with its ID, as in the demo.
        // Another task may have begun the temporary chat in the meantime.
        if (request.isTemporary) requireTemporaryContext(request, state, fail);
        const known = state.conversations.some(({ id }) => id === request.conversationId);
        const conversationId = known && request.conversationId ? request.conversationId : newId();
        open = { ...open, conversationId };
        const at = timestamp();
        const { draftEditId } = intent;
        return withOpenRun(
          withQuestion(state, { questionId, conversationId, request, draftEditId, at }),
          open,
        );
      });
    try {
      await write().catch((error: unknown) => {
        if (error instanceof AiHubError) throw error;
        return write();
      });
    } catch (error) {
      release(intent.request.clientRequestId);
      await stopUnwanted(open, home, START_ATTEMPTS);
      if (error instanceof AiHubError) throw error;
      throw new QuestionNotStoredError(runId);
    }
    return track(open, home);
  };

  const forget = (intent: OpenRun, home: Home): Promise<void> =>
    change(home, (state) => withoutOpenRun(state, intent)).catch(() => undefined);

  /**
   * Null if the server never got this task. It first looks for a run with this request ID. Only
   * without one does it look at the estimate, and there is none with a new ID. So this finds a run
   * but never starts one.
   */
  const findRun = (request: TaskRequest, attempts?: number): Promise<Job | null> =>
    repeat(
      () =>
        send.start(request, newId()).catch((error: unknown) => {
          // FORBIDDEN: the consent to notes and files has changed since this start.
          if (hasCode(error, 'INVALID_INPUT') || hasCode(error, 'FORBIDDEN')) return null;
          if (request.mode === 'live' && isRealRefusal(error)) return null;
          // This says nothing about the run.
          throw hasCode(error, 'RATE_LIMITED') ? new NoAnswerError('Too many requests') : error;
        }),
      attempts,
    );

  /**
   * Finds out what became of an open run that no tab follows. Undefined: another tab has it, or
   * it is over. Null: the server never got it.
   */
  const recover = async (
    { request: { clientRequestId } }: OpenRun,
    home: Home,
    attempts?: number,
  ): Promise<Run | null | undefined> => {
    if (!(await hold(clientRequestId))) return undefined;
    try {
      // The tab that had it may have finished it just now.
      await local.methods.loadState();
      const state = stateOf(home);
      const open = state?.runs.find((run) => run.request.clientRequestId === clientRequestId);
      if (!state || !open) {
        release(clientRequestId);
        return undefined;
      }
      const { runId } = open;
      if (runId !== null) {
        if (state.messages.some(({ id }) => id === open.questionId)) {
          return track({ ...open, runId }, home);
        }
        release(clientRequestId);
        void stopUnwanted(open, home);
        return undefined;
      }
      const job = await findRun(open.request, attempts);
      if (job) {
        return await adopt(open, job, home).catch((error: unknown) => {
          // Its workflow or its question is gone. The run is being stopped.
          if (hasCode(error, 'JOB_CANCELLED')) return undefined;
          throw error;
        });
      }
      await forget(open, home);
      release(clientRequestId);
      return null;
    } catch (error) {
      release(clientRequestId);
      throw error;
    }
  };

  const parseRequest = (input: TaskRequest): TaskRequest => {
    const parsed = TaskRequestSchema.safeParse(input);
    if (!parsed.success) throw fail('INVALID_INPUT', 'The task request is not valid');
    // Real money has functions of its own, so that nothing reaches it by mistake.
    if (parsed.data.mode !== 'mock') throw fail('MODE_DISABLED', 'Only mock mode exists here');
    return parsed.data;
  };
  const parseRealRequest = (input: TaskRequest): TaskRequest => {
    const parsed = LiveTaskRequestSchema.safeParse(input);
    if (!parsed.success) throw fail('INVALID_INPUT', 'The real question is not valid');
    // Nothing earlier is sent, so a real question never seems to answer an earlier message.
    if (parsed.data.conversationId !== undefined || parsed.data.questionId !== undefined) {
      throw fail('INVALID_INPUT', 'A real question begins a new conversation');
    }
    return parsed.data;
  };
  const requireContextOf = async (request: TaskRequest, epoch: Uuid): Promise<void> => {
    await library.ready;
    await enqueue(async () => {
      const state = await local.requireEpoch(epoch);
      requireStored(request, request.isTemporary ? temporary.state() : state);
    });
  };

  const toJob = (job: Job, { home: { epoch }, open: { conversationId } }: Run): Job => ({
    ...job,
    epoch,
    conversationId,
  });

  /** Both have the same effect every time. The page learns the rest from the events. */
  const setPaused = async (runId: Uuid, action: 'pause' | 'resume'): Promise<Job> => {
    const run = requireRun(runId);
    const send = () => http.send('POST', `/runs/${runId}/${action}`, { schema: JobSchema });
    return toJob(await told(repeat(send, START_ATTEMPTS)), run);
  };

  const begin = async (input: StartRunInput, request: TaskRequest, home: Home): Promise<Job> => {
    const { epoch, estimateId, draftEditId } = input;
    await library.ready;
    await enqueue(() => local.requireEpoch(epoch));
    const { clientRequestId } = request;
    const payload = idempotencyPayload(request);
    /** The server refuses a changed request too, but only after it was noted as an open run here. */
    const requireSame = ({ request: earlier }: OpenRun): void => {
      if (earlier.clientRequestId === clientRequestId && idempotencyPayload(earlier) !== payload) {
        throw changedRequest(fail);
      }
    };
    const noted = (): readonly OpenRun[] => [...(latest?.runs ?? []), ...temporary.state().runs];
    // This page has the run already, from an earlier start that could not tell its end.
    const known = [...runs.values()].find(
      (run) => run.home.epoch === epoch && run.open.request.clientRequestId === clientRequestId,
    );
    if (known) {
      requireSame(known.open);
      return toJob(await repeat(() => getJob(known.open.runId), START_ATTEMPTS), known);
    }
    noted().forEach(requireSame);
    // A start whose fate is unknown comes first. If the server has it and it was this same task,
    // the person has only pressed the button again. The same request also finds a run that began
    // before this page was loaded. What a workflow has sent is left to the tab that carries it on.
    const isEarlier = ({ request: { clientRequestId: id }, runId }: OpenRun): boolean =>
      id === clientRequestId || (runId === null && !(latest && isOpenStep(latest, id)));
    for (const open of stateOf(home)?.runs.filter(isEarlier) ?? []) {
      const run = await recover(open, home, START_ATTEMPTS);
      if (run && taskOf(open.request) === taskOf(request)) {
        return toJob(await repeat(() => getJob(run.open.runId), START_ATTEMPTS), run);
      }
    }

    const intent: OpenRun = {
      request,
      runId: null,
      // The same after a reload, so that a repeated request never adds a second question.
      questionId: request.questionId ?? clientRequestId,
      conversationId: request.conversationId ?? newId(),
      draftEditId,
    };
    // It may be free again in a moment, so nothing is known about the request itself.
    if (!(await hold(clientRequestId))) throw fail('INVALID_INPUT', 'This request is in use', true);
    try {
      // Nobody else can add an open run with this ID as long as this tab has the lock.
      await enqueue(() => local.requireEpoch(epoch));
      noted().forEach(requireSame);
      // The text of a normal question is stored before it is sent. If its ID belongs to a temporary
      // task, the server refuses it, and then nothing of it may ever have been in the browser. The
      // first of two browsers gets the ID, so both kinds have to reserve it.
      const kind = home.chatId === undefined ? 'normal' : 'temporary';
      const body = { clientRequestId, kind, epoch: account.epoch };
      await repeat(() => http.send('POST', '/requests', { body }), START_ATTEMPTS);
    } catch (error) {
      release(clientRequestId);
      throw error;
    }
    const faults: unknown[] = [];
    let job: Job;
    try {
      await change(home, (state) => {
        requireStep(request, state);
        requireStored(request, state);
        const isStep = isOpenStep(state, clientRequestId);
        return withOpenRun(state, isStep ? { ...intent, isStep } : intent);
      });
      job = await repeat(
        () =>
          send.start(request, estimateId).catch((error: unknown) => {
            if (isFault(error)) faults.push(error);
            throw error;
          }),
        START_ATTEMPTS,
      );
    } catch (error) {
      release(clientRequestId);
      // These are given before the server looks for an earlier run.
      const isOpen =
        isFault(error) ||
        (faults.length > 0 && (hasCode(error, 'RATE_LIMITED') || hasCode(error, 'NOT_SIGNED_IN')));
      if (!isOpen) await forget(intent, home);
      // Too few credits, a pause or another consent: the page was too old.
      void refreshCredits();
      if (usesLibrary(request)) void library.refresh();
      throw error;
    }
    const run = await adopt(intent, job, home);
    void creditsChanged();
    return toJob(job, run);
  };

  const getJob = (runId: Uuid): Promise<Job> =>
    http.send('GET', `/runs/${runId}`, { schema: JobSchema });

  /**
   * The final credits of a run, or null while nobody knows them. A run can be over for this page
   * before it is over on the server, and until then its reservation says nothing about its usage.
   */
  const readCredits = async (runId: Uuid): Promise<RunCredits | null> => {
    // In this order, because the server settles the credits together with the end of the run.
    const job = await ask(() => getJob(runId)).catch(() => null);
    if (!job || !isTerminalJobStatus(job.status)) return null;
    const entries = (await readStatement())?.entries.filter((entry) => entry.runId === runId);
    const amount = (type: 'reserve' | 'release' | 'settle'): number | undefined =>
      entries?.find((entry) => entry.type === type)?.amount;
    const reserved = amount('reserve');
    if (reserved === undefined) return null;
    const used = amount('settle');
    const released = amount('release');
    const isClosing = used !== undefined || released !== undefined;
    return { used: used ?? 0, released: released ?? 0, held: isClosing ? 0 : reserved };
  };

  const requireRun = (runId: Uuid): Run => {
    const run = runs.get(runId);
    if (!run) throw fail('INVALID_INPUT', 'Unknown run');
    return run;
  };

  const startOnce = async (input: StartRunInput, request: TaskRequest): Promise<Job> => {
    const payload = idempotencyPayload(request);
    const key = `${input.epoch} ${request.clientRequestId}`;
    if (endedStarts.has(key)) {
      throw fail('JOB_CANCELLED', 'The temporary chat of this request has ended');
    }
    const known = starts.get(key);
    if (known) {
      if (known.payload === payload) return known.job;
      throw changedRequest(fail);
    }
    const home = homeOf(request, input.epoch);
    const job = told(begin(input, request, home));
    starts.set(key, { payload, job, chatId: home.chatId });
    // A failed start can be tried again.
    job.catch(() => starts.delete(key));
    return job;
  };

  const real = createRealAnswers({
    http,
    account,
    once: (work) => told(ask(() => options.withAccount(work))),
    repeat: (work) => told(repeat(() => options.withAccount(work), START_ATTEMPTS)),
    prepare: async ({ request: input, epoch }) => {
      const request = parseRealRequest(input);
      await requireContextOf(request, epoch);
      return request;
    },
    start: async (input) => startOnce(input, parseRealRequest(input.request)),
  });

  let restoring: Promise<Restored> | undefined;
  const restore = async (): Promise<Restored> => {
    await local.methods.loadState();
    let run: RestoredRun | null = null;
    let hasLostStart = false;
    let hasLostReal = false;
    const { epoch, runs: found } = latest ?? { epoch: '', runs: [] };
    for (const open of found) {
      // The workflow sends it again itself.
      if (latest && isOpenStep(latest, open.request.clientRequestId)) continue;
      const recovered = await recover(open, { epoch, chatId: undefined });
      if (recovered === null) {
        // If the approval names somebody else by now, the server does not look for the run.
        if (open.request.mode === 'live') hasLostReal = true;
        else hasLostStart = true;
      }
      if (!recovered || run) continue;
      const job = await repeat(() => getJob(recovered.open.runId));
      const { questionId, request } = recovered.open;
      const { modelId, maxCharge } = request;
      const highest = maxCharge.kind === 'real' ? maxCharge.amountMicroIdr : null;
      run = { job: toJob(job, recovered), questionId, modelId, highest };
    }
    return { run, hasLostStart, hasLostReal };
  };

  void refreshCredits();
  void real.refresh();
  // The stored state comes first, so that one request also tells what was deleted meanwhile.
  void local.methods
    .loadState()
    .catch(() => undefined)
    .then(library.refresh);

  /**
   * Reads a file or its preview. As with the library, nobody else can sign in before the last byte
   * is here, and a closed workspace gets nothing.
   */
  const readContent = async <T>(
    path: string,
    accept: (bytes: Uint8Array<ArrayBuffer>) => T | Promise<T>,
  ): Promise<T> => {
    const load = async (): Promise<T> => accept(await http.bytes(path, closing.signal));
    try {
      const content = await told(repeat(() => options.withAccount(load), START_ATTEMPTS));
      if (!isClosed()) return content;
    } catch (error) {
      // Deleted in another browser.
      if (hasCode(error, 'INVALID_INPUT')) void library.refresh();
      if (!isClosed()) throw error;
    }
    throw fail('NOT_SIGNED_IN', 'The session has ended');
  };

  /** The file as the library describes it. Other bytes count as a lost answer. */
  const download = async <T extends StoredFile | Artifact>(
    kind: 'files' | 'artifacts',
    find: (current: Library) => T | undefined,
  ): Promise<readonly [T, Uint8Array<ArrayBuffer>]> => {
    await library.ready;
    const current = library.get();
    const file = current && find(current);
    if (!file) throw fail('INVALID_INPUT', 'Unknown file');
    const content = await readContent(`/${kind}/${file.id}/download`, async (bytes) => {
      if ((await sha256(bytes)) !== file.sha256) throw new NoAnswerError('These are other bytes');
      return bytes;
    });
    return [file, content];
  };

  const readPreview = (bytes: Uint8Array): ArtifactPreview => {
    try {
      return ArtifactPreviewSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
    } catch {
      throw new NoAnswerError('The server sent an unknown answer');
    }
  };

  const files: FileStore = {
    upload: async ({ id, projectId, name, bytes, memoryRevision, epoch }) => {
      const { files: stored } = await changeLibrary(
        epoch,
        'POST',
        `/projects/${projectId}/files`,
        { id, name, contentBase64: toBase64(bytes), memoryRevision },
        FILE_LIMIT_MS,
      );
      const file = stored.find((one) => one.id === id);
      if (!file) throw fail('SERVER_FAILED', 'The server did not store the file', true);
      return file;
    },
    delete: async ({ id, epoch }) => {
      await changeLibrary(epoch, 'DELETE', `/files/${id}`);
    },
    download: async (id) => {
      const [file, bytes] = await download('files', (all) =>
        all.files.find((one) => one.id === id),
      );
      return { file, bytes };
    },
    deleteArtifact: async ({ id, epoch }) => {
      await changeLibrary(epoch, 'DELETE', `/artifacts/${id}`);
    },
    downloadArtifact: async (id) => {
      const [artifact, bytes] = await download('artifacts', (all) =>
        all.artifacts.find((one) => one.id === id),
      );
      return { artifact, bytes };
    },
    previewArtifact: async (id) => {
      await library.ready;
      // Only an ID that the library has may become a part of an address.
      if (!library.get()?.artifacts.some((one) => one.id === id)) {
        throw fail('INVALID_INPUT', 'Unknown file');
      }
      return readContent(`/artifacts/${id}/preview`, readPreview);
    },
  };

  const administration =
    account.role === 'admin'
      ? createAdministration({
          http,
          once: (work) => told(ask(() => options.withAccount(work))),
          repeat: (work) => told(repeat(() => options.withAccount(work), START_ATTEMPTS)),
          onChanged: () => void creditsChanged(),
        })
      : undefined;

  return {
    mode: 'mock',
    account,
    files,
    administration,
    real,
    deletions,
    refreshLibrary: library.refresh,
    gone: { get: library.gone },
    space,
    statement,
    refreshCredits,
    readBalance,

    listModels: async () =>
      (await repeat(() => http.send('GET', '/models', { schema: ModelListSchema }))).models,

    suggestModel: (input) =>
      told(
        repeat(
          () =>
            http.send('POST', '/models/suggestion', { body: input, schema: ModelSuggestionSchema }),
          START_ATTEMPTS,
        ),
      ),

    estimate: async ({ request: input, epoch }) => {
      const request = parseRequest(input);
      await requireContextOf(request, epoch);
      const estimate = await told(
        repeat(
          () =>
            http.send('POST', '/estimates', {
              body: { request, epoch: account.epoch },
              schema: EstimateSchema,
            }),
          START_ATTEMPTS,
        ),
      ).catch((error: unknown) => {
        if (usesLibrary(request) && !isFault(error)) void library.refresh();
        throw error;
      });
      return { ...estimate, epoch };
    },

    startRun: async (input) => startOnce(input, parseRequest(input.request)),

    subscribe: async function* (runId, { afterSeq = 0, signal } = {}) {
      const run = requireRun(runId);
      const aborted = Promise.withResolvers<undefined>();
      const stop = (): void => aborted.resolve(undefined);
      const ends = signal ? AbortSignal.any([signal, closing.signal]) : closing.signal;
      ends.addEventListener('abort', stop, { once: true });
      if (ends.aborted) stop();
      try {
        for (let index = afterSeq; !ends.aborted;) {
          const event = run.events[index];
          if (event) {
            index += 1;
            yield event;
            if (!isTerminalEvent(event)) continue;
            if (run.storageError !== undefined) throw run.storageError;
            return;
          }
          if (run.isFinished) return;
          await Promise.race([run.changed.promise, aborted.promise]);
        }
      } finally {
        ends.removeEventListener('abort', stop);
      }
    },

    cancel: async (runId) => {
      const run = requireRun(runId);
      const job = await told(repeat(() => send.cancel(runId)));
      // The last event follows. It is shown once the partial answer is stored.
      const closed = Promise.withResolvers<undefined>();
      closing.signal.addEventListener('abort', () => closed.resolve(undefined), { once: true });
      await Promise.race([run.ended.promise, closed.promise]);
      if (run.storageError !== undefined) throw run.storageError;
      return toJob(job, run);
    },

    decideApproval: async ({ runId, toolCallId, decision }) => {
      const run = requireRun(runId);
      const body = { toolCallId, decision };
      const job = await told(
        repeat(
          () => http.send('POST', `/runs/${runId}/decision`, { body, schema: JobSchema }),
          START_ATTEMPTS,
        ),
      );
      return toJob(job, run);
    },

    pause: (runId) => setPaused(runId, 'pause'),
    resume: (runId) => setPaused(runId, 'resume'),

    getJob: async (runId) => {
      const run = requireRun(runId);
      return toJob(await told(repeat(() => getJob(runId), START_ATTEMPTS)), run);
    },

    ...local.methods,
    loadState: async () => {
      await library.ready;
      return shown((await local.methods.loadState()) as ServerState);
    },
    resetState: async () => {
      await library.ready;
      // A reset empties this browser. It does not take back a deletion on the server, also not one
      // that another tab has noted without this tab knowing. So only the record itself can tell.
      await enqueue(async () => {
        const fresh = { ...createEmptyState(newId), runs: [] };
        await store.update((current) => ({ ...fresh, deletions: deletionsIn(current) }));
        options.tabs?.post();
      }).catch(async (error: unknown) => {
        // If the database belongs to a newer page, reading it says so.
        await local.methods.loadState();
        throw error;
      });
      return shown((await local.methods.loadState()) as ServerState);
    },
    subscribeState: (listener) => {
      listeners.add(listener);
      const unsubscribe = local.methods.subscribeState({
        onState: (state) => {
          // A page without its projects would look as if they were lost.
          if (library.get()) listener.onState(shown(state as ServerState));
        },
        onError: listener.onError,
      });
      return () => {
        listeners.delete(listener);
        unsubscribe();
      };
    },

    createProject: async ({ id, title, epoch }) => {
      const { projects } = await changeLibrary(epoch, 'POST', '/projects', { id, title });
      const project = projects.find((one) => one.id === id);
      if (!project) throw fail('SERVER_FAILED', 'The server did not store the project', true);
      return project;
    },
    deleteProject: async ({ id, epoch }) => {
      refused.delete(id);
      await enqueue(() => commit(epoch, (state) => withDeletion(state, id)));
      await told(finishDeletion(id, epoch));
    },
    saveNote: async ({ id, projectId, text, memoryRevision, epoch }) => {
      await changeLibrary(epoch, 'PUT', `/projects/${projectId}/notes/${id}`, {
        text,
        memoryRevision: requireRevision(memoryRevision),
      });
    },
    deleteNote: async ({ id, epoch }) => {
      const note = library.get()?.notes.find((one) => one.id === id);
      // It is gone already, as the person wanted.
      if (!note) return;
      await changeLibrary(epoch, 'DELETE', `/projects/${note.projectId}/notes/${id}`);
    },
    setConsent: async (input) => {
      if (input.purpose !== 'project_memory') return local.methods.setConsent(input);
      const { granted, consentVersion, displayedLocale, epoch } = input;
      await changeLibrary(epoch, 'PUT', '/consents/project-memory', {
        granted,
        consentVersion,
        displayedLocale,
        memoryRevision: requireRevision(input.memoryRevision),
      });
    },

    workflows: createWorkflowStore(local),

    schedules: createScheduleStore(local),

    instructions: {
      save: async ({ id, title, text, isDefault, memoryRevision, epoch }) => {
        await changeLibrary(epoch, 'PUT', `/instructions/${id}`, {
          title,
          text,
          isDefault,
          memoryRevision: requireRevision(memoryRevision),
        });
      },
      delete: async ({ id, epoch }) => {
        // They are gone already, as the person wanted.
        if (!library.get()?.instructions.some((one) => one.id === id)) return;
        await changeLibrary(epoch, 'DELETE', `/instructions/${id}`);
      },
    },

    temporaryChat: {
      subscribe: temporary.subscribe,
      end: () => endTemporaryChat('deleted'),
    },

    ...createSampleFiles(fail),

    creditsOf: async (runId) => {
      for (let attempt = 1; !isClosed(); attempt += 1) {
        const credits = await readCredits(runId);
        if (credits || attempt >= START_ATTEMPTS) return credits;
        await wait(delayBefore(attempt), closing.signal);
      }
      return null;
    },

    restore: () => (restoring ??= told(restore())),

    settled: () => enqueue(async () => undefined),

    isOpen: () => !isClosed(),

    close: async () => {
      closing.abort();
      local.close();
      temporary.clear();
      for (const id of [...holds.keys()]) release(id);
      // What has begun may still be stored. Everything after it is refused.
      await enqueue(async () => undefined);
    },
  };
};
