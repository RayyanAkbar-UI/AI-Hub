import {
  CreditStatementSchema,
  ErrorSchema,
  JobSchema,
  RunEventSchema,
  type AccountExport,
  type Job,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { createBrowserWorker } from '@ai-hub/agent';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEngine } from '../src/engine.ts';
import {
  createFakeBrowser,
  createTestServer,
  SCREENSHOT,
  start,
  taskRequest,
  type Person,
  type TestServer,
} from './support.ts';

const agent = (prompt = 'Daftarkan saya', changes: Partial<TaskRequest> = {}): TaskRequest =>
  taskRequest(prompt, {
    modelId: 'mock-model-a',
    taskType: 'agent',
    toolPolicy: { allowedCapabilities: ['computer'], requireApproval: true },
    ...changes,
  });
const research = (): TaskRequest =>
  taskRequest('Rangkum kebiasaan warga', {
    modelId: 'mock-model-a',
    taskType: 'research',
    toolPolicy: { allowedCapabilities: ['search'], requireApproval: true },
  });

const REFUSED = [409, 'INVALID_INPUT'];
const refusalOf = async (response: Response) => [
  response.status,
  ErrorSchema.parse(await response.json()).code,
];
const jobOf = async (person: Person, id: Uuid): Promise<Job> =>
  JobSchema.parse(await person.json('GET', `/runs/${id}`));
const balanceOf = async (person: Person) =>
  CreditStatementSchema.parse(await person.json('GET', '/credits')).balance;
const storedEvents = async (person: Person, id: Uuid): Promise<readonly RunEvent[]> => {
  const { runs } = await person.json<AccountExport>('GET', '/me/data');
  return runs.find(({ job }) => job.id === id)?.events ?? [];
};
const kindsOf = (events: readonly RunEvent[]) => events.map(({ kind }) => kind);
const outcomesOf = (events: readonly RunEvent[]) =>
  events.flatMap(({ kind, payload }) => (kind === 'browser.step' ? [payload.step.outcome] : []));
const pause = (person: Person, id: Uuid) => person.send('POST', `/runs/${id}/pause`);
const resume = (person: Person, id: Uuid) => person.send('POST', `/runs/${id}/resume`);
const untilStatus = (person: Person, id: Uuid, status: Job['status']) =>
  expect.poll(async () => (await jobOf(person, id)).status).toBe(status);
const decide = async (person: Person, id: Uuid, decision: 'approve' | 'deny') => {
  // The run waits first, and its question is stored right after that.
  await expect
    .poll(async () => kindsOf(await storedEvents(person, id)))
    .toContain('tool.approval_required');
  const asked = (await storedEvents(person, id)).find(
    (event) => event.kind === 'tool.approval_required',
  );
  const response = await person.send('POST', `/runs/${id}/decision`, {
    toolCallId: asked?.payload.toolCallId,
    decision,
  });
  expect(response.status).toBe(200);
};

/** The fake browser waits at an action until the test lets it go on. */
const createGate = () => {
  let gate: { at: string; reached: () => void; open: Promise<undefined> } | undefined;
  return {
    browser: createFakeBrowser(async (type) => {
      if (gate?.at !== type) return undefined;
      const { reached, open } = gate;
      gate = undefined;
      reached();
      await open;
      return undefined;
    }),
    holdAt: (at: string) => {
      const reached = Promise.withResolvers<undefined>();
      const open = Promise.withResolvers<undefined>();
      gate = { at, reached: () => reached.resolve(undefined), open: open.promise };
      return { reached: reached.promise, release: () => open.resolve(undefined) };
    },
  };
};

