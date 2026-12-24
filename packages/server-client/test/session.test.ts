import { canRunPostgres } from '../../storage/test/cluster.ts';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEngine } from '../../../apps/api/src/engine.ts';
import { createTestServer, type TestServer } from '../../../apps/api/test/support.ts';
import { begin, collect, createProfile, newPerson, task, type Profile } from './support.ts';

describe.skipIf(!canRunPostgres)('the session of a browser', () => {
  let server: TestServer;
  const profiles: Profile[] = [];
  const newProfile = (): Profile => {
    const profile = createProfile(server);
    profiles.push(profile);
    return profile;
  };
  beforeAll(async () => {
    server = await createTestServer({ engine: createEngine({ pauseMs: 5 }) });
  }, 60_000);
  afterEach(async () => {
    await Promise.all(profiles.splice(0).map((profile) => profile.close()));
  });
  afterAll(() => server.stop());

  it('redeems an invite, signs out and signs in again', async () => {
    const profile = newProfile();
    const tab = await profile.openTab();
    expect(tab.view()).toEqual({ status: 'signed_out', reason: null, hasLeftovers: false });

    const person = await newPerson(server);
    await tab.session.redeem(person);
    expect(tab.view()).toMatchObject({ status: 'signed_in', account: { mode: 'mock' } });

    await tab.session.signOut();
    expect(tab.view()).toMatchObject({ status: 'signed_out', reason: 'signed_out' });

    await expect(tab.session.signIn({ ...person, password: 'not the password' })).rejects.toThrow();
    expect(tab.view()).toMatchObject({ status: 'signed_out' });
    await tab.session.signIn(person);
    expect(tab.view().status).toBe('signed_in');
    // Nothing that opens the account is left where a script could read it.
    const kept = JSON.stringify([...profile.storage]);
    for (const secret of [person.password, person.invite, profile.network.cookie]) {
      expect(kept).not.toContain(secret);
    }
  });

  it.each(['lost', 'unanswered'] as const)('redeems an invite once if a try is %s', async (how) => {
    const profile = newProfile();
    const tab = await profile.openTab();
    profile.fail(/^POST \/auth\/invite\/redeem/, how);
    await tab.session.redeem(await newPerson(server));
    expect(tab.view().status).toBe('signed_in');
  });

  it('never shows the conversations of the first person to the second', async () => {
    const profile = newProfile();
    const tab = await profile.openTab();
    const [first, second] = [await newPerson(server), await newPerson(server)];
    await tab.session.redeem(first);
    const old = tab.client();
    await collect(old, (await begin(old, task('Rahasia pertama'))).id);
    await tab.session.signOut();

    await tab.session.redeem(second);
    expect((await tab.client().loadState()).messages).toEqual([]);
    // Nothing of the old page can still read or write.
    await expect(old.loadState()).rejects.toMatchObject({ data: { code: 'NOT_SIGNED_IN' } });
    await tab.session.signOut();

    await tab.session.signIn(first);
    expect((await tab.client().loadState()).messages[0]?.contentParts).toEqual([
      { type: 'text', text: 'Rahasia pertama' },
    ]);
  });

  it('moves every tab to the person who is signed in', async () => {
    const profile = newProfile();
    const [one, two] = [await profile.openTab(), await profile.openTab()];
    await one.session.redeem(await newPerson(server));
    await expect.poll(() => two.view().status).toBe('signed_in');

    await one.session.signOut();
    await expect
      .poll(two.view)
      .toEqual({ status: 'signed_out', reason: 'ended', hasLeftovers: false });
  });

  it('refuses a task from a tab that has not noticed the change', async () => {
    const profile = newProfile();
    const tab = await profile.openTab();
    await tab.session.redeem(await newPerson(server));
    const client = tab.client();
    const { epoch, draft } = await client.loadState();
    const request = task('Untuk orang pertama');
    const { estimateId } = await client.estimate({ request, epoch });

    // Another program of this browser signs somebody else in, without a signal.
    const other = await newPerson(server);
    const response = await profile.network.send('POST', '/auth/invite/redeem', other);
    expect(response.status).toBe(200);
    await expect(
      client.startRun({ request, estimateId, epoch, draftEditId: draft.editId }),
    ).rejects.toMatchObject({ data: { code: 'NOT_SIGNED_IN' } });
    await expect.poll(() => tab.view().status).toBe('signed_in');
    await expect.poll(() => tab.client().account.epoch).not.toBe(client.account.epoch);
    expect(await profile.network.json('GET', '/credits')).toMatchObject({
      balance: { reserved: 0, settled: 0 },
    });
  });

  it('says that a session has ended', async () => {
    const profile = newProfile();
    const tab = await profile.openTab();
    await tab.session.redeem(await newPerson(server));
    profile.network.cookie = '';
    await expect(begin(tab.client(), task('Halo'))).rejects.toMatchObject({
      data: { code: 'NOT_SIGNED_IN' },
    });
    await expect.poll(tab.view).toMatchObject({ status: 'signed_out', reason: 'ended' });
  });

  it('recovers without help once the server answers again', async () => {
    const profile = newProfile();
    profile.fail(/^GET \/me/, 'lost', 1_000);
    const tab = await profile.openTab();
    expect(tab.view().status).toBe('unreachable');
    expect(tab.session.connection.get()).toBe('lost');
    profile.repair();
    await expect.poll(() => tab.view().status).toBe('signed_out');
    expect(tab.session.connection.get()).toBe('ok');
  });

  it('exports the data of the server and of the browser', async () => {
    const profile = newProfile();
    const tab = await profile.openTab();
    const person = await newPerson(server);
    await tab.session.redeem(person);
    const client = tab.client();
    const { id } = await begin(client, task('Untuk salinan'));
    await collect(client, id);
    const data = await tab.session.exportData();
    expect(data.server.email).toBe(person.email);
    expect(data.server.runs.map(({ job }) => job.id)).toEqual([id]);
    expect(data.browser.messages).toHaveLength(2);
    expect(data.browser).not.toHaveProperty('simulatedCreditBalance');
    expect(data.browser).not.toHaveProperty('runs');
  });

  describe('deletes an account', () => {
    const prepare = async () => {
      const profile = newProfile();
      const tab = await profile.openTab();
      const person = await newPerson(server);
      await tab.session.redeem(person);
      const client = tab.client();
      await collect(client, (await begin(client, task('Hapus saya'))).id);
      return { profile, tab, person, client, epoch: client.account.epoch };
    };

    it('on the server and in the browser, for every tab', async () => {
      const { profile, tab, person, epoch } = await prepare();
      const second = await profile.openTab();
      await tab.session.deleteAccount();
      expect(tab.view()).toEqual({ status: 'signed_out', reason: 'deleted', hasLeftovers: false });
      expect(profile.stores.has(epoch)).toBe(false);
      expect(profile.storage.size).toBe(0);
      await expect.poll(() => second.view().status).toBe('signed_out');
      await expect(tab.session.signIn(person)).rejects.toMatchObject({
        data: { code: 'INVALID_INPUT' },
      });
    });

    it('not while a task is running', async () => {
      const { profile, tab, client, epoch } = await prepare();
      const agent = task('Isi formulir', {
        taskType: 'agent',
        toolPolicy: { allowedCapabilities: ['computer'], requireApproval: true },
      });
      const { id } = await begin(client, agent);
      await expect(tab.session.deleteAccount()).rejects.toMatchObject({
        data: { code: 'INVALID_INPUT' },
      });
      expect(tab.view().status).toBe('signed_in');
      expect(profile.stores.has(epoch)).toBe(true);
      expect(profile.storage.size).toBe(0);
      await client.cancel(id);
    });

    it('also if the answer of the server is lost', async () => {
      const { profile, tab, epoch } = await prepare();
      profile.fail(/^DELETE/, 'unanswered');
      await tab.session.deleteAccount();
      expect(tab.view()).toMatchObject({ reason: 'deleted', hasLeftovers: false });
      expect(profile.stores.has(epoch)).toBe(false);
    });

    it('and says so if the browser keeps its part', async () => {
      const { profile, tab, epoch } = await prepare();
      profile.brokenStores.add('delete');
      await tab.session.deleteAccount();
      expect(tab.view()).toMatchObject({ reason: 'deleted', hasLeftovers: true });
      await expect(tab.session.deleteLeftovers()).rejects.toThrow();
      // A reload does not forget it.
      const next = await profile.openTab();
      expect(next.view()).toMatchObject({ reason: 'deleted', hasLeftovers: true });
      profile.repair();
      await next.session.deleteLeftovers();
      expect(next.view()).toMatchObject({ reason: 'deleted', hasLeftovers: false });
      expect(profile.stores.has(epoch)).toBe(false);
    });

    it('later in the browser, if the page was closed too early', async () => {
      const { profile, tab, epoch } = await prepare();
      // The first try deletes the account, but the page never learns it.
      profile.fail(/^DELETE/, 'unanswered', 1);
      profile.fail(/^DELETE/, 'lost', 2);
      await expect(tab.session.deleteAccount()).rejects.toMatchObject({
        data: { code: 'SERVER_FAILED' },
      });
      await profile.closeTab(tab);
      const next = await profile.openTab();
      expect(next.view()).toEqual({
        status: 'signed_out',
        reason: 'deletion_unconfirmed',
        hasLeftovers: false,
      });
      expect(profile.stores.has(epoch)).toBe(false);
    });

    it('not in the browser if the server never got the request', async () => {
      const { profile, tab, epoch } = await prepare();
      profile.fail(/^DELETE/, 'lost', 3);
      await expect(tab.session.deleteAccount()).rejects.toThrow();
      await expect.poll(() => profile.storage.size).toBe(0);
      expect(tab.view().status).toBe('signed_in');
      expect(profile.stores.has(epoch)).toBe(true);
    });
  });

  it('keeps an unknown note about a deletion from doing anything', async () => {
    const profile = newProfile();
    profile.storage.set('ai-hub.server.deletion', JSON.stringify({ epoch: randomUUID() }));
    const tab = await profile.openTab();
    expect(tab.view()).toEqual({ status: 'signed_out', reason: null, hasLeftovers: false });
  });
});
