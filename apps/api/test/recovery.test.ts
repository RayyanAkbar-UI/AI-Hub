import { ErrorSchema, type ErrorCode, type Estimate, type Job, type Uuid } from '@ai-hub/contracts';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CreditStatementSchema } from '../src/contract.ts';
import { createTestServer, redeemBody, start, taskRequest, type TestServer } from './support.ts';

const refusalOf = async (response: Response): Promise<[number, ErrorCode]> => {
  const { code } = ErrorSchema.parse(await response.json());
  return [response.status, code];
};

describe.skipIf(!canRunPostgres)('restart, limits and logs', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await createTestServer({ estimateSeconds: 1 });
  }, 60_000);
  afterAll(() => server.stop());

  it('keeps the session, and ends a run of the time before with its credits reserved', async () => {
    const person = await server.addPerson(100);
    let id: Uuid = '';
    await server.crashDuring(async () => {
      ({ id } = await start(person, taskRequest('ignore-stop')));
      // The first text shows that the work has begun.
      await expect
        .poll(async () => (await person.json<Job>('GET', `/runs/${id}`)).status)
        .toBe('running');
    });
    const job = await person.json<Job>('GET', `/runs/${id}`);
    expect(job).toMatchObject({ status: 'failed', error: { code: 'UNKNOWN_USAGE' } });
    expect((await person.events(id)).at(-1)?.kind).toBe('run.failed');
    const { balance } = CreditStatementSchema.parse(await person.json('GET', '/credits'));
    expect(balance).toEqual({ granted: 100, reserved: 10, settled: 0, available: 90 });
  }, 30_000);

  it('stops runs that say what they used when it is shut down', async () => {
    const person = await server.addPerson(100);
    const { id } = await start(person, taskRequest('wait'));
    await expect.poll(() => server.executor.started).toContain(id);
    await server.restart();
    expect((await person.json<Job>('GET', `/runs/${id}`)).status).toBe('failed');
    const { balance } = CreditStatementSchema.parse(await person.json('GET', '/credits'));
    expect(balance).toMatchObject({ reserved: 0, settled: 0 });
  });

  it('refuses an expired estimate', async () => {
    const person = await server.addPerson(100);
    const { epoch } = person.account;
    const request = taskRequest('answer');
    const { estimateId } = await person.json<Estimate>('POST', '/estimates', { request, epoch });
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const response = await person.send('POST', '/runs', { request, estimateId, epoch });
    expect(await refusalOf(response)).toEqual([409, 'ESTIMATE_EXPIRED']);
  });

  it('slows down guessing of invites and passwords', async () => {
    const { email } = await server.addPerson();
    const guess = 'A'.repeat(43);
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await server
        .browser()
        .send('POST', '/auth/invite/redeem', redeemBody(guess));
      statuses.push(response.status);
    }
    expect(statuses).toEqual([...Array.from({ length: 10 }, () => 400), 429]);
    const attempts = await Promise.all(
      Array.from({ length: 11 }, () =>
        server.browser().send('POST', '/auth/sign-in', { email, password: 'wrong password' }),
      ),
    );
    expect(attempts.filter(({ status }) => status === 429)).toHaveLength(1);
  });

  // Last, so that it sees the lines of everything above.
  it('writes no prompt, address, password, invite, session or database password', async () => {
    const { invite } = await server.invite();
    const body = redeemBody(invite);
    const planted = 'planted-prompt-7421';
    const person = server.browser();
    await person.send('POST', '/auth/invite/redeem', body);
    // The limit of the test before may refuse this one, so another person sends the prompt.
    const sender = server.admin;
    for (const script of ['answer', 'crash', 'refuse'] as const) {
      const { id } = await start(sender, taskRequest(`${script} ${planted}`));
      await sender.events(id);
    }
    await sender.send('POST', '/estimates', { request: planted, epoch: planted });
    await sender.send('GET', `/runs/${planted}?q=${planted}`);
    await sender.send('POST', '/auth/sign-in', { email: sender.email, password: planted });

    const written = server.log.join('\n');
    expect(server.log.length).toBeGreaterThan(20);
    expect(written).toContain('/api/v1/runs/:id');
    const databasePasswords = Object.values(server.env).map((value) =>
      value.startsWith('postgres') ? new URL(value).password : value,
    );
    const session = decodeURIComponent(sender.cookie.split('=')[1] ?? '').split('.')[0] ?? '';
    expect(session.length).toBeGreaterThan(20);
    for (const secret of [
      planted,
      invite,
      body.email,
      body.password,
      body.displayName,
      sender.email,
      sender.password,
      session,
      ...databasePasswords,
    ]) {
      expect(written).not.toContain(secret);
    }
  });
});
