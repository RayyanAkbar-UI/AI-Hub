import { simulatedCredits } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from '../../../apps/api/test/support.ts';
import { createPool } from '../../storage/src/index.ts';
import { canRunPostgres } from '../../storage/test/cluster.ts';
import { begin, createProfile, newPerson, task, type Profile } from './support.ts';
import { createTroubledEngine } from './troubled-engine.ts';

const soon = (): string => new Date(Date.now() + 3_600_000).toISOString();

describe.skipIf(!canRunPostgres)('administration and access', { timeout: 30_000 }, () => {
  let server: TestServer;
  let owner: ReturnType<typeof createPool>;
  const profiles: Profile[] = [];
  const newProfile = (): Profile => {
    const profile = createProfile(server);
    profiles.push(profile);
    return profile;
  };
  beforeAll(async () => {
    server = await createTestServer({ engine: createTroubledEngine(5) });
    owner = createPool({ url: server.cluster.ownerUrl, maxConnections: 1 });
  }, 60_000);
  afterEach(async () => {
    await Promise.all(profiles.splice(0).map((profile) => profile.close()));
  });
  afterAll(async () => {
    await owner.end();
    await server.stop();
  });

  const openAsAdmin = async () => {
    const profile = newProfile();
    const tab = await profile.openTab();
    const { email, password } = server.admin;
    await tab.session.signIn({ email, password });
    const { administration } = tab.client();
    if (!administration) throw new Error('An administrator needs it');
    return { profile, tab, administration };
  };
  const openAsTester = async () => {
    const profile = newProfile();
    const tab = await profile.openTab();
    await tab.session.redeem(await newPerson(server));
    return { profile, tab };
  };
  const inviteOf = async (accountId: string): Promise<string> => {
    const { rows } = await owner.query<{ id: string }>(
      'SELECT id FROM invites WHERE used_by = $1',
      [accountId],
    );
    return rows[0]?.id ?? '';
  };

  it('is there for an administrator only', async () => {
    const { tab } = await openAsTester();
    expect(tab.client().administration).toBeUndefined();
    const { administration } = await openAsAdmin();
    await expect(administration.readBudget()).resolves.toMatchObject({ integrity: 'consistent' });
  });

  it('pauses and goes on, also if an answer is lost, and tells the credits page', async () => {
    const { profile, tab, administration } = await openAsAdmin();
    const { statement } = tab.client();
    profile.fail(/^POST \/admin\/beta\/pause/, 'unanswered');
    expect((await administration.setPaused(true)).pauseReason).toBe('administrator');
    await expect.poll(() => statement.get()?.isPaused).toBe(true);
    expect((await administration.setPaused(false)).pauseReason).toBeNull();
    await expect.poll(() => statement.get()?.isPaused).toBe(false);
  });

  it('stops the tasks of everybody', async () => {
    const { profile, tab } = await openAsTester();
    const { administration } = await openAsAdmin();
    const client = tab.client();
    const job = await begin(client, task('hang'));
    expect((await administration.stopAll()).pauseReason).toBe('administrator');
    const stored = await profile.network.json('GET', `/runs/${job.id}`);
    await administration.setPaused(false);
    expect(stored).toMatchObject({ status: 'cancelled' });
  });

  it('books held credits once, and refuses another amount', async () => {
    const { tab } = await openAsTester();
    const { profile, administration } = await openAsAdmin();
    await begin(tab.client(), task('no-usage'));
    await expect.poll(async () => (await administration.readHeld()).length).toBe(1);
    const [held] = await administration.readHeld();
    const id = held?.id ?? '';
    await expect(administration.settle(id, 1_000)).rejects.toMatchObject({
      data: { code: 'INVALID_INPUT' },
    });
    profile.fail(/^POST \/admin\/beta\/held/, 'unanswered');
    expect(await administration.settle(id, 2)).toEqual([]);
    await expect(administration.settle(id, 3)).rejects.toMatchObject({
      data: { code: 'INVALID_INPUT' },
    });
    await tab.client().refreshCredits();
    expect(tab.client().statement.get()?.balance).toMatchObject({ reserved: 0, settled: 2 });
  });

  it('never makes a second invite if the answer to the first is lost', async () => {
    const { profile, administration } = await openAsAdmin();
    const before = (await administration.readInvites()).length;
    profile.fail(/^POST \/admin\/beta\/invites/, 'unanswered');
    const input = { credits: simulatedCredits(5), expiresAt: soon() };
    await expect(administration.createInvite(input)).rejects.toMatchObject({
      data: { code: 'SERVER_FAILED' },
    });
    const after = await administration.readInvites();
    expect(after).toHaveLength(before + 1);
    // It can be found and cancelled, however often it is asked.
    const id = after[0]?.id ?? '';
    for (let round = 0; round < 2; round += 1) {
      const invites = await administration.revoke(id);
      expect(invites.find((invite) => invite.id === id)?.state).toBe('revoked');
    }
    await expect(administration.revoke(randomUUID())).rejects.toMatchObject({
      data: { code: 'INVALID_INPUT' },
    });
    await expect(
      administration.revoke(await inviteOf(server.admin.account.id)),
    ).rejects.toMatchObject({ data: { details: { reason: 'last_administrator' } } });
  });

  it('learns from a refusal that the access has ended, and stays signed in', async () => {
    const { tab } = await openAsTester();
    const { access } = tab.session;
    expect(access.get()).toMatchObject({ state: 'active' });
    const client = tab.client();
    await owner.query(
      "UPDATE accounts SET access_ends_at = now() - interval '1 second' WHERE id = $1",
      [client.account.id],
    );
    await expect(begin(client, task('Halo'))).rejects.toMatchObject({
      data: { code: 'FORBIDDEN', details: { reason: 'access_ended' } },
    });
    await expect.poll(() => access.get()?.state).toBe('expired');
    expect(tab.client()).toBe(client);
    await expect(tab.session.exportData()).resolves.toMatchObject({
      server: { account: { access: { state: 'expired' } } },
    });
  });

  it('asks again when it is told to', async () => {
    const { tab } = await openAsTester();
    await owner.query(
      "UPDATE accounts SET access_ends_at = now() - interval '1 second' WHERE id = $1",
      [tab.client().account.id],
    );
    await tab.session.refreshAccess();
    expect(tab.session.access.get()?.state).toBe('expired');
  });

  it('says after the next sign-in that an administrator has ended the access', async () => {
    const profile = newProfile();
    const tab = await profile.openTab();
    const person = await newPerson(server);
    await tab.session.redeem(person);
    const { administration } = await openAsAdmin();
    const id = await inviteOf(tab.client().account.id);
    const invites = await administration.revoke(id);
    expect(invites.find((invite) => invite.id === id)?.state).toBe('ended');
    await expect(begin(tab.client(), task('Halo'))).rejects.toMatchObject({
      data: { code: 'NOT_SIGNED_IN' },
    });
    await expect.poll(() => tab.view()).toMatchObject({ status: 'signed_out', reason: 'ended' });
    await tab.session.signIn(person);
    expect(tab.session.access.get()?.state).toBe('revoked');
  });
});
