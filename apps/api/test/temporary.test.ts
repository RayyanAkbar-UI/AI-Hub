import {
  AccountExportSchema,
  ErrorSchema,
  idempotencyPayload,
  RunEventSchema,
  type Estimate,
  type Job,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { createPool, KEPT_EVENTS, type Pool } from '@ai-hub/storage';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEngine } from '../src/engine.ts';
import { createTestServer, taskRequest, type Person, type TestServer } from './support.ts';

const PLANTED = 'tanda-obrolan-sementara';
const temporary = (prompt = `answer ${PLANTED}`, changes: Partial<TaskRequest> = {}): TaskRequest =>
  taskRequest(prompt, { isTemporary: true, ...changes });
const hashOf = (request: TaskRequest): string =>
  createHash('sha256').update(idempotencyPayload(request)).digest('hex');
const refusalOf = async (response: Response) => {
  const { code, details } = ErrorSchema.parse(await response.json());
  return [response.status, code, details.reason];
};
const DELETED = [409, 'INVALID_INPUT', 'content_deleted'];
const CHANGED = [409, 'INVALID_INPUT', 'request_changed'];
const KEPT = [409, 'INVALID_INPUT', undefined];

const begin = async (person: Person, request: TaskRequest) => {
  const { epoch } = person.account;
  const { estimateId } = await person.json<Estimate>('POST', '/estimates', { request, epoch });
  const body = { request, estimateId, epoch };
  return { body, job: await person.json<Job>('POST', '/runs', body) };
};
const balanceOf = async (person: Person) =>
  (await person.json<{ balance: object }>('GET', '/credits')).balance;
const remove = (person: Person, id: Uuid) => person.send('DELETE', `/runs/${id}/content`);