describe.skipIf(!canRunPostgres)('a browser task on the server', () => {
  const { browser, holdAt } = createGate();
  let server: TestServer;
  beforeAll(async () => {
    server = await createTestServer({ engine: createEngine({ pauseMs: 1, browser }) });
  }, 60_000);
  afterEach(() => {
    browser.calls.length = 0;
  });
  afterAll(() => server.stop());

  /** A task that is held in the middle of an action. */
  const held = async (at = 'read') => {
    const person = await server.addPerson(100);
    const gate = holdAt(at);
    const { id } = await start(person, agent());
    await gate.reached;
    return { person, id, release: gate.release };
  };
  /** Asks for a pause, lets the current action end, and waits until the task stands still. */
  const paused = async (at?: string) => {
    const { person, id, release } = await held(at);
    const answer = pause(person, id);
    // The pause has to be asked for before the action ends.
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    const response = await answer;
    expect(response.status).toBe(200);
    expect(JobSchema.parse(await response.json()).status).toBe('paused');
    return { person, id };
  };

  it('stores its steps, and its screenshots as files of the person', async () => {
    const person = await server.addPerson(100);
    const { id } = await start(person, agent());
    await decide(person, id, 'approve');
    const events = await person.events(id);
    for (const event of events) RunEventSchema.parse(event);
    expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
    expect(outcomesOf(events)).toEqual(Array(9).fill('done'));
    expect(browser.calls.filter((call) => call === 'send')).toHaveLength(1);
    expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 10 });

    const files = events.flatMap(({ kind, payload }) =>
      kind === 'artifact.ready' ? [payload.artifact] : [],
    );
    expect(files.map(({ displayName }) => displayName)).toEqual([
      'tangkapan-layar-1.png',
      'tangkapan-layar-2.png',
    ]);
    const [first] = files;
    const path = `/artifacts/${first?.id}`;
    const download = await person.send('GET', `${path}/download`);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(new Uint8Array(SCREENSHOT));
    const other = await server.addPerson();
    expect((await other.send('GET', `${path}/download`)).status).toBe(404);
    const { epoch } = person.account;
    expect((await person.send('DELETE', path, { epoch })).status).toBeLessThan(300);
    expect((await person.send('GET', `${path}/download`)).status).toBe(404);
  });

  it('sends nothing after a denial, and still has its report and its price', async () => {
    const person = await server.addPerson(100);
    const { id } = await start(person, agent());
    await decide(person, id, 'deny');
    const events = await person.events(id);
    expect(outcomesOf(events).slice(6)).toEqual(['denied', 'skipped', 'skipped']);
    expect(events.at(-1)?.kind).toBe('run.completed');
    expect(browser.calls).not.toContain('send');
  });

  it('keeps finished screenshots after a stop, and costs nothing', async () => {
    const person = await server.addPerson(100);
    const { id } = await start(person, agent());
    await untilStatus(person, id, 'waiting_approval');
    await person.send('POST', `/runs/${id}/cancel`);
    expect((await jobOf(person, id)).status).toBe('cancelled');
    expect(await server.count('artifacts', person)).toBe(1);
    expect(browser.calls).not.toContain('send');
    expect(browser.calls.at(-1)).toBe('close');
    expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 0 });
  });

  describe('a pause', () => {
    it('begins before the next action, and the task goes on where it was', async () => {
      const { person, id } = await paused();
      const calls = [...browser.calls];
      expect(calls.at(-1)).toBe('read');
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(browser.calls).toEqual(calls);
      expect((await balanceOf(person)).reserved).toBeGreaterThan(0);
      expect(await server.count('reservations', person)).toBe(1);

      // Again changes nothing.
      expect((await pause(person, id)).status).toBe(200);
      expect((await resume(person, id)).status).toBe(200);
      expect((await resume(person, id)).status).toBe(200);
      await decide(person, id, 'approve');
      const events = await person.events(id);
      expect(kindsOf(events).filter((kind) => kind === 'run.paused')).toHaveLength(1);
      expect(kindsOf(events).filter((kind) => kind === 'run.resumed')).toHaveLength(1);
      expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
      expect(outcomesOf(events)).toEqual(Array(9).fill('done'));
      expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 10 });
    });

    it('can happen more than once in a task', async () => {
      const { person, id } = await paused('open');
      const gate = holdAt('fill');
      await resume(person, id);
      await gate.reached;
      const again = pause(person, id);
      await new Promise((resolve) => setTimeout(resolve, 100));
      gate.release();
      expect((await again).status).toBe(200);
      await resume(person, id);
      await decide(person, id, 'approve');
      const kinds = kindsOf(await person.events(id));
      expect(kinds.filter((kind) => kind === 'run.paused')).toHaveLength(2);
      expect(kinds.at(-1)).toBe('run.completed');
    });

    it('is not possible while the task waits for an approval, or after its end', async () => {
      const person = await server.addPerson(100);
      const { id } = await start(person, agent());
      await untilStatus(person, id, 'waiting_approval');
      expect(await refusalOf(await pause(person, id))).toEqual(REFUSED);
      await decide(person, id, 'approve');
      const events = await person.events(id);
      expect(await refusalOf(await pause(person, id))).toEqual(REFUSED);
      expect(await refusalOf(await resume(person, id))).toEqual(REFUSED);
      expect(await person.events(id)).toEqual(events);
    });

    it.each([
      ['taken back', [pause, resume]],
      ['asked for after a refused end', [resume, pause]],
    ] as const)('that was %s before the form does not hold the task', async (_name, asked) => {
      const { person, id, release } = await held('screenshot');
      const answers = asked.map((ask) => ask(person, id));
      // The two can arrive in the other order. Then the pause only answers once the action ends.
      await answers[asked.indexOf(resume)];
      release();
      await Promise.all(answers);
      // Whichever came last, the task neither hangs nor loses its approval.
      const { status } = await jobOf(person, id);
      if (status === 'paused') await resume(person, id);
      await decide(person, id, 'deny');
      expect((await person.events(id)).at(-1)?.kind).toBe('run.completed');
    });

    it('ends with a stop, and nothing else happens', async () => {
      const { person, id } = await paused();
      const calls = [...browser.calls];
      expect((await person.send('POST', `/runs/${id}/cancel`)).status).toBe(200);
      const events = await person.events(id);
      expect(events.at(-1)).toMatchObject({ kind: 'run.cancelled', payload: { reason: 'user' } });
      expect(browser.calls).toEqual([...calls, 'close']);
      expect(await refusalOf(await resume(person, id))).toEqual(REFUSED);
      expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 0 });
    });

    it('cannot be begun or ended by somebody else', async () => {
      const { person, id } = await paused();
      const stranger = await server.addPerson();
      expect((await resume(stranger, id)).status).toBe(404);
      expect((await pause(stranger, id)).status).toBe(404);
      expect((await jobOf(person, id)).status).toBe('paused');
      await person.send('POST', `/runs/${id}/cancel`);
    });

    it('is refused for other tasks', async () => {
      const person = await server.addPerson(100);
      const { id } = await start(person, taskRequest('Halo', { modelId: 'mock-model-a' }));
      expect(await refusalOf(await pause(person, id))).toEqual(REFUSED);
      expect(kindsOf(await person.events(id))).not.toContain('run.paused');
    });

    it.each(['before', 'after'] as const)(
      'whose answer from the database is lost (%s the commit) does not leave the task hanging',
      async (moment) => {
        const { person, id, release } = await held();
        server.breakNextCommit('run.paused', moment);
        const answer = pause(person, id);
        await new Promise((resolve) => setTimeout(resolve, 100));
        release();
        expect((await answer).status).toBe(500);
        await decide(person, id, 'approve');
        const events = await person.events(id);
        expect(events.at(-1)?.kind).toBe('run.completed');
        expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
        const count = (kind: RunEvent['kind']) =>
          kindsOf(events).filter((found) => found === kind).length;
        expect(count('run.paused')).toBe(count('run.resumed'));
      },
    );

    it.each(['before', 'after'] as const)(
      'is ended also if the answer from the database is lost (%s the commit)',
      async (moment) => {
        const { person, id } = await paused();
        server.breakNextCommit('run.resumed', moment);
        expect((await resume(person, id)).status).toBe(200);
        await decide(person, id, 'approve');
        const kinds = kindsOf(await person.events(id));
        expect(kinds.filter((kind) => kind === 'run.resumed')).toHaveLength(1);
        expect(kinds.at(-1)).toBe('run.completed');
      },
    );

    describe('that is ended while it is still being stored', () => {
      const wait = (milliseconds: number) =>
        new Promise((resolve) => setTimeout(resolve, milliseconds));
      /** The pause is stored, and the server learns that only 300 ms after `meanwhile` began. */
      const raced = async (meanwhile: (person: Person, id: Uuid) => Promise<Response>[]) => {
        const { person, id, release } = await held();
        let answers: Promise<Response>[] = [];
        server.breakNextCommit('run.paused', 'held', async () => {
          answers = meanwhile(person, id);
          await wait(300);
        });
        const paused = pause(person, id);
        await wait(100);
        release();
        expect((await paused).status).toBe(200);
        const statuses = (await Promise.all(answers)).map(({ status }) => status);
        return { person, id, statuses };
      };
      const expectOneOf = (events: readonly RunEvent[]) => {
        expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
        const pauses = kindsOf(events).filter((kind) => /^run\.(?:paused|resumed)$/.test(kind));
        expect(pauses).toEqual(['run.paused', 'run.resumed']);
        expect(kindsOf(events).filter((kind) => kind === 'tool.approval_required')).toHaveLength(1);
        expect(events.at(-1)?.kind).toBe('run.completed');
      };

      it('goes on at once', async () => {
        const { person, id, statuses } = await raced((...run) => [resume(...run)]);
        expect(statuses).toEqual([200]);
        // Waits for one second at most, and not for the end of the pause.
        await decide(person, id, 'approve');
        expectOneOf(await person.events(id));
        expect(browser.calls.filter((call) => call === 'send')).toHaveLength(1);
      });

      it('goes on once, also if two tabs ask for it', async () => {
        const { person, id, statuses } = await raced((...run) => [resume(...run), resume(...run)]);
        expect(statuses).toEqual([200, 200]);
        await decide(person, id, 'approve');
        expectOneOf(await person.events(id));
        expect(browser.calls.filter((call) => call === 'send')).toHaveLength(1);
      });

      it('does not begin at all if the person was faster', async () => {
        const { person, id, release } = await held();
        const paused = pause(person, id);
        await wait(100);
        expect((await resume(person, id)).status).toBe(200);
        expect(await refusalOf(await paused)).toEqual(REFUSED);
        release();
        await decide(person, id, 'approve');
        const events = await person.events(id);
        expect(kindsOf(events)).not.toContain('run.paused');
        expect(events.at(-1)?.kind).toBe('run.completed');
      });

      it('leaves the next pause alone if the end of the first one is told twice', async () => {
        const { person, id } = await paused();
        const gate = holdAt('fill');
        let late: Promise<Response> | undefined;
        server.breakNextCommit('run.resumed', 'held', async () => {
          late = resume(person, id);
          await wait(200);
        });
        expect((await resume(person, id)).status).toBe(200);
        await gate.reached;
        const second = pause(person, id);
        // The pause has to arrive before the step ends, or the task already waits for an answer.
        await wait(100);
        gate.release();
        expect((await second).status).toBe(200);
        expect((await late)?.status).toBe(200);
        const calls = [...browser.calls];
        await wait(300);
        expect((await jobOf(person, id)).status).toBe('paused');
        expect(browser.calls).toEqual(calls);
        await resume(person, id);
        await decide(person, id, 'deny');
        expect((await person.events(id)).at(-1)?.kind).toBe('run.completed');
      });
    });

    it('ends the task when the server is shut down', async () => {
      const { person, id } = await paused();
      await server.restart();
      expect((await jobOf(person, id)).status).toBe('failed');
      expect(browser.calls.at(-1)).toBe('close');
      expect(await refusalOf(await resume(person, id))).toEqual(REFUSED);
      expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 0 });
    });
  });

  it('ends a paused task after a crash, once, and keeps its credits held', async () => {
    const person = await server.addPerson(100);
    let id: Uuid = '';
    await server.crashDuring(async () => {
      ({ id } = await start(person, agent()));
      expect((await pause(person, id)).status).toBe(200);
    }, 'engine');
    expect(await jobOf(person, id)).toMatchObject({
      status: 'failed',
      error: { code: 'UNKNOWN_USAGE' },
    });
    const kinds = kindsOf(await person.events(id));
    expect(kinds.slice(-2)).toEqual(['run.paused', 'run.failed']);
    expect(await refusalOf(await resume(person, id))).toEqual(REFUSED);
    // As for every open task (ADR-013): nobody can say any more what was used.
    expect((await balanceOf(person)).reserved).toBeGreaterThan(0);
  }, 30_000);

  it('can pause research as well', async () => {
    // Simulated research has pauses of its own, so there is time to ask.
    const slow = await createTestServer({ engine: createEngine({ pauseMs: 100 }) });
    try {
      const person = await slow.addPerson(100);
      const { id } = await start(person, research());
      expect((await pause(person, id)).status).toBe(200);
      expect((await jobOf(person, id)).status).toBe('paused');
      expect((await resume(person, id)).status).toBe(200);
      const events = await person.events(id);
      expect(kindsOf(events)).toContain('run.paused');
      expect(events.at(-1)?.kind).toBe('run.completed');
    } finally {
      await slow.stop();
    }
  }, 60_000);
});

