import { canRunPostgres } from '../../storage/test/cluster.ts';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEngine } from '../../../apps/api/src/engine.ts';
import {
  createFakeBrowser,
  createTestServer,
  type TestServer,
} from '../../../apps/api/test/support.ts';
import { DeletionNotNotedError } from '../src/session.ts';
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
    server = await createTestServer({
      engine: createEngine({ pauseMs: 5, browser: createFakeBrowser() }),
    });
  }, 60_000);
  afterEach(async () => {
    await Promise.all(profiles.splice(0).map((profile) => profile.close()));
  });
  afterAll(() => server.stop());

  it('redeems an invite, signs out and signs in again', async () => {
    const profile = newProfile();
    const tab = await profile.openTab();
    expect(tab.view()).toEqual({ status: 'signed_out', reason: null });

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
    await expect.poll(two.view).toEqual({ status: 'signed_out', reason: 'ended' });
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
    /** Without the day on which the server deletes an account that is still in use. */
    const notesIn = ({ storage }: Profile): readonly string[] =>
      [...storage.keys()].filter((key) => key.startsWith('ai-hub.server.deletion.'));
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
      expect(tab.view()).toEqual({ status: 'signed_out', reason: 'deleted' });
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
      expect(notesIn(profile)).toEqual([]);
      await client.cancel(id);
    });

    it('and says so if the browser keeps its part', async () => {
      const { profile, tab, epoch } = await prepare();
      profile.stuckStores.add(epoch);
      await tab.session.deleteAccount();
      expect(tab.view()).toMatchObject({ reason: 'deleted' });
      expect(tab.session.pending.get()).toMatchObject([{ epoch, isConfirmed: true }]);
      await expect(tab.session.deleteLeftovers(epoch)).rejects.toThrow();
      // A reload does not forget it.
      const next = await profile.openTab();
      expect(next.view()).toMatchObject({ reason: 'deleted' });
      expect(next.session.pending.get()).toMatchObject([{ epoch, isConfirmed: true }]);
      profile.repair();
      await next.session.deleteLeftovers(epoch);
      expect(next.view()).toMatchObject({ reason: 'deleted' });
      expect(next.session.pending.get()).toEqual([]);
      await expect.poll(tab.session.pending.get).toEqual([]);
      expect(profile.stores.has(epoch)).toBe(false);
      expect(profile.storage.size).toBe(0);
    });

    it('later in the browser, if the page was closed after the confirmation', async () => {
      const { profile, tab, epoch } = await prepare();
      profile.stuckStores.add(epoch);
      await tab.session.deleteAccount();
      await profile.closeTab(tab);
      profile.repair();
      const next = await profile.openTab();
      expect(next.view()).toEqual({ status: 'signed_out', reason: 'deleted' });
      expect(next.session.pending.get()).toEqual([]);
      expect(profile.stores.has(epoch)).toBe(false);
    });

    /** Ends the session on the server, as its expiry does, before the next request. */
    const expire = (profile: Profile): void => {
      profile.network.cookie = '';
    };

    it('and keeps the browser data if the answer of the server is lost', async () => {
      const { profile, tab, person, epoch } = await prepare();
      profile.fail(/^DELETE/, 'unanswered');
      await tab.session.deleteAccount();
      expect(tab.view()).toEqual({ status: 'signed_out', reason: 'deletion_unconfirmed' });
      expect(tab.session.pending.get()).toMatchObject([{ epoch, isConfirmed: false }]);
      expect(profile.stores.has(epoch)).toBe(true);
      // The account is gone, but a refused sign-in is no proof of that either.
      await expect(tab.session.signIn(person)).rejects.toMatchObject({
        data: { code: 'INVALID_INPUT' },
      });
      const next = await profile.openTab();
      expect(next.view()).toEqual({ status: 'signed_out', reason: null });
      expect(next.session.pending.get()).toMatchObject([{ epoch, isConfirmed: false }]);
      expect(profile.stores.has(epoch)).toBe(true);

      // Only the person decides about the last copy.
      await next.session.deleteLeftovers(epoch);
      expect(next.view()).toEqual({ status: 'signed_out', reason: 'local_deleted' });
      expect(next.session.pending.get()).toEqual([]);
      expect(profile.stores.has(epoch)).toBe(false);
      expect(profile.storage.size).toBe(0);
    });

    it('not at all if the request is lost and the session expires', async () => {
      const { profile, tab, person, epoch } = await prepare();
      profile.fail(/^DELETE/, 'lost');
      profile.onRequest(/^DELETE/, () => expire(profile));
      await tab.session.deleteAccount();
      expect(tab.view()).toEqual({ status: 'signed_out', reason: 'deletion_unconfirmed' });
      expect(profile.stores.has(epoch)).toBe(true);

      // The account still exists, with everything in this browser.
      await tab.session.signIn(person);
      expect(tab.client().account.epoch).toBe(epoch);
      expect((await tab.client().loadState()).messages).toHaveLength(2);
      expect(tab.session.pending.get()).toEqual([]);
      expect(notesIn(profile)).toEqual([]);
      await tab.session.deleteAccount();
      expect(tab.view()).toEqual({ status: 'signed_out', reason: 'deleted' });
      expect(profile.stores.has(epoch)).toBe(false);
    });

    it.each(['lost', 'unanswered'] as const)(
      'and keeps the browser data if every try is %s and the page closes',
      async (trouble) => {
        const { profile, tab, epoch } = await prepare();
        profile.fail(/^DELETE/, trouble, 1);
        profile.fail(/^DELETE/, 'lost', 2);
        await expect(tab.session.deleteAccount()).rejects.toMatchObject({
          data: { code: 'SERVER_FAILED' },
        });
        await profile.closeTab(tab);
        expire(profile);
        const next = await profile.openTab();
        expect(next.view()).toEqual({ status: 'signed_out', reason: null });
        expect(next.session.pending.get()).toMatchObject([{ epoch, isConfirmed: false }]);
        expect(profile.stores.has(epoch)).toBe(true);
      },
    );

    it('not if the server never got the request', async () => {
      const { profile, tab, person, epoch } = await prepare();
      profile.fail(/^DELETE/, 'lost', 3);
      await expect(tab.session.deleteAccount()).rejects.toThrow();
      await expect.poll(() => tab.session.connection.get()).toBe('ok');
      expect(tab.view().status).toBe('signed_in');
      expect(tab.session.pending.get()).toEqual([]);
      expect(profile.stores.has(epoch)).toBe(true);
      // Signing out proves that the account was there.
      await tab.session.signOut();
      expect(tab.view()).toEqual({ status: 'signed_out', reason: 'signed_out' });
      expect(tab.session.pending.get()).toEqual([]);
      await tab.session.signIn(person);
      expect((await tab.client().loadState()).messages).toHaveLength(2);
    });

    it('and does not delete the data of an account that is signed in elsewhere', async () => {
      const { profile, tab, person, epoch } = await prepare();
      profile.fail(/^DELETE/, 'lost');
      profile.onRequest(/^DELETE/, () => expire(profile));
      await tab.session.deleteAccount();
      // Another program of this browser signs in, without a signal.
      const { email, password } = person;
      const answer = await profile.network.send('POST', '/auth/sign-in', { email, password });
      expect(answer.status).toBe(200);
      await tab.session.deleteLeftovers(epoch);
      expect(tab.view()).toMatchObject({ status: 'signed_in', account: { epoch } });
      expect(profile.stores.has(epoch)).toBe(true);
    });

    it.each([
      ['is full', ['write']],
      ['is blocked', ['read', 'write', 'remove']],
      ['loses everything', ['lose']],
    ] as const)('not if the storage for the note %s', async (_name, faults) => {
      const { profile, tab, person, epoch } = await prepare();
      for (const fault of faults) profile.brokenStorage.add(fault);
      await expect(tab.session.deleteAccount()).rejects.toBeInstanceOf(DeletionNotNotedError);
      // The server was never asked, and both sides still have everything.
      expect(profile.requests.filter(({ method }) => method === 'DELETE')).toEqual([]);
      expect(tab.view()).toMatchObject({ status: 'signed_in', account: { epoch } });
      expect((await tab.client().loadState()).messages).toHaveLength(2);
      expect(tab.session.pending.get()).toEqual([]);
      profile.repair();
      await tab.session.signOut();
      expect(tab.view()).toEqual({ status: 'signed_out', reason: 'signed_out' });
      await tab.session.signIn(person);
      expect((await tab.client().loadState()).messages).toHaveLength(2);

      await tab.session.deleteAccount();
      expect(tab.view()).toEqual({ status: 'signed_out', reason: 'deleted' });
      expect(profile.stores.has(epoch)).toBe(false);
      expect(profile.storage.size).toBe(0);
    });

    it('also if the browser cannot store the confirmation', async () => {
      const { profile, tab, epoch } = await prepare();
      profile.onAnswer(/^DELETE/, () => profile.brokenStorage.add('write'));
      await tab.session.deleteAccount();
      expect(tab.view()).toEqual({ status: 'signed_out', reason: 'deleted' });
      expect(profile.stores.has(epoch)).toBe(false);
      expect(profile.storage.size).toBe(0);
    });

    it('and still knows what is left if neither the confirmation nor the clean-up worked', async () => {
      const { profile, tab, epoch } = await prepare();
      profile.stuckStores.add(epoch);
      profile.onAnswer(/^DELETE/, () => profile.brokenStorage.add('write'));
      await tab.session.deleteAccount();
      expect(tab.view()).toEqual({ status: 'signed_out', reason: 'deleted' });
      expect(tab.session.pending.get()).toMatchObject([{ epoch, isConfirmed: true }]);
      await profile.closeTab(tab);

      // Without the confirmation, the new page claims less, and it deletes nothing by itself.
      profile.repair();
      const next = await profile.openTab();
      expect(next.view()).toEqual({ status: 'signed_out', reason: null });
      expect(next.session.pending.get()).toMatchObject([{ epoch, isConfirmed: false }]);
      expect(profile.stores.has(epoch)).toBe(true);
      await next.session.deleteLeftovers(epoch);
      expect(next.view()).toEqual({ status: 'signed_out', reason: 'local_deleted' });
      expect(profile.stores.has(epoch)).toBe(false);
      expect(profile.storage.size).toBe(0);
    });

    it('only after every other tab has closed it', async () => {
      const { profile, tab, epoch } = await prepare();
      const other = await profile.openTab();
      const client = other.client();
      const seen: string[] = [];
      profile.onDeleteStore(() => seen.push(other.view().status));
      await tab.session.deleteAccount();
      expect(seen).toEqual(['loading']);
      await expect(client.resetState()).rejects.toMatchObject({ data: { code: 'NOT_SIGNED_IN' } });
      expect(client.isOpen()).toBe(false);
      await expect.poll(other.view).toEqual({ status: 'signed_out', reason: 'ended' });
      expect(profile.stores.has(epoch)).toBe(false);
      expect(profile.storage.size).toBe(0);
    });

    it('and says so while a tab that hears nothing still shows it', async () => {
      const { profile, tab, epoch } = await prepare();
      const deaf = await profile.openTab({ isDeaf: true });
      await tab.session.deleteAccount();
      expect(tab.view()).toEqual({ status: 'signed_out', reason: 'deleted' });
      expect(tab.session.pending.get()).toMatchObject([{ epoch, isConfirmed: true }]);
      await expect(tab.session.deleteLeftovers(epoch)).rejects.toMatchObject({
        data: { code: 'SERVER_FAILED' },
      });
      // What that tab still stores is found later.
      await deaf.client().resetState();
      expect(profile.stores.has(epoch)).toBe(true);

      await profile.closeTab(deaf);
      await tab.session.deleteLeftovers(epoch);
      expect(tab.session.pending.get()).toEqual([]);
      expect(profile.stores.has(epoch)).toBe(false);
      expect(profile.storage.size).toBe(0);
    });

    it('without forgetting the unfinished deletion of another one', async () => {
      const { profile, tab, epoch: first } = await prepare();
      profile.stuckStores.add(first);
      await tab.session.deleteAccount();

      await tab.session.redeem(await newPerson(server));
      const second = tab.client().account.epoch;
      // The next person can still finish it.
      expect(tab.session.pending.get()).toMatchObject([{ epoch: first }]);
      profile.stuckStores.add(second);
      await tab.session.deleteAccount();
      await profile.closeTab(tab);

      const next = await profile.openTab();
      const epochs = () => next.session.pending.get().map(({ epoch }) => epoch);
      expect(epochs()).toEqual([first, second]);
      await next.session.redeem(await newPerson(server));
      const third = next.client().account.epoch;

      profile.stuckStores.delete(second);
      await next.session.deleteLeftovers(second);
      expect(epochs()).toEqual([first]);
      await expect(next.session.deleteLeftovers(first)).rejects.toThrow();
      expect(epochs()).toEqual([first]);
      profile.repair();
      await next.session.deleteLeftovers(first);
      expect(epochs()).toEqual([]);
      expect([...profile.stores.keys()]).toEqual([third]);
      expect(next.view()).toMatchObject({ status: 'signed_in', account: { epoch: third } });
      expect(notesIn(profile)).toEqual([]);
    });
  });

  it('opens an account again whose data was cleared by hand, but no old page creates it', async () => {
    const profile = newProfile();
    const tab = await profile.openTab();
    await tab.session.redeem(await newPerson(server));
    const old = tab.client();
    await collect(old, (await begin(old, task('Halo'))).id);
    const { epoch, draft } = await old.loadState();
    profile.stores.clear();
    await expect(old.saveDraft({ draft: { ...draft, text: 'Late' }, epoch })).rejects.toThrow();
    await expect.poll(() => tab.view().status === 'signed_in' && tab.client() !== old).toBe(true);
    expect(await tab.client().loadState()).toMatchObject({ messages: [], draft: { text: '' } });
    expect(old.isOpen()).toBe(false);

    // Without a session, nothing brings the data back.
    profile.stores.clear();
    profile.network.cookie = '';
    await expect(tab.client().loadState()).rejects.toThrow();
    await expect.poll(tab.view).toEqual({ status: 'signed_out', reason: 'ended' });
    expect(profile.stores.size).toBe(0);
  });

  it('keeps an unknown note about a deletion from doing anything', async () => {
    const profile = newProfile();
    const epoch = randomUUID();
    profile.storage.set(`ai-hub.server.deletion.${epoch}`, JSON.stringify({ epoch }));
    profile.storage.set('ai-hub.server.deletion.other', 'no JSON');
    const tab = await profile.openTab();
    expect(tab.view()).toEqual({ status: 'signed_out', reason: null });
  });
});