describe.skipIf(!canRunPostgres)('a temporary run', { timeout: 30_000 }, () => {
  let server: TestServer;
  let owner: Pool;
  beforeAll(async () => {
    server = await createTestServer();
    owner = createPool({ url: server.cluster.ownerUrl, maxConnections: 2 });
  }, 60_000);
  afterAll(async () => {
    await owner.end();
    await server.stop();
  });

  /** Neither the text nor a hash that could confirm a guess of it is in any table. */
  const expectNoTrace = async (request: TaskRequest, planted = PLANTED) => {
    const dump = await server.dump();
    expect(dump).not.toContain(planted);
    expect(dump).not.toContain(hashOf(request));
  };

  it('gives its whole answer until the page has it, and then forgets the text', async () => {
    const person = await server.addPerson(100);
    const request = temporary();
    const { job } = await begin(person, request);
    const events = await person.events(job.id);
    expect(JSON.stringify(events)).toContain(PLANTED);
    // The same dump finds it before the deletion, so it would find it afterwards.
    const before = await server.dump();
    expect(before).toContain(PLANTED);
    expect(before).toContain(hashOf(request));
    // The connection was lost before the end arrived. Everything is still there.
    expect(await person.events(job.id, 1)).toEqual(events.slice(1));

    expect((await remove(person, job.id)).status).toBe(204);
    await expectNoTrace(request);
    for (const afterSeq of [undefined, 1, 99]) {
      const headers = afterSeq === undefined ? undefined : { 'last-event-id': String(afterSeq) };
      const again = await person.send('GET', `/runs/${job.id}/events`, undefined, headers);
      expect(await refusalOf(again)).toEqual(DELETED);
    }
    expect((await remove(person, job.id)).status).toBe(204);
    // What happened and what it cost stays.
    expect(await person.json<Job>('GET', `/runs/${job.id}`)).toMatchObject({ status: 'completed' });
    expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 4 });
    expect(server.log.join('\n')).not.toContain(PLANTED);
  });

  it('has no text in the export, before and after the deletion, only gaps', async () => {
    const person = await server.addPerson(100);
    const { job } = await begin(person, temporary());
    const normal = await begin(person, taskRequest('answer catatan-biasa'));
    const all = await person.events(job.id);
    await person.events(normal.job.id);
    const read = async () => AccountExportSchema.parse(await person.json('GET', '/me/data')).runs;
    const before = await read();
    await remove(person, job.id);
    const after = await read();
    expect(after).toEqual(before);
    expect(JSON.stringify(after)).not.toContain(PLANTED);
    expect(JSON.stringify(after)).toContain('catatan-biasa');
    const numbers = (id: Uuid) =>
      after.find((run) => run.job.id === id)?.events.map(({ seq }) => seq) ?? [];
    expect(numbers(job.id)).toEqual(
      all.flatMap(({ kind, seq }) => (kind === 'text.delta' ? [] : [seq])),
    );
    expect(numbers(job.id)).toEqual([...numbers(job.id)].sort((a, b) => a - b));
    // Only a temporary run may have gaps.
    expect(numbers(normal.job.id)).toEqual(numbers(normal.job.id).map((_, index) => index + 1));
  });

  it('keeps its text while it works, and a normal run always', async () => {
    const person = await server.addPerson(100);
    const { job } = await begin(person, temporary(`wait rahasia ${PLANTED}`));
    expect(await refusalOf(await remove(person, job.id))).toEqual(KEPT);
    await person.json('POST', `/runs/${job.id}/cancel`);
    expect(JSON.stringify(await person.events(job.id))).toContain(PLANTED);
    expect((await remove(person, job.id)).status).toBe(204);
    const normal = await begin(person, taskRequest('answer biasa'));
    const events = await person.events(normal.job.id);
    expect(await refusalOf(await remove(person, normal.job.id))).toEqual(KEPT);
    expect(await person.events(normal.job.id)).toEqual(events);
    expect(await refusalOf(await remove(person, randomUUID()))).toEqual([
      404,
      'INVALID_INPUT',
      undefined,
    ]);
  });

  it('is never run or charged twice by a repeated start, also after the deletion', async () => {
    const person = await server.addPerson(100);
    const { body, job } = await begin(person, temporary());
    await person.events(job.id);
    const other = { ...body, request: { ...body.request, prompt: 'answer lain' } };
    expect(await refusalOf(await person.send('POST', '/runs', other))).toEqual(CHANGED);
    await remove(person, job.id);
    const started = server.executor.started.length;
    for (const again of [body, body, other]) {
      const response = await person.send('POST', '/runs', again);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ id: job.id, status: 'completed' });
    }
    expect(server.executor.started).toHaveLength(started);
    expect(await server.count('runs', person)).toBe(1);
    expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 4 });
    await expectNoTrace(body.request);
  });

  it('keeps its request ID from a normal question, before and after the deletion', async () => {
    const person = await server.addPerson(100);
    const { body, job } = await begin(person, temporary());
    await person.events(job.id);
    const started = server.executor.started.length;
    // Everything but the kind of chat is the same.
    const { isTemporary: _kind, ...request } = body.request;
    const { epoch } = body;
    const refuse = async () => {
      const { clientRequestId } = request;
      const asked = await person.send('POST', '/requests', {
        clientRequestId,
        kind: 'normal',
        epoch,
      });
      expect(await refusalOf(asked)).toEqual(CHANGED);
      const own = await person.json<Estimate>('POST', '/estimates', { request, epoch });
      for (const estimateId of [body.estimateId, own.estimateId]) {
        const response = await person.send('POST', '/runs', { request, estimateId, epoch });
        expect(await refusalOf(response)).toEqual(CHANGED);
      }
    };
    await refuse();
    await remove(person, job.id);
    await refuse();
    expect(server.executor.started).toHaveLength(started);
    expect(await server.count('runs', person)).toBe(1);
    expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 4 });
    // The same kind still finds its run, without its text.
    expect(await person.json<Job>('POST', '/runs', body)).toMatchObject({ id: job.id });
    expect(await refusalOf(await person.send('GET', `/runs/${job.id}/events`))).toEqual(DELETED);
  });

  it('gets no request ID of a normal question, also of one that still runs', async () => {
    const person = await server.addPerson(100);
    for (const prompt of ['answer biasa', 'wait biasa']) {
      const started = server.executor.started.length + 1;
      const { body, job } = await begin(person, taskRequest(prompt));
      if (prompt.startsWith('answer')) await person.events(job.id);
      await expect.poll(() => server.executor.started.length).toBe(started);
      const before = await balanceOf(person);
      const request = temporary(prompt, { clientRequestId: body.request.clientRequestId });
      const response = await person.send('POST', '/runs', { ...body, request });
      expect(await refusalOf(response)).toEqual(CHANGED);
      expect(server.executor.started).toHaveLength(started);
      expect(await balanceOf(person)).toEqual(before);
      await person.json('POST', `/runs/${job.id}/cancel`);
    }
    expect(await server.count('runs', person)).toBe(2);
    // An unused ID, one of a normal question and one of somebody else look the same.
    const stranger = await server.addPerson(100);
    const { body } = await begin(stranger, temporary('answer orang lain'));
    const { body: normal } = await begin(person, taskRequest('answer lagi'));
    for (const { clientRequestId } of [taskRequest('x'), normal.request, body.request]) {
      const { epoch } = person.account;
      const answer = await person.send('POST', '/requests', {
        clientRequestId,
        kind: 'normal',
        epoch,
      });
      expect([answer.status, await answer.text()]).toEqual([204, '']);
    }
  });

  it('leaves no estimate for the same question behind', async () => {
    const person = await server.addPerson(100);
    const { epoch } = person.account;
    const request = temporary();
    await person.json('POST', '/estimates', { request, epoch });
    const { job } = await begin(person, request);
    await person.json('POST', '/estimates', { request, epoch });
    await person.events(job.id);
    await remove(person, job.id);
    await expectNoTrace(request);
  });

  it('gives a page that reads during the deletion everything or a refusal', async () => {
    const person = await server.addPerson(1_000);
    for (let round = 0; round < 8; round += 1) {
      const { job } = await begin(person, temporary());
      const whole = await person.events(job.id);
      const reads = Array.from({ length: 6 }, () =>
        person.send('GET', `/runs/${job.id}/events`).then((response) => response.text()),
      );
      const [answers] = await Promise.all([Promise.all(reads), remove(person, job.id)]);
      for (const answer of answers) {
        const events = answer
          .split('\n')
          .filter((line) => line.startsWith('data: {'))
          .map((line) => RunEventSchema.parse(JSON.parse(line.slice(6))));
        // Never something that has an end, but not the text.
        if (events.length > 0) expect(events).toEqual(whole);
        else expect(answer === '' || answer.includes('content_deleted')).toBe(true);
      }
    }
  });

  it('loses the text of an abandoned task at the start of the server', async () => {
    const person = await server.addPerson(100);
    const done = temporary();
    const { job } = await begin(person, done);
    await person.events(job.id);
    const open = temporary(`wait rahasia ${PLANTED}`);
    const { job: running } = await begin(person, open);
    const spoken = async () =>
      (await owner.query('SELECT FROM run_events WHERE run_id = $1', [running.id])).rowCount;
    await expect.poll(spoken).toBe(2);
    expect(await server.dump()).toContain(PLANTED);
    await server.restart();
    await expectNoTrace(done);
    await expectNoTrace(open);
    for (const { id } of [job, running]) {
      expect(await refusalOf(await person.send('GET', `/runs/${id}/events`))).toEqual(DELETED);
    }
    expect(await person.json<Job>('GET', `/runs/${running.id}`)).toMatchObject({
      status: 'failed',
    });
  });

  it('loses it as well after the server was killed in the middle', async () => {
    const person = await server.addPerson(100);
    const request = temporary(`wait rahasia ${PLANTED}`);
    let id: Uuid = '';
    await server.crashDuring(async () => {
      ({ id } = (await begin(person, request)).job);
      const spoken = async () =>
        (await owner.query('SELECT FROM run_events WHERE run_id = $1', [id])).rowCount;
      await expect.poll(spoken).toBe(2);
    });
    await expectNoTrace(request);
    expect(await person.json<Job>('GET', `/runs/${id}`)).toMatchObject({
      status: 'failed',
      error: { code: 'UNKNOWN_USAGE' },
    });
  });

  describe('what stays', () => {
    /** One of every kind. A new kind of event does not compile without a decision here. */
    const KINDS: Readonly<Record<RunEvent['kind'], boolean>> = {
      'run.started': true,
      'context.used': false,
      'text.delta': false,
      'answer.started': true,
      'answer.completed': true,
      'answer.failed': true,
      'citation.added': false,
      'source.checked': false,
      'tool.requested': false,
      'tool.approval_required': false,
      'tool.decided': false,
      'tool.progress': false,
      'browser.planned': false,
      'browser.step': false,
      'run.paused': false,
      'run.resumed': false,
      'artifact.ready': false,
      'usage.reported': true,
      'run.completed': true,
      'run.failed': true,
      'run.cancelled': true,
    };

    it('is decided for every kind of event, in the database as in the list', async () => {
      const person = await server.addPerson(100);
      const { job } = await begin(person, temporary());
      await person.events(job.id);
      await owner.query('DELETE FROM run_events WHERE run_id = $1', [job.id]);
      for (const [index, kind] of Object.keys(KINDS).entries()) {
        await owner.query(
          `INSERT INTO run_events (run_id, seq, owner_id, event)
           VALUES ($1, $2, $3, jsonb_build_object('kind', $4::text, 'text', $5::text))`,
          [job.id, index + 1, person.account.id, kind, `isi-${kind}`],
        );
      }
      // An event that this version does not know does not stay either.
      await owner.query(
        `INSERT INTO run_events (run_id, seq, owner_id, event) VALUES ($1, 99, $2, '{"kind":"new"}')`,
        [job.id, person.account.id],
      );
      await remove(person, job.id);
      const { rows } = await owner.query<{ kind: string }>(
        `SELECT event->>'kind' AS kind FROM run_events WHERE run_id = $1 ORDER BY seq`,
        [job.id],
      );
      const kept = Object.entries(KINDS).flatMap(([kind, stays]) => (stays ? [kind] : []));
      expect(rows.map(({ kind }) => kind)).toEqual(kept);
      expect([...KEPT_EVENTS].sort()).toEqual([...kept].sort());
    });
  });
});