describe.skipIf(!canRunPostgres)('a pause that nobody ends', () => {
  const browser = createFakeBrowser();
  let server: TestServer;
  beforeAll(async () => {
    server = await createTestServer({
      engine: createEngine({ pauseMs: 100, browser }),
      pauseSeconds: 1,
    });
  }, 60_000);
  afterAll(() => server.stop());

  it('ends the task as out of time, and it costs nothing', async () => {
    const person = await server.addPerson(100);
    const { id } = await start(person, agent());
    expect((await pause(person, id)).status).toBe(200);
    const events = await person.events(id);
    expect(events.at(-1)).toMatchObject({ kind: 'run.cancelled', payload: { reason: 'timeout' } });
    expect(kindsOf(events)).not.toContain('run.resumed');
    expect(await refusalOf(await resume(person, id))).toEqual(REFUSED);
    expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 0 });
  });

  // The statement of the expiry sets this, and that of a stop by the person, which these do not do.
  it.each(['before', 'after'] as const)(
    'ends as out of time and not as stopped if the answer from the database is lost (%s the commit)',
    async (moment) => {
      const person = await server.addPerson(100);
      const { id } = await start(person, agent());
      expect((await pause(person, id)).status).toBe(200);
      server.breakNextCommit('cancel_requested = true', moment);
      const events = await person.events(id);
      expect(events.at(-1)).toMatchObject({
        kind: 'run.cancelled',
        payload: { reason: 'timeout' },
      });
      expect(kindsOf(events).filter((kind) => kind === 'run.cancelled')).toHaveLength(1);
      expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 0 });
    },
  );

  it('ends as stopped if the person stops it before its time', async () => {
    const person = await server.addPerson(100);
    const { id } = await start(person, agent());
    expect((await pause(person, id)).status).toBe(200);
    expect((await person.send('POST', `/runs/${id}/cancel`)).status).toBe(200);
    const events = await person.events(id);
    expect(events.at(-1)).toMatchObject({ kind: 'run.cancelled', payload: { reason: 'user' } });
  });

  it.each(['held', 'after'] as const)(
    'ends as out of time if the person stops it before the server hears of that (%s)',
    async (moment) => {
      const person = await server.addPerson(100);
      const { id } = await start(person, agent());
      expect((await pause(person, id)).status).toBe(200);
      const { promise: stop, resolve } = Promise.withResolvers<Response>();
      server.breakNextCommit('pause_expired = true', moment, async () => {
        const response = await person.send('POST', `/runs/${id}/cancel`);
        resolve(response);
      });
      expect((await stop).status).toBe(200);
      const events = await person.events(id);
      expect(events.at(-1)).toMatchObject({
        kind: 'run.cancelled',
        payload: { reason: 'timeout' },
      });
      expect(kindsOf(events).filter((kind) => kind === 'run.cancelled')).toHaveLength(1);
      expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 0 });
    },
  );

  it('ends as stopped if its time is over before the server hears of the stop', async () => {
    const person = await server.addPerson(100);
    const { id } = await start(person, agent());
    expect((await pause(person, id)).status).toBe(200);
    server.breakNextCommit(
      'finished_at IS NULL AND NOT cancel_requested',
      'held',
      () => new Promise((resolve) => setTimeout(resolve, 1_500)),
    );
    expect((await person.send('POST', `/runs/${id}/cancel`)).status).toBe(200);
    const events = await person.events(id);
    expect(events.at(-1)).toMatchObject({ kind: 'run.cancelled', payload: { reason: 'user' } });
    expect(kindsOf(events).filter((kind) => kind === 'run.cancelled')).toHaveLength(1);
  });

  it('has a time of its own, which the pause before it does not end', async () => {
    const person = await server.addPerson(100);
    const { id } = await start(person, agent());
    expect((await pause(person, id)).status).toBe(200);
    const first = (await storedEvents(person, id)).find(({ kind }) => kind === 'run.paused');
    const expiresAt = first?.kind === 'run.paused' ? Date.parse(first.payload.expiresAt) : 0;
    // Stored just in time, but the server hears of it only after the time is over.
    await new Promise((resolve) => setTimeout(resolve, expiresAt - 250 - Date.now()));
    server.breakNextCommit(
      'run.resumed',
      'held',
      () => new Promise((resolve) => setTimeout(resolve, 400)),
    );
    expect((await resume(person, id)).status).toBe(200);
    expect((await pause(person, id)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await jobOf(person, id)).status).toBe('paused');
    expect((await resume(person, id)).status).toBe(200);
    await decide(person, id, 'deny');
    expect((await person.events(id)).at(-1)?.kind).toBe('run.completed');
  }, 20_000);

  it('has one end if the person comes at the same time', async () => {
    for (const early of [30, 10, 0, -10]) {
      const person = await server.addPerson(100);
      const { id } = await start(person, agent());
      await pause(person, id);
      const told = (await storedEvents(person, id)).find(({ kind }) => kind === 'run.paused');
      const expiresAt = told?.kind === 'run.paused' ? Date.parse(told.payload.expiresAt) : 0;
      await new Promise((resolve) => setTimeout(resolve, expiresAt - early - Date.now()));
      const { status } = await resume(person, id);
      if (status === 200) await decide(person, id, 'deny');
      const kinds = kindsOf(await person.events(id));
      expect(kinds.at(-1)).toBe(status === 200 ? 'run.completed' : 'run.cancelled');
      expect(kinds.includes('run.resumed')).toBe(status === 200);
    }
  }, 30_000);
});

