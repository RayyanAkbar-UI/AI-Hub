import {
  simulatedCredits,
  type ErrorCode,
  type Locale,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import {
  createMemoryStateStore,
  type StateStore,
  type TabSignal,
} from '@ai-hub/mock-client/local-state';
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { redeemBody, taskRequest, type TestServer } from '../../../apps/api/test/support.ts';
import type { ServerClient } from '../src/client.ts';
import { createServerSession, type ServerSession, type SessionView } from '../src/session.ts';

/** `lost`: the request never arrives. `unanswered`: it does, but its answer is lost. */
type Trouble = 'lost' | 'unanswered';

interface Fault {
  readonly path: RegExp;
  readonly trouble: Trouble;
  remaining: number;
}

/** Signals between the tabs of one browser. Like a BroadcastChannel, never to the sender. */
const createBus = () => {
  const channels = new Map<string, Set<{ readonly owner: object; readonly call: () => void }>>();
  return (name: string): TabSignal => {
    const owner = {};
    const members = channels.get(name) ?? new Set();
    channels.set(name, members);
    return {
      post: () => {
        for (const member of [...members]) if (member.owner !== owner) queueMicrotask(member.call);
      },
      subscribe: (call) => {
        const member = { owner, call };
        members.add(member);
        return () => members.delete(member);
      },
    };
  };
};

export interface Tab {
  readonly session: ServerSession;
  readonly view: () => SessionView;
  readonly client: () => ServerClient;
}

let profiles = 0;

/**
 * One browser with its cookies, storage, locks and tabs, against a real server. Its network can
 * lose requests, answers and event streams.
 */
export const createProfile = (server: TestServer) => {
  profiles += 1;
  const prefix = `profile-${profiles}-`;
  const network = server.browser();
  const faults: Fault[] = [];
  const cuts: number[] = [];
  const requests: {
    readonly method: string;
    readonly path: string;
    readonly after: string | null;
  }[] = [];
  const stores = new Map<Uuid, StateStore>();
  const storage = new Map<string, string>();
  /** Everything that any tab ever wrote into this browser. */
  const written: string[] = [];
  const signalFor = createBus();
  const brokenStores = new Set<'read' | 'update'>();
  /** `lose`: it stores nothing and does not say so. */
  const brokenStorage = new Set<'read' | 'write' | 'lose' | 'remove'>();
  /** Accounts whose data this browser fails to delete. */
  const stuckStores = new Set<Uuid>();
  const tabs: Tab[] = [];
  /** How far the clock of this computer is ahead of the server's. */
  const clock = { aheadMs: 0 };
  let onDelete: ((epoch: Uuid) => void) | undefined;
  let requested: { readonly path: RegExp; readonly call: () => void } | undefined;
  let answered: typeof requested;
  let held: { readonly path: RegExp; readonly until: Promise<void> } | undefined;
  let refusal: { readonly path: RegExp; readonly answer: () => Response } | undefined;

  /** Ends the stream after some events, as a lost connection does. */
  const cut = (response: Response, events: number): Response => {
    let seen = 0;
    const text = new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, controller) => {
        const blocks = new TextDecoder().decode(chunk).split(/(?<=\n\n)/);
        for (const block of blocks) {
          if (seen >= events) {
            controller.terminate();
            return;
          }
          controller.enqueue(new TextEncoder().encode(block));
          if (block.includes('data:')) seen += 1;
        }
      },
    });
    return new Response(response.body?.pipeThrough(text), response);
  };

  const fakeFetch = (async (url: string, init: RequestInit = {}) => {
    const path = url.replace('/api/v1', '');
    const method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    requests.push({ method, path, after: headers.get('last-event-id') });
    const fault = faults.find(
      ({ path: pattern, remaining }) => remaining > 0 && pattern.test(`${method} ${path}`),
    );
    if (fault) fault.remaining -= 1;
    if (requested?.path.test(`${method} ${path}`)) {
      requested.call();
      requested = undefined;
    }
    if (fault?.trouble === 'lost') throw new TypeError('Failed to fetch');
    if (refusal?.path.test(`${method} ${path}`)) {
      const { answer } = refusal;
      refusal = undefined;
      return answer();
    }
    if (network.cookie) headers.set('cookie', network.cookie);
    if (method !== 'GET') headers.set('origin', network.origin);
    const response = await fetch(`${network.origin}${url}`, { ...init, headers });
    const cookies = response.headers.getSetCookie();
    if (cookies.length > 0) {
      const kept = cookies.filter((line) => !/max-age=0/i.test(line));
      network.cookie = kept.map((line) => line.split(';')[0]).join('; ');
    }
    if (answered?.path.test(`${method} ${path}`)) answered.call();
    if (held?.path.test(`${method} ${path}`)) {
      // Complete, but late. It arrives even if the page has given up the request.
      const late = new Response(await response.arrayBuffer(), response);
      await held.until;
      return late;
    }
    if (fault) {
      await response.body?.cancel();
      throw new TypeError('Failed to fetch');
    }
    const events = path.endsWith('/events') ? cuts.shift() : undefined;
    return events === undefined ? response : cut(response, events);
  }) as typeof fetch;

  const openStore = async (epoch: Uuid, onMissing: () => void) => {
    const saved = stores.get(epoch) ?? createMemoryStateStore();
    stores.set(epoch, saved);
    const requireData = (): void => {
      if (stores.get(epoch) === saved) return;
      onMissing();
      throw new Error('The data is gone');
    };
    const fails = (kind: 'read' | 'update'): void => {
      if (brokenStores.has(kind)) throw new Error('The disk is full');
    };
    const store: StateStore = {
      read: async () => {
        fails('read');
        requireData();
        return saved.read();
      },
      update: async (change) => {
        fails('update');
        requireData();
        await saved.update((current) => {
          const next = change(current);
          written.push(JSON.stringify(next));
          return next;
        });
      },
    };
    return { store, tabs: signalFor(`state-${epoch}`) };
  };

  const refuse = (kind: 'read' | 'write' | 'remove'): void => {
    if (brokenStorage.has(kind)) throw new Error('The storage is blocked');
  };

  /**
   * `isDeaf`: it hears nothing of the other tabs, as if they were frozen. `through`: what the
   * requests of this tab alone pass on their way.
   */
  const openTab = async ({
    isDeaf = false,
    through = (send: typeof fetch): typeof fetch => send,
  } = {}): Promise<Tab> => {
    const session = createServerSession({
      fetch: through(fakeFetch),
      locks: {
        request: (name: string, ...rest: [never]) =>
          navigator.locks.request(prefix + name, ...rest),
      },
      openStore,
      leaveLimitMs: 500,
      deleteStore: async (epoch) => {
        onDelete?.(epoch);
        if (stuckStores.has(epoch)) throw new Error('The disk is full');
        stores.delete(epoch);
      },
      tabs: isDeaf
        ? { post: () => undefined, subscribe: () => () => undefined }
        : signalFor('session'),
      storage: {
        getItem: (key) => {
          refuse('read');
          return storage.get(key) ?? null;
        },
        setItem: (key, value) => {
          refuse('write');
          if (brokenStorage.has('lose')) return;
          storage.set(key, value);
          written.push(`${key} ${value}`);
        },
        removeItem: (key) => {
          refuse('remove');
          storage.delete(key);
        },
        keys: () => {
          refuse('read');
          return [...storage.keys()];
        },
      },
      now: () => new Date(Date.now() + clock.aheadMs),
      // Faults are repeated at once, but the limit for a silent server is not reached.
      wait: (milliseconds, signal) =>
        new Promise((resolve) => {
          const timer = setTimeout(resolve, milliseconds > 10_000 ? milliseconds : 5);
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve();
          });
        }),
    });
    const tab: Tab = {
      session,
      view: session.view.get,
      client: () => {
        const view = session.view.get();
        if (view.status !== 'signed_in') throw new Error(`The tab is ${view.status}`);
        return view.client;
      },
    };
    tabs.push(tab);
    session.start();
    await expect.poll(() => tab.view().status).not.toBe('loading');
    return tab;
  };

  return {
    openTab,
    network,
    requests,
    storage,
    written,
    stores,
    brokenStores,
    stuckStores,
    brokenStorage,
    clock,
    fail: (path: RegExp, trouble: Trouble, times = 1): void => {
      faults.push({ path, trouble, remaining: times });
    },
    repair: (): void => {
      faults.length = 0;
      brokenStores.clear();
      stuckStores.clear();
      brokenStorage.clear();
    },
    /** The next such request does not reach the server, and is refused in its name. */
    refuseNext: (path: RegExp, code: ErrorCode, status: number): void => {
      const body = {
        code,
        humanMessage: 'Refused by the test',
        requestId: randomUUID(),
        retryable: false,
        details: {},
      };
      refusal = { path, answer: () => Response.json(body, { status }) };
    },
    /** Calls back once when the page sends such a request, before the server gets it. */
    onRequest: (path: RegExp, call: () => void): void => {
      requested = { path, call };
    },
    /** Calls back between an answer of the server and the page. */
    onAnswer: (path: RegExp, call: () => void): void => {
      answered = { path, call };
    },
    /** Answers to such requests wait on their way until the returned function is called. */
    hold: (path: RegExp): (() => void) => {
      const { promise, resolve } = Promise.withResolvers<undefined>();
      held = { path, until: promise.then(() => undefined) };
      return () => {
        held = undefined;
        resolve(undefined);
      };
    },
    /** Calls back every time the browser is about to delete the data of an account. */
    onDeleteStore: (call: (epoch: Uuid) => void): void => {
      onDelete = call;
    },
    /** The next event streams end after this many events each. */
    cutStreams: (...events: number[]): void => {
      cuts.push(...events);
    },
    /** As if the browser was closed: nothing is said to the server. */
    closeTab: (tab: Tab): Promise<void> => tab.session.close(),
    close: () => Promise.all(tabs.map(({ session }) => session.close())),
  };
};
export type Profile = ReturnType<typeof createProfile>;

export const newPerson = async (server: TestServer, credits = 100) => {
  // Also resets the limits for sign-ins, which one computer reaches after ten invites.
  await server.addPerson(0);
  const { invite } = await server.invite(credits);
  return { ...redeemBody(invite), displayedLocale: 'id' as Locale };
};

export const task = (prompt: string, changes: Partial<TaskRequest> = {}): TaskRequest =>
  taskRequest(prompt, {
    modelId: 'mock-model-a',
    maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(100) },
    ...changes,
  });

/** Estimates and starts a task, as the interface does. */
export const begin = async (client: ServerClient, request: TaskRequest) => {
  const { epoch, draft } = await client.loadState();
  const { estimateId } = await client.estimate({ request, epoch });
  return client.startRun({ request, estimateId, epoch, draftEditId: draft.editId });
};

export const collect = async (client: ServerClient, runId: Uuid): Promise<RunEvent[]> => {
  const events: RunEvent[] = [];
  for await (const event of client.subscribe(runId)) events.push(event);
  return events;
};

export const textIn = (events: readonly RunEvent[]): string =>
  events.map((event) => (event.kind === 'text.delta' ? event.payload.text : '')).join('');