describe.skipIf(!canRunPostgres)('the time limit of a temporary run', { timeout: 30_000 }, () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await createTestServer({
      temporarySeconds: 2,
      cleanUpMs: 200,
      estimateSeconds: 2,
    });
  }, 60_000);
  afterAll(() => server.stop());

  it('deletes the text without any word of the page, and not before', async () => {
    const person = await server.addPerson(100);
    const request = temporary();
    const { job } = await begin(person, request);
    await person.events(job.id);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(JSON.stringify(await person.events(job.id))).toContain(PLANTED);
    await expect
      .poll(async () => (await person.send('GET', `/runs/${job.id}/events`)).status, {
        timeout: 8_000,
      })
      .toBe(409);
    const dump = await server.dump();
    expect(dump).not.toContain(PLANTED);
    expect(dump).not.toContain(hashOf(request));
  });

  it('forgets what an estimate was for once it has expired, and still says so', async () => {
    const person = await server.addPerson(100);
    const { epoch } = person.account;
    const request = temporary('answer tidak pernah dimulai');
    const { estimateId } = await person.json<Estimate>('POST', '/estimates', { request, epoch });
    expect(await server.dump()).toContain(hashOf(request));
    await expect.poll(server.dump, { timeout: 8_000 }).not.toContain(hashOf(request));
    const response = await person.send('POST', '/runs', { request, estimateId, epoch });
    expect(await refusalOf(response)).toEqual([409, 'ESTIMATE_EXPIRED', undefined]);
  });
});