describe.skipIf(!canRunPostgres)('without a browser on the computer', () => {
  it('a browser task is refused before anything is reserved, and other tasks run', async () => {
    const server = await createTestServer({
      engine: createEngine({
        pauseMs: 1,
        browser: { ...createFakeBrowser(), isAvailable: () => false },
      }),
    });
    try {
      const person = await server.addPerson(100);
      const { epoch } = person.account;
      const response = await person.send('POST', '/estimates', { request: agent(), epoch });
      const error = ErrorSchema.parse(await response.json());
      expect(error).toMatchObject({
        code: 'CAPABILITY_UNAVAILABLE',
        details: { reason: 'browser_not_installed' },
      });
      expect(await server.count('runs', person)).toBe(0);
      expect(await server.count('reservations', person)).toBe(0);
      const { id } = await start(person, research());
      expect((await person.events(id)).at(-1)?.kind).toBe('run.completed');
    } finally {
      await server.stop();
    }
  }, 60_000);
});

describe.skipIf(!canRunPostgres)('with the real browser', () => {
  it.each(['id', 'en'] as const)(
    'the whole task works in "%s", and leaves nothing behind',
    async (locale) => {
      const server = await createTestServer({
        engine: createEngine({ pauseMs: 1, browser: createBrowserWorker() }),
      });
      // Its own, because the tests of the browser run at the same time and have profiles as well.
      const folder = mkdtempSync(join(tmpdir(), 'ai-hub-profiles-'));
      vi.stubEnv('TMPDIR', folder);
      let left: readonly string[];
      try {
        const person = await server.addPerson(100);
        const language = { uiLocale: locale, responseLanguage: locale };
        const { id } = await start(person, agent('ok', { language }));
        await expect
          .poll(async () => (await jobOf(person, id)).status, { timeout: 30_000 })
          .toBe('waiting_approval');
        await decide(person, id, 'approve');
        const events = await person.events(id);
        expect(outcomesOf(events)).toEqual(Array(9).fill('done'));
        const text = events
          .flatMap(({ kind, payload }) => (kind === 'text.delta' ? [payload.text] : []))
          .join('');
        expect(text).toContain('AR-2701');
        for (const event of events) {
          if (event.kind !== 'artifact.ready') continue;
          const path = `/artifacts/${event.payload.artifact.id}/download`;
          const image = Buffer.from(await (await person.send('GET', path)).arrayBuffer());
          expect(image.subarray(1, 4).toString()).toBe('PNG');
        }

        // A second task that is still open when the server ends.
        const { id: open } = await start(person, agent('ok', { language }));
        await expect
          .poll(async () => (await jobOf(person, open)).status, { timeout: 30_000 })
          .toBe('waiting_approval');
        // The one of the open task, and a folder of Playwright.
        const names = readdirSync(folder).map((name) => name.replace(/-[^-]+$/, ''));
        expect(names.sort()).toEqual(['ai-hub-browser', 'playwright-artifacts']);
      } finally {
        await server.stop();
        vi.unstubAllEnvs();
        left = readdirSync(folder);
        rmSync(folder, { recursive: true, force: true });
      }
      expect(left).toEqual([]);
    },
    90_000,
  );
});
