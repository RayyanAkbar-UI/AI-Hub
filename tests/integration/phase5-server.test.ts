import {
  AccountExportSchema,
  CreditStatementSchema,
  JobSchema,
  type Job,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { start, taskRequest } from '../../apps/api/test/support.ts';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import { auditLedger } from './ledger-audit.ts';
import {
  allowing,
  createRealServer,
  eventsOf,
  type RealPerson,
  type RealServer,
} from './real-server.ts';

/* Phase 5 with the real server process, its real browser and a real PostgreSQL (P5-04). */

const LIMIT = { timeout: 120_000 };
const WAIT = { timeout: 20_000, interval: 25 };
const PROMPT = 'tanda-permintaan-8841';

const agent = (locale: 'id' | 'en' = 'id'): TaskRequest =>
  taskRequest(`Daftarkan saya ${PROMPT}`, {
    ...allowing('agent', 'computer'),
    language: { uiLocale: locale, responseLanguage: locale },
  });
const media = (
  changes: Partial<TaskRequest>,
  capability: 'image_output' | 'video_output' | 'audio_out',
) => taskRequest(`Buat ini ${PROMPT}`, { ...allowing('studio', capability), ...changes });

const kindsOf = (events: readonly RunEvent[]) => events.map(({ kind }) => kind);
const jobOf = async (person: RealPerson, id: Uuid): Promise<Job> =>
  JobSchema.parse(await person.json('GET', `/runs/${id}`));
const balanceOf = async (person: RealPerson) =>
  CreditStatementSchema.parse(await person.json('GET', '/credits')).balance;
const estimateOf = async (person: RealPerson, request: TaskRequest): Promise<number> => {
  const { worstCaseCharge } = await person.json<{
    worstCaseCharge: { simulatedCredits: number };
  }>('POST', '/estimates', { request, epoch: person.account.epoch });
  return worstCaseCharge.simulatedCredits;
};

describe.skipIf(!canRunPostgres)('Phase 5 on the real server', LIMIT, () => {
  let server: RealServer;
  beforeAll(async () => {
    server = await createRealServer();
  }, 60_000);
  afterAll(() => server.stop());

  const until = (person: RealPerson, id: Uuid, status: Job['status']) =>
    expect.poll(async () => (await jobOf(person, id)).status, WAIT).toBe(status);
  const untilEvent = (id: Uuid, kind: RunEvent['kind']) =>
    expect.poll(async () => kindsOf(await eventsOf(server, id)), WAIT).toContain(kind);
  const nothingLeft = async () => {
    await expect.poll(() => server.browsers(), WAIT).toEqual([]);
    await expect.poll(() => server.profiles(), WAIT).toEqual([]);
  };
  const approve = async (person: RealPerson, id: Uuid, decision = 'approve') => {
    // The run waits first, and its question is stored right after that.
    await untilEvent(id, 'tool.approval_required');
    const asked = (await eventsOf(server, id)).find(
      ({ kind }) => kind === 'tool.approval_required',
    );
    if (asked?.kind !== 'tool.approval_required') throw new Error('Nobody was asked');
    const { toolCallId } = asked.payload;
    const body = { toolCallId, decision };
    expect((await person.send('POST', `/runs/${id}/decision`, body)).status).toBe(200);
    return asked.payload;
  };

  /** The states in which a browser task can be when something ends it. */
  const STATES = {
    'while a page is open': async (person: RealPerson, id: Uuid) => {
      await until(person, id, 'running');
      await untilEvent(id, 'browser.step');
    },
    'while it is paused': async (person: RealPerson, id: Uuid) => {
      await untilEvent(id, 'browser.step');
      expect((await person.send('POST', `/runs/${id}/pause`)).status).toBe(200);
    },
    'while it waits for an approval': (person: RealPerson, id: Uuid) =>
      until(person, id, 'waiting_approval'),
  } as const;
  const states = Object.keys(STATES) as (keyof typeof STATES)[];

  it.each(['id', 'en'] as const)('carries out the whole browser task (%s)', async (locale) => {
    const person = await server.addPerson();
    const request = agent(locale);
    const cost = await estimateOf(person, request);
    const { id } = await start(person, request);
    const asked = await approve(person, id);
    expect(asked.fields).toHaveLength(3);
    expect(asked.destination).toMatch(/^https:\/\/balai-arunika\.example\//);
    await until(person, id, 'completed');
    const events = await eventsOf(server, id);
    const steps = events.flatMap((event) =>
      event.kind === 'browser.step' ? [event.payload.step] : [],
    );
    expect(steps.map(({ outcome }) => outcome)).toEqual(Array(9).fill('done'));
    // Nothing was sent before the yes.
    const kinds = kindsOf(events);
    const submitted = events.findIndex(
      (event) => event.kind === 'browser.step' && event.payload.step.action.type === 'submit',
    );
    expect(submitted).toBeGreaterThan(kinds.indexOf('tool.decided'));
    expect(await balanceOf(person)).toMatchObject({ settled: cost, reserved: 0 });
    // The two pictures are real files of this person, and nobody else gets them.
    const other = await server.addPerson();
    const pictures = steps.flatMap(({ screenshotId }) => (screenshotId ? [screenshotId] : []));
    expect(pictures).toHaveLength(2);
    for (const picture of pictures) {
      const file = await person.send('GET', `/artifacts/${picture}/download`);
      const bytes = Buffer.from(await file.arrayBuffer());
      expect(bytes.subarray(1, 4).toString()).toBe('PNG');
      expect((await other.send('GET', `/artifacts/${picture}/download`)).status).toBe(404);
    }
    for (const path of ['pause', 'resume', 'cancel']) {
      expect((await other.send('POST', `/runs/${id}/${path}`)).status).toBe(404);
    }
    await nothingLeft();
  });

  it.each(states)('is stopped by the person %s, and leaves nothing', async (state) => {
    const person = await server.addPerson();
    const { id } = await start(person, agent());
    await STATES[state](person, id);
    expect(server.browsers()).not.toEqual([]);
    expect((await person.send('POST', `/runs/${id}/cancel`)).status).toBe(200);
    expect(await jobOf(person, id)).toMatchObject({ status: 'cancelled' });
    expect(await balanceOf(person)).toMatchObject({ settled: 0, reserved: 0 });
    const events = await eventsOf(server, id);
    expect(
      events.some((e) => e.kind === 'browser.step' && e.payload.step.action.type === 'submit'),
    ).toBe(false);
    await nothingLeft();
  });

  it.each(states)('keeps its data until it has ended, and then nothing (%s)', async (state) => {
    const person = await server.addPerson();
    const { id } = await start(person, agent());
    await STATES[state](person, id);
    // ADR-013: not before every run has ended.
    expect((await person.send('DELETE', '/me/data')).status).toBe(409);
    expect((await person.send('POST', `/runs/${id}/cancel`)).status).toBe(200);
    expect((await person.send('DELETE', '/me/data')).status).toBe(204);
    await nothingLeft();
    // Only the ledger still knows the number of the run (ADR-013).
    const left = (await server.dump()).split('\n').filter((row) => row.includes(id));
    expect(left.map((row) => row.split(' ')[0])).toEqual(['public.reservations']);
  });

  it.each(states)('leaves no browser if the server is killed %s', async (state) => {
    const person = await server.addPerson();
    const request = agent();
    const cost = await estimateOf(person, request);
    const { id } = await start(person, request);
    await STATES[state](person, id);
    const before = kindsOf(await eventsOf(server, id));
    expect(server.browsers()).not.toEqual([]);
    await server.end('SIGKILL');
    // The browser notices by itself that nobody controls it any more.
    await expect.poll(() => server.browsers(), WAIT).toEqual([]);
    await server.begin();
    // Ended once, held as ADR-013 says, and not carried out again.
    expect(await jobOf(person, id)).toMatchObject({ status: 'failed' });
    expect(await balanceOf(person)).toMatchObject({ settled: 0, reserved: cost });
    const events = await eventsOf(server, id);
    expect(events.at(-1)).toMatchObject({ payload: { error: { code: 'UNKNOWN_USAGE' } } });
    expect(events.length - before.length).toBeLessThanOrEqual(3);
    expect((await person.send('POST', `/runs/${id}/resume`)).status).toBe(409);
    expect(server.browsers()).toEqual([]);
  });

  it.each(states)('ends in order if the server is shut down %s', async (state) => {
    const person = await server.addPerson();
    const { id } = await start(person, agent());
    await STATES[state](person, id);
    const profiles = server.profiles().length;
    expect(await server.end('SIGTERM')).toEqual([0, null]);
    expect(server.browsers()).toEqual([]);
    // Its own profile is gone. Those of the crashes above may stay (ADR-024).
    expect(server.profiles()).toHaveLength(profiles - 1);
    await server.begin();
    expect(await jobOf(person, id)).toMatchObject({ status: 'failed' });
    expect(await balanceOf(person)).toMatchObject({ settled: 0, reserved: 0 });
  });

  it('stores all four images or none if the server is killed at any moment', async () => {
    const request = () =>
      media({ outputFormat: 'image', media: { count: 4, shape: 'square' } }, 'image_output');
    const seen: string[] = [];
    // A run takes about four seconds. The steps get finer near its end, where it stores.
    for (const delay of [300, 1_500, 2_500, 3_000, 3_300, 3_600, 3_900, 4_200]) {
      const person = await server.addPerson();
      const cost = await estimateOf(person, request());
      const { id } = await start(person, request());
      await new Promise((resolve) => setTimeout(resolve, delay));
      await server.end('SIGKILL');
      await server.begin();
      const { rows } = await server.owner.query<{ files: number; events: number }>(
        `SELECT (SELECT count(*)::int FROM artifacts WHERE run_id = $1) AS files,
           (SELECT count(*)::int FROM run_events WHERE run_id = $1
             AND event->>'kind' = 'artifact.ready') AS events`,
        [id],
      );
      const [{ files, events } = { files: -1, events: -1 }] = rows;
      const { status } = await jobOf(person, id);
      seen.push(`${delay}: ${status} ${files}`);
      expect([0, 4]).toContain(files);
      expect(events).toBe(files);
      const { settled, reserved } = await balanceOf(person);
      expect([settled, reserved]).toEqual(status === 'completed' ? [cost, 0] : [0, cost]);
      if (status === 'completed') expect(files).toBe(4);
    }
    process.stdout.write(`images after a kill: ${seen.join(', ')}\n`);
  });

  it('stores no image if the server is killed while it stores them', async () => {
    const person = await server.addPerson();
    const request = media(
      { outputFormat: 'image', media: { count: 3, shape: 'landscape' } },
      'image_output',
    );
    const client = await server.owner.connect();
    await client.query('BEGIN');
    // Reading stays possible, so the task gets as far as its first row.
    await client.query('LOCK TABLE artifacts IN SHARE MODE');
    const { id } = await start(person, request);
    await expect
      .poll(async () => {
        const { rows } = await server.owner.query<{ count: number }>(
          "SELECT count(*)::int AS count FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%INTO artifacts%'",
        );
        return rows[0]?.count;
      }, WAIT)
      .toBe(1);
    await server.end('SIGKILL');
    await client.query('ROLLBACK');
    client.release();
    await server.begin();
    expect(await jobOf(person, id)).toMatchObject({ status: 'failed' });
    const { rowCount } = await server.owner.query('SELECT FROM artifacts WHERE run_id = $1', [id]);
    expect(rowCount).toBe(0);
    expect(kindsOf(await eventsOf(server, id))).not.toContain('artifact.ready');
  });

  it('charges every kind of task exactly what it said before, and keeps no question', async () => {
    const person = await server.addPerson(1_000);
    const tasks: readonly TaskRequest[] = [
      taskRequest(`Rangkum kebiasaan minum kopi ${PROMPT}`, allowing('research', 'search')),
      media({ outputFormat: 'image', media: { count: 2, shape: 'portrait' } }, 'image_output'),
      media({ outputFormat: 'audio', media: { count: 1, seconds: 11 } }, 'audio_out'),
      media({ outputFormat: 'video', media: { count: 1, seconds: 30 } }, 'video_output'),
    ];
    let total = 0;
    for (const request of tasks) {
      const cost = await estimateOf(person, request);
      const { id } = await start(person, request);
      await until(person, id, 'completed');
      if (request.taskType === 'research') {
        expect(kindsOf(await eventsOf(server, id))).toContain('citation.added');
      }
      total += cost;
      expect(await balanceOf(person)).toMatchObject({ settled: total, reserved: 0 });
    }
    // 5 for each answer; 5 for research, 2 × 10, 2 × 5, 3 × 20.
    expect(total).toBe(4 * 5 + 5 + 20 + 10 + 60);
    const exported = AccountExportSchema.parse(await person.json('GET', '/me/data'));
    expect(exported.runs).toHaveLength(4);
    // The database and the log know neither the question nor a secret.
    const dump = await server.dump();
    const log = server.output.join('');
    for (const secret of [PROMPT, person.password, server.secret]) {
      expect(dump).not.toContain(secret);
      expect(log).not.toContain(secret);
    }
    expect(log).not.toMatch(/stderr|balai-arunika|\.example|Peserta/);
  });

  it('has a ledger that adds up after all of this', async () => {
    expect((await auditLedger(server.owner)).problems).toEqual([]);
  });
});