describe.skipIf(!canRunPostgres)('the engine in a temporary chat', { timeout: 30_000 }, () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await createTestServer({ engine: createEngine({ pauseMs: 1 }) });
  }, 60_000);
  afterAll(() => server.stop());

  it.each([
    ['ask', {}, 5],
    ['ask', { reviewModelId: 'mock-model-c' }, 7],
    ['compare', { additionalModelIds: ['mock-model-b', 'mock-model-d'] }, 22],
    ['council', { additionalModelIds: ['mock-model-b', 'mock-model-c'] }, 12],
  ] as const)('leaves no text of a task of type %s (%o)', async (taskType, changes, cost) => {
    const person = await server.addPerson(100);
    const request = temporary(PLANTED, {
      taskType,
      modelId: 'mock-model-a',
      ...(changes as Partial<TaskRequest>),
    });
    const { job } = await begin(person, request);
    const events = await person.events(job.id);
    const pieces = events.flatMap((event) =>
      event.kind === 'text.delta' && event.payload.text.length > 8 ? [event.payload.text] : [],
    );
    expect(pieces.length).toBeGreaterThan(0);
    expect(events.at(-1)?.kind).toBe('run.completed');
    await remove(person, job.id);
    const dump = await server.dump();
    for (const piece of pieces) {
      expect(dump).not.toContain(JSON.stringify(piece).slice(1, -1));
    }
    expect(dump).not.toContain(hashOf(request));
    expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: cost });
  });
});
