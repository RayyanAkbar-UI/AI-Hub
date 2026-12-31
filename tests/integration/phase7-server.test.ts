import {
  ErrorSchema,
  microIdr,
  type Job,
  type LiveApproval,
  type RunEvent,
  type Uuid,
} from '@ai-hub/contracts';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  chmodSync,
  linkSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RealConnection } from '../../apps/api/src/real.ts';
import {
  createTestServer,
  start,
  taskRequest,
  type Browser,
  type Person,
} from '../../apps/api/test/support.ts';
import { canRunPostgres, freePort } from '../../packages/storage/test/cluster.ts';
import {
  ANSWER,
  answers,
  auditReal,
  costOf,
  createStage,
  EXTRA,
  HIGHEST,
  inputsOf,
  pause,
  QUESTION,
  rupiahOf,
  simulatedMoney,
  staysSilent,
  stopsHalfway,
  TOKENS,
  type Behaviour,
  type Stage,
} from './phase7-support.ts';

/*
 * Limits, bookings, the key, other people and what is left behind, attacked from outside (P7-08).
 * Written from ADR-027. The provider is pretended and every key is invented.
 */

const REPOSITORY = join(import.meta.dirname, '../..');
const COST = costOf(TOKENS);
const HELD = { count: 1, amountMicroIdr: HIGHEST };

describe.skipIf(!canRunPostgres)('real calls from outside', { timeout: 60_000 }, () => {
  let stage: Stage;
  let second: Person;
  let stranger: Person;
  let before: string;

  beforeAll(async () => {
    stage = await createStage();
    await stage.enter(inputsOf());
    // No route makes a second administrator, but the rules are about two of them.
    second = await stage.server.addPerson(100);
    await stage.owner.query(
      "UPDATE accounts SET role = 'admin', access_ends_at = NULL WHERE id = $1",
      [second.account.id],
    );
    stranger = await stage.server.addPerson(100);
    // Some simulated use, so that there is something to compare.
    await stage.person.events((await start(stage.person, taskRequest('answer'))).id);
  }, 60_000);
  afterAll(() => stage.stop());
  beforeEach(async () => {
    stage.provider.behaviour = answers();
    stage.writeKey();
    await stage.clearLimits();
    before = await simulatedMoney(stage.owner);
  });
  afterEach(async () => {
    // A test that failed must not leave a call to the next one.
    await stage.server.admin.json('POST', '/real/stop');
    await expect
      .poll(
        async () =>
          (await stage.owner.query("SELECT FROM real_reservations WHERE status = 'active'"))
            .rowCount,
      )
      .toBe(0);
    expect(await auditReal(stage.owner)).toEqual([]);
    expect(await simulatedMoney(stage.owner)).toBe(before);
  });

  const sentDuring = async (work: () => Promise<unknown>): Promise<number> => {
    const count = stage.provider.connections();
    await work();
    return stage.provider.connections() - count;
  };
  const refusalOf = async (response: Response) => {
    const { code, details } = ErrorSchema.parse(await response.json());
    return { status: response.status, code, reason: details['reason'] };
  };
  const askHeld = async (behaviour: Behaviour = (response) => response.destroy()) => {
    stage.provider.behaviour = behaviour;
    const known = new Set((await stage.held()).map(({ id }) => id));
    const job = await stage.ended(await stage.ask());
    stage.provider.behaviour = answers();
    expect(job.error?.code).toBe('UNKNOWN_USAGE');
    const id = (await stage.held()).find((one) => !known.has(one.id))?.id;
    if (!id) throw new Error('Nothing is held');
    return { id, job };
  };
  const settle = (who: Person, id: Uuid, billedMicroIdr: number) =>
    who.send('POST', `/real/held/${id}/settle`, { billedMicroIdr });

  describe('a limit', () => {
    it.each([
      ['exactly large enough', 0, true],
      ['one micro-rupiah too small', -1, false],
    ])('that is %s for a second call', async (_what, difference, isEnough) => {
      await stage.approve({ limitMicroIdr: microIdr(HIGHEST + COST + difference) });
      expect((await stage.ended(await stage.ask())).status).toBe('completed');
      const sent = await sentDuring(async () => {
        const request = stage.question();
        const { epoch } = stage.person.account;
        const response = await stage.person.send('POST', '/real/estimates', { request, epoch });
        expect(response.ok).toBe(isEnough);
        if (isEnough) {
          const { estimateId } = (await response.json()) as { estimateId: Uuid };
          const body = { request, estimateId, epoch };
          await stage.ended(await stage.person.json<Job>('POST', '/real/runs', body));
        } else {
          expect(await refusalOf(response)).toEqual({
            status: 402,
            code: 'QUOTA_EXCEEDED',
            reason: 'above_remaining',
          });
        }
      });
      expect(sent).toBe(isEnough ? 1 : 0);
    });

    it('of one call is refused if it is one micro-rupiah too small', async () => {
      await expect(stage.approve({ limitMicroIdr: microIdr(HIGHEST - 1) })).rejects.toMatchObject({
        reason: 'too_small',
      });
      await stage.approve({ limitMicroIdr: HIGHEST });
      expect((await stage.ended(await stage.ask())).status).toBe('completed');
    });

    it('takes the last call and not the next one, also if it was held', async () => {
      await stage.approve({ maxCalls: 2 });
      await askHeld();
      const [last, next] = [await stage.prepare(), await stage.prepare()];
      await stage.ended(await stage.person.json<Job>('POST', '/real/runs', last));
      const sent = await sentDuring(async () => {
        const refusal = await refusalOf(await stage.person.send('POST', '/real/runs', next));
        expect(refusal).toMatchObject({ code: 'QUOTA_EXCEEDED', reason: 'calls_used' });
      });
      expect(sent).toBe(0);
    });

    it('lets one of 30 starts at once through, and never two at a time', async () => {
      await stage.approve({ maxCalls: 3 });
      const prepared: object[] = [];
      for (let index = 0; index < 30; index += 1) {
        await stage.clearLimits();
        prepared.push(await stage.prepare());
      }
      await stage.clearLimits();
      stage.provider.behaviour = stopsHalfway;
      const sent = await sentDuring(async () => {
        const responses = await Promise.all(
          prepared.map((body) => stage.person.send('POST', '/real/runs', body)),
        );
        const begun = responses.filter(({ ok }) => ok);
        expect(begun).toHaveLength(1);
        for (const response of responses.filter(({ ok }) => !ok)) {
          expect(await refusalOf(response)).toMatchObject({ reason: 'busy', code: 'RATE_LIMITED' });
        }
        await expect.poll(() => stage.provider.open()).toBe(1);
        const job = (await begun[0]?.json()) as Job;
        await stage.person.json('POST', `/runs/${job.id}/cancel`);
      });
      expect(sent).toBe(1);
    });

    it('of time counts the longest duration of a call', async () => {
      const endsAt = (seconds: number) => new Date(Date.now() + seconds * 1_000).toISOString();
      await stage.approve({ endsAt: endsAt(590) });
      expect((await stage.status()).offReason).toBe('outside_period');
      await stage.approve({ endsAt: endsAt(630) });
      expect((await stage.status()).offReason).toBeNull();
      await stage.approve({ startsAt: endsAt(60), endsAt: endsAt(6_000) });
      expect((await stage.status()).offReason).toBe('outside_period');
    });

    it('cannot be started, raised or prolonged by a route', async () => {
      const id = await stage.approve({ maxCalls: 1 });
      await stage.server.admin.json('POST', '/real/stop');
      const state = await stage.status();
      for (const path of ['/real', '/real/approvals', '/real/approve', `/real/approvals/${id}`]) {
        for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
          const body = { ...state.approval, maxCalls: 100 };
          const response = await stage.server.admin.send(method, path, body);
          expect([response.ok, `${method} ${path}`]).toEqual([false, `${method} ${path}`]);
        }
      }
      await stage.server.admin.json('POST', '/admin/beta/pause', { isPaused: false });
      await stage.server.restart();
      expect(await stage.status()).toEqual(state);
    });
  });

  describe('a booking', () => {
    it('counts once if it comes twice, and another amount is refused', async () => {
      await stage.approve();
      const { id } = await askHeld();
      expect((await settle(stage.server.admin, id, COST)).status).toBe(200);
      const state = await stage.status();
      expect(state).toMatchObject({ settledMicroIdr: COST, reservedMicroIdr: 0, calls: 1 });
      expect((await settle(second, id, COST)).status).toBe(200);
      expect((await settle(second, id, COST + 1)).status).toBe(409);
      expect((await settle(second, id, HIGHEST + 1)).status).toBe(409);
      expect(await stage.status()).toEqual(state);
    });

    it.each([
      ['the same amount', COST],
      ['different amounts', microIdr(COST + 7)],
      ['an amount above the reservation', microIdr(HIGHEST + 1)],
    ])('by two administrators at once with %s happens once', async (_what, other) => {
      await stage.approve();
      const { id } = await askHeld();
      const [one, two] = await Promise.all([
        settle(stage.server.admin, id, COST),
        settle(second, id, other),
      ]);
      const statuses = [one.status, two.status].sort();
      expect(statuses).toEqual(other === COST ? [200, 200] : [200, 409]);
      const { settledMicroIdr, offReason } = await stage.status();
      expect(settledMicroIdr).toBe(one.ok ? COST : other);
      expect(offReason).toBe(settledMicroIdr > HIGHEST ? 'ledger_mismatch' : null);
    });

    it('for an earlier approval leaves the newer one as it is', async () => {
      const first = await stage.approve();
      const { id } = await askHeld();
      await stage.approve({ limitMicroIdr: HIGHEST });
      expect(await stage.status()).toMatchObject({ reservedMicroIdr: 0, held: { count: 0 } });
      expect((await stage.held()).find((one) => one.id === id)?.approvalId).toBe(first);
      stage.provider.behaviour = stopsHalfway;
      const job = await stage.ask();
      await expect.poll(() => stage.provider.open()).toBe(1);
      const during = await stage.status();
      expect((await settle(second, id, COST)).status).toBe(200);
      expect(await stage.status()).toEqual(during);
      await stage.person.json('POST', `/runs/${job.id}/cancel`);
      const { rows } = await stage.owner.query(
        'SELECT settled, reserved FROM real_totals WHERE approval_id = $1',
        [first],
      );
      expect(rows).toEqual([{ settled: COST, reserved: 0 }]);
    });

    it('above the reservation, also of an earlier approval, ends the current one and its call', async () => {
      await stage.approve();
      const { id } = await askHeld();
      await stage.approve();
      stage.provider.behaviour = stopsHalfway;
      const job = await stage.ask();
      await expect.poll(() => stage.provider.open()).toBe(1);
      const waiting = await stage.person.send('POST', '/real/estimates', {
        request: stage.question(),
        epoch: stage.person.account.epoch,
      });
      expect((await refusalOf(waiting)).reason).toBe('busy');
      expect((await settle(second, id, HIGHEST + 1)).status).toBe(200);
      expect((await stage.ended(job)).error?.code).toBe('UNKNOWN_USAGE');
      expect(stage.provider.open()).toBe(0);
      expect(await stage.status()).toMatchObject({ offReason: 'ledger_mismatch', held: HELD });
      const { rows } = await stage.owner.query(
        "SELECT amount FROM real_entries WHERE reservation_id = $1 AND type = 'excess'",
        [id],
      );
      expect(rows).toEqual([{ amount: 1 }]);
      await stage.server.restart();
      expect((await stage.status()).offReason).toBe('ledger_mismatch');
      await stage.approve();
      expect((await stage.status()).offReason).toBeNull();
    });

    it('is refused for a call that goes on, an unknown one and a wrong amount', async () => {
      await stage.approve();
      stage.provider.behaviour = staysSilent;
      const job = await stage.ask();
      const { rows } = await stage.owner.query<{ id: Uuid }>(
        'SELECT id FROM real_reservations WHERE run_id = $1',
        [job.id],
      );
      const id = rows[0]?.id ?? '';
      expect((await settle(second, id, COST)).status).toBe(404);
      expect((await settle(second, randomUUID(), COST)).status).toBe(404);
      await stage.person.json('POST', `/runs/${job.id}/cancel`);
      for (const amount of [-1, 0.5, 2 ** 53, '5', null]) {
        expect((await settle(second, id, amount as number)).status).toBe(400);
      }
    });
  });

  describe('the key file', () => {
    const swap = (work: (file: string) => void) => () => work(stage.keyFile);
    const elsewhere = () => join(stage.keyFile, '..', `other-${randomUUID()}`);
    it.each<[string, () => void]>([
      ['deleted', swap((file) => rmSync(file))],
      ['emptied', swap((file) => writeFileSync(file, ''))],
      ['readable by a group', swap((file) => chmodSync(file, 0o640))],
      ['readable by everybody', swap((file) => chmodSync(file, 0o604))],
      ['with two keys', swap((file) => writeFileSync(file, `${stage.key}\n${stage.key}`))],
      [
        'exchanged for a link',
        swap((file) => {
          const other = elsewhere();
          renameSync(file, other);
          symlinkSync(other, file);
        }),
      ],
      ['with a second name', swap((file) => linkSync(file, elsewhere()))],
      [
        'exchanged for a folder',
        swap((file) => {
          rmSync(file);
          mkdirSync(file);
        }),
      ],
    ])('%s between two calls stops the next one, and costs nothing', async (_what, change) => {
      await stage.approve();
      await stage.ended(await stage.ask());
      const prepared = await stage.prepare();
      change();
      const sent = await sentDuring(async () => {
        const refusal = await refusalOf(await stage.person.send('POST', '/real/runs', prepared));
        expect(refusal).toMatchObject({ code: 'MODE_DISABLED', reason: 'not_configured' });
      });
      expect(sent).toBe(0);
      expect(await stage.status()).toMatchObject({
        offReason: 'not_configured',
        calls: 1,
        reservedMicroIdr: 0,
      });
      rmSync(stage.keyFile, { force: true, recursive: true });
      stage.writeKey();
      expect((await stage.status()).offReason).toBeNull();
    });

    it('deleted between the reservation and the mark sends nothing', async () => {
      await stage.approve();
      stage.server.breakNextCommit('INSERT INTO real_reservations', 'held', async () =>
        rmSync(stage.keyFile),
      );
      const sent = await sentDuring(async () => stage.ended(await stage.ask()));
      expect(sent).toBe(0);
      expect(await stage.status()).toMatchObject({ calls: 0, reservedMicroIdr: 0 });
    });

    it('deleted between the mark and sending sends nothing and holds the money', async () => {
      await stage.approve();
      stage.server.breakNextCommit('SET sent_at = ', 'held', async () => rmSync(stage.keyFile));
      const sent = await sentDuring(async () => stage.ended(await stage.ask()));
      expect(sent).toBe(0);
      expect(await stage.status()).toMatchObject({ calls: 1, held: HELD });
    });

    it('with another key uses the new one for the next call', async () => {
      await stage.approve();
      const other = `${stage.key.slice(0, -4)}0000`;
      await stage.ended(await stage.ask());
      expect(stage.provider.questions.at(-1)?.key).toBe(`Bearer ${stage.key}`);
      stage.writeKey(other);
      await stage.ended(await stage.ask());
      expect(stage.provider.questions.at(-1)?.key).toBe(`Bearer ${other}`);
    });

    /** The start command of the product. This database has no approval that it could use. */
    const startCommand = async (env: Record<string, string>) => {
      const plain = await freePort();
      const child = spawn(process.execPath, [join(REPOSITORY, 'apps/api/src/commands/start.ts')], {
        env: { PATH: process.env['PATH'], AI_HUB_API_PORT: String(plain), ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const output: string[] = [];
      child.stdout.on('data', (data: Buffer) => output.push(data.toString()));
      child.stderr.on('data', (data: Buffer) => output.push(data.toString()));
      const [code] = (await once(child, 'exit')) as [number | null];
      return { code, output: output.join('') };
    };
    it('has to be usable at the start, and no output names the path or the key', async () => {
      const inside = join(REPOSITORY, `qa7-${randomUUID()}`);
      const link = elsewhere();
      const open = elsewhere();
      const empty = elsewhere();
      writeFileSync(inside, stage.key, { mode: 0o600 });
      symlinkSync(stage.keyFile, link);
      writeFileSync(open, stage.key);
      chmodSync(open, 0o644);
      writeFileSync(empty, '', { mode: 0o600 });
      const cases = {
        [elsewhere()]: 'is missing',
        [empty]: 'is empty',
        [link]: 'is a link',
        [open]: 'other users',
        [inside]: 'inside the repository',
        'relative/key': 'whole path',
      };
      try {
        for (const [file, why] of Object.entries(cases)) {
          const { code, output } = await startCommand({
            AI_HUB_LIVE_ENABLED: 'true',
            AI_HUB_LIVE_KEY_FILE: file,
          });
          expect([code, why]).toEqual([1, why]);
          expect(output).toContain(why);
          expect(output).not.toContain(stage.key);
          expect(output).not.toContain(file);
        }
      } finally {
        rmSync(inside);
      }
    });
  });

  describe('other people', () => {
    const id = randomUUID();
    const routes = (): [method: string, path: string, body?: object][] => {
      const [request, epoch] = [stage.question(), stage.person.account.epoch];
      return [
        ['GET', '/real'],
        ['POST', '/real/estimates', { request, epoch }],
        ['POST', '/real/runs', { request, epoch, estimateId: id }],
        ['POST', '/real/stop'],
        ['GET', '/real/held'],
        ['POST', `/real/held/${id}/settle`, { billedMicroIdr: 1 }],
      ];
    };
    const tryAll = async (who: Browser, change = (body: object) => body) => {
      const answered: Record<string, { status: number; text: string }> = {};
      for (const [method, path, body] of routes()) {
        const response = await who.send(method, path, body && change(body));
        const name = `${method} ${path.replace(id, ':id')}`;
        answered[name] = { status: response.status, text: await response.text() };
      }
      return answered;
    };

    it('who are signed out get nothing but 401', async () => {
      await stage.approve();
      for (const { status, text } of Object.values(await tryAll(stage.server.browser()))) {
        expect(status).toBe(401);
        expect(text).not.toMatch(/approval|MicroIdr|gpt-6/);
      }
      expect((await stage.status()).offReason).toBeNull();
    });

    it('who are signed in are refused on every route, and learn nothing', async () => {
      await stage.approve();
      const { id: held } = await askHeld();
      const state = await stage.status();
      const own = (body: object) =>
        'epoch' in body ? { ...body, epoch: stranger.account.epoch } : body;
      for (const { status, text } of Object.values(await tryAll(stranger, own))) {
        expect(status).toBe(403);
        expect(text).not.toMatch(/approvalId|MicroIdr|gpt-6|settled|calls|openai/);
      }
      expect((await settle(stranger, held, 0)).status).toBe(403);
      // The named person is no administrator either.
      expect((await settle(stage.person, held, 0)).status).toBe(403);
      expect((await stage.person.send('POST', '/real/stop')).status).toBe(403);
      expect((await stage.person.send('GET', '/real/held')).status).toBe(403);
      expect(await stage.status()).toEqual(state);
    });

    it('who administrate see the numbers, but ask nothing and see no person or question', async () => {
      await stage.approve();
      const { job } = await askHeld(stopsThenBreaks);
      const own = (body: object) =>
        'epoch' in body ? { ...body, epoch: second.account.epoch } : body;
      const answered = await tryAll(second, own);
      expect(answered['GET /real']?.status).toBe(200);
      expect(answered['POST /real/estimates']?.status).toBe(403);
      expect(answered['POST /real/runs']?.status).toBe(403);
      expect(answered['GET /real/held']?.status).toBe(200);
      for (const { text } of Object.values(answered)) {
        for (const secret of [
          stage.person.account.id,
          job.id,
          QUESTION,
          ANSWER,
          stage.person.email,
        ])
          expect(text).not.toContain(secret);
      }
      for (const path of [`/runs/${job.id}`, `/runs/${job.id}/events`]) {
        expect((await second.send('GET', path)).status).toBe(404);
        expect((await stranger.send('GET', path)).status).toBe(404);
      }
    });

    it('cannot use the estimate of the named person, nor send from another page', async () => {
      await stage.approve();
      const prepared = await stage.prepare();
      const sent = await sentDuring(async () => {
        const { status } = await stranger.send('POST', '/real/runs', {
          ...prepared,
          epoch: stranger.account.epoch,
        });
        expect(status).toBe(403);
        for (const origin of ['http://evil.example', 'null']) {
          const response = await stage.person.send('POST', '/real/runs', prepared, { origin });
          expect(response.status).toBe(403);
          const stop = await second.send('POST', '/real/stop', undefined, { origin });
          expect(stop.status).toBe(403);
        }
      });
      expect(sent).toBe(0);
      expect(await stage.status()).toMatchObject({ offReason: null, calls: 0 });
    });

    const stopsThenBreaks: Behaviour = (response) => {
      stopsHalfway(response);
      setTimeout(() => response.destroy(), 100);
    };
  });

  describe('an unknown cost', () => {
    it('is nowhere a zero, and the task says so', async () => {
      await stage.approve();
      const { job } = await askHeld();
      const events = await stage.person.json<{ runs: { events: RunEvent[]; job?: Job }[] }>(
        'GET',
        '/me/data?include=real-runs',
      );
      const text = JSON.stringify(
        events.runs.filter((run) => JSON.stringify(run).includes(job.id)),
      );
      expect(text).toContain('UNKNOWN_USAGE');
      expect(text).not.toMatch(/usage\.reported|"amountMicroIdr":0|"charge"|simulatedCredits":0/);
      expect((await stage.status()).held).toEqual(HELD);
      const [held] = (await stage.held()).filter(
        ({ amountMicroIdr }) => amountMicroIdr === HIGHEST,
      );
      expect(held?.reportedMicroIdr).toBeNull();
    });
  });

  describe('during a call', () => {
    const begin = async () => {
      await stage.approve();
      stage.provider.behaviour = stopsHalfway;
      const job = await stage.ask();
      await expect.poll(() => stage.provider.open()).toBe(1);
      return job;
    };
    const isHeld = async () => {
      await expect.poll(async () => (await stage.status()).held).toEqual(HELD);
      expect(stage.provider.open()).toBe(0);
    };

    it('the deletion of its content holds the money', async () => {
      const job = await begin();
      const response = await stage.person.send('DELETE', `/runs/${job.id}/content`);
      // Either it ends the call first, or it has to wait for its end.
      if (!response.ok) await stage.person.send('POST', `/runs/${job.id}/cancel`);
      await isHeld();
    });

    it.each(['before', 'after'] as const)(
      'a stop that breaks %s its commit is no success, and works when it is repeated',
      async (moment) => {
        await begin();
        stage.server.breakNextCommit('INSERT INTO real_approval_ends', moment);
        const first = await stage.server.admin.send('POST', '/real/stop');
        expect(first.ok).toBe(false);
        expect((await stage.server.admin.send('POST', '/real/stop')).ok).toBe(true);
        await isHeld();
        expect((await stage.status()).offReason).toBe('stopped');
      },
    );

    it('the end of the access holds the money and closes the connection', async () => {
      await begin();
      await stage.owner.query('UPDATE accounts SET access_ends_at = now() WHERE id = $1', [
        stage.person.account.id,
      ]);
      try {
        await isHeld();
      } finally {
        await stage.owner.query(
          "UPDATE accounts SET access_ends_at = now() + interval '20 days' WHERE id = $1",
          [stage.person.account.id],
        );
        before = await simulatedMoney(stage.owner);
      }
    });
  });

  it('keep the money of a person who deletes everything after a held call', async () => {
    const own = await createStage();
    try {
      await own.enter(inputsOf());
      await own.approve();
      own.provider.behaviour = stopsHalfway;
      const job = await own.ask();
      await expect.poll(() => own.provider.open()).toBe(1);
      expect((await own.person.send('DELETE', '/me/data')).status).toBe(409);
      expect(own.provider.open()).toBe(1);
      await own.person.json('POST', `/runs/${job.id}/cancel`);
      expect((await own.person.send('DELETE', '/me/data')).ok).toBe(true);
      await expect.poll(async () => (await own.status()).held).toEqual(HELD);
      expect(own.provider.open()).toBe(0);
      expect(await own.server.dump()).not.toContain(ANSWER);
      const [held] = await own.held();
      const booked = await own.server.admin.send('POST', `/real/held/${held?.id}/settle`, {
        billedMicroIdr: COST,
      });
      expect(booked.ok).toBe(true);
      expect(await own.status()).toMatchObject({ settledMicroIdr: COST, reservedMicroIdr: 0 });
      expect(await auditReal(own.owner)).toEqual([]);
    } finally {
      await own.stop();
    }
  });

  it('leave the key and the question nowhere after all of that', async () => {
    await stage.approve();
    await stage.ended(await stage.ask());
    await askHeld((response) => response.writeHead(400).end(`${stage.key} ${QUESTION}`));
    const exports = await Promise.all(
      ['/me/data', '/me/data?include=real-runs'].map(async (path) =>
        (await stage.person.send('GET', path)).text(),
      ),
    );
    const places = {
      log: stage.server.log.join('\n'),
      database: await stage.server.dump(),
      exports: exports.join('\n'),
      state: JSON.stringify([await stage.status(), await stage.held()]),
    };
    // Otherwise the search itself could find nothing.
    expect(places.database).toContain(ANSWER);
    expect(exports[0]).not.toContain(ANSWER);
    expect(exports[1]).toContain(ANSWER);
    expect(places.log).toContain('real.call_ended');
    const secrets = [stage.key, stage.key.slice(8, 28), QUESTION, 'QA 5517', stage.keyFile];
    for (const [place, text] of Object.entries(places)) {
      for (const [index, secret] of secrets.entries()) {
        for (const form of [secret, encodeURIComponent(secret), btoa(secret).slice(0, -4)]) {
          expect([place, index, text.includes(form)]).toEqual([place, index, false]);
        }
      }
    }
    expect(places.log).not.toContain(ANSWER);
    expect(stage.provider.questions.at(-1)?.body).toContain(QUESTION);
    expect(stage.provider.questions.at(-1)?.body).not.toContain(stage.person.account.id);
  });

  it('do not exist after a normal start', async () => {
    const plain = await createTestServer();
    try {
      for (const [method, path] of [
        ['GET', '/real'],
        ['POST', '/real/estimates'],
        ['POST', '/real/runs'],
        ['POST', '/real/stop'],
        ['GET', '/real/held'],
        ['POST', `/real/held/${randomUUID()}/settle`],
      ] as const) {
        const [real, unknown] = [
          await plain.admin.send(method, path, method === 'POST' ? {} : undefined),
          await plain.admin.send(method, '/no-such-route', method === 'POST' ? {} : undefined),
        ];
        expect([path, real.status]).toEqual([path, 404]);
        const { requestId: _one, ...first } = (await real.json()) as Record<string, unknown>;
        const { requestId: _two, ...other } = (await unknown.json()) as Record<string, unknown>;
        expect(first).toEqual(other);
      }
      const request = taskRequest('answer', {
        mode: 'live',
        maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: HIGHEST },
      });
      const { epoch } = plain.admin.account;
      const { ok } = await plain.admin.send('POST', '/estimates', { request, epoch });
      expect(ok).toBe(false);
      const job = await start(plain.admin, taskRequest('answer'));
      expect((await plain.admin.events(job.id)).at(-1)?.kind).toBe('run.completed');
    } finally {
      await plain.stop();
    }
  });

  it('leave no file with the key or the question in the temporary folder', () => {
    const own = join(stage.keyFile, '..');
    const names = readdirSync(tmpdir()).filter((name) => /qa7/.test(name));
    expect(names.every((name) => own.endsWith(name) || name.startsWith('ai-hub-qa7-key-'))).toBe(
      true,
    );
  });
});

/** An adapter of this test, to be late in every way that ADR-027 names. */
type Late = 'end' | 'closing' | 'both in time';
const lateConnection = (script: { current: Late }, times: { end: number; close: number }) => {
  const connection: RealConnection = {
    provider: 'openai',
    callMs: 20_000,
    hasUsableKey: () => true,
    createProvider: () => ({
      highestCostOf: () => ({ price: 'bounded', amountMicroIdr: HIGHEST, priceVersion: 'qa' }),
      stream: async function* (request, signal, { mark }) {
        const base = { runId: randomUUID(), timestamp: new Date().toISOString() };
        const messageId = randomUUID();
        yield {
          ...base,
          seq: 1,
          kind: 'run.started',
          payload: { modelId: request.modelId, mode: 'live' },
        };
        if (!(await mark())) return;
        yield { ...base, seq: 2, kind: 'text.delta', payload: { messageId, text: ANSWER } };
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        await pause(times.end);
        yield {
          ...base,
          seq: 3,
          kind: 'usage.reported',
          payload: {
            usage: {
              providerRequestId: null,
              reportedAt: new Date().toISOString(),
              inputTokens: 1,
              outputTokens: 1,
              reasoningTokens: 0,
              cachedInputTokens: 0,
              toolCharge: null,
              totalCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: COST },
              priceVersion: 'qa',
              status: 'confirmed',
            },
          },
        };
        yield { ...base, seq: 4, kind: 'run.completed', payload: { messageId } };
        await pause(times.close);
        // It never closes at all.
        if (script.current === 'closing') await new Promise(() => undefined);
      },
    }),
  };
  return connection;
};

describe.skipIf(!canRunPostgres)('the second after a stop', { timeout: 60_000 }, () => {
  it.each<[Late, number, number, boolean]>([
    ['both in time', 300, 200, true],
    ['closing', 900, 0, false],
    ['closing', 0, 0, false],
    ['end', 1_300, 0, false],
    // Each part alone is shorter than a second, and both together are not.
    ['both in time', 700, 700, false],
  ])('with "%s" after %i and %i ms', async (late, end, close, isKnown) => {
    const stage = await createStage(lateConnection({ current: late }, { end, close }));
    try {
      const approval: Partial<LiveApproval> = {};
      await stage.approve(approval);
      const job = await stage.ask();
      await expect
        .poll(
          async () =>
            (
              await stage.owner.query(
                "SELECT FROM run_events WHERE event ->> 'kind' = 'text.delta'",
              )
            ).rowCount,
        )
        .toBe(1);
      const since = performance.now();
      await stage.server.admin.json('POST', '/real/stop');
      const answered = performance.now() - since;
      await stage.ended(job);
      const took = performance.now() - since;
      expect(answered).toBeLessThan(400);
      expect(took).toBeLessThan(1_350);
      expect(await stage.status()).toMatchObject({
        settledMicroIdr: isKnown ? COST : 0,
        reservedMicroIdr: isKnown ? 0 : HIGHEST,
      });
      expect(await auditReal(stage.owner)).toEqual([]);
    } finally {
      await stage.stop();
    }
  });
});

it('the separate calculation of this check is right by hand', () => {
  // 60 × 0.10 + 30 × 0.01 + 25 × 0.50 = 18.8 millionths of a dollar, × 1.11 × 21,000.
  expect(COST).toBe(438_228);
  expect(rupiahOf([[1, '0.0000188', 1]], EXTRA)).toBe(438_228n);
});
