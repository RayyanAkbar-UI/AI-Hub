import { BETA_LIMITS } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from '../../../apps/api/test/support.ts';
import { createPool } from '../../storage/src/index.ts';
import { canRunPostgres } from '../../storage/test/cluster.ts';
import { begin, collect, createProfile, newPerson, task, type Profile } from './support.ts';
import { createTroubledEngine } from './troubled-engine.ts';

const DAY_MS = 86_400_000;
const text = { consentVersion: 'test-1', displayedLocale: 'id' } as const;

describe.skipIf(!canRunPostgres)(
  'what a person gives and what expires',
  { timeout: 30_000 },
  () => {
    let server: TestServer;
    let owner: ReturnType<typeof createPool>;
    const profiles: Profile[] = [];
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

    const open = async () => {
      const profile = createProfile(server);
      profiles.push(profile);
      const tab = await profile.openTab();
      const person = await newPerson(server);
      await tab.session.redeem(person);
      return { profile, tab, person, epoch: tab.client().account.epoch };
    };
    const endAccess = (accountId: string, daysAgo: number) =>
      owner.query(
        'UPDATE accounts SET access_ends_at = now() - make_interval(hours => $2 * 24) WHERE id = $1',
        [accountId, daysAgo],
      );

    it('exports feedback with its explanation, and also from a server of contract 2.10.0', async () => {
      const { profile, tab, epoch } = await open();
      const sent = await tab.session.privacy.sendFeedback(
        { id: randomUUID(), rating: 4, text: 'Jelas' },
        text,
      );
      const older = await profile.openTab({
        // Such a server does not know the question, and answers as if it was not there.
        through: (send) => (input, init) =>
          send(typeof input === 'string' ? input.replace(/\?include=.*$/, '') : input, init),
      });
      for (const isOver of [false, true]) {
        if (isOver) await endAccess(tab.client().account.id, 1);
        expect((await tab.session.exportData()).server.feedback).toEqual([{ ...sent, ...text }]);
        expect((await older.session.exportData()).server.feedback).toEqual([sent]);
      }
      expect(tab.client().account.epoch).toBe(epoch);
    });

    it('switches statistics on and off, also if an answer is lost, in every tab', async () => {
      const { profile, tab } = await open();
      const other = await profile.openTab();
      const { statisticsConsent, privacy } = tab.session;
      expect(statisticsConsent.get()).toBeNull();
      profile.fail(/^PUT \/consents\/usage/, 'unanswered');
      await privacy.setStatistics(true, text);
      expect(statisticsConsent.get()).toMatchObject({ ...text, revokedAt: null });
      await expect.poll(other.session.statisticsConsent.get).toEqual(statisticsConsent.get());

      await collect(tab.client(), (await begin(tab.client(), task('Halo'))).id);
      expect((await tab.session.exportData()).server.statistics).toHaveLength(1);
      await privacy.setStatistics(false, text);
      expect(statisticsConsent.get()).toBeNull();
      await expect.poll(other.session.statisticsConsent.get).toBeNull();
      expect((await tab.session.exportData()).server.statistics).toEqual([]);
    });

    it('sends feedback once, although its answer is lost, and deletes it', async () => {
      const { profile, tab } = await open();
      const { privacy } = tab.session;
      const feedback = { id: randomUUID(), rating: 4, text: 'Cukup jelas' };
      profile.fail(/^POST \/feedback/, 'unanswered', 2);
      const sent = await privacy.sendFeedback(feedback, text);
      expect(sent).toMatchObject(feedback);
      // After too many lost answers the page gives up, and the person sends the same again.
      const second = { id: randomUUID(), rating: 2, text: '' };
      profile.fail(/^POST \/feedback/, 'unanswered', 3);
      await expect(privacy.sendFeedback(second, text)).rejects.toMatchObject({
        data: { code: 'SERVER_FAILED' },
      });
      await privacy.sendFeedback(second, text);
      expect((await privacy.readFeedback()).map(({ id }) => id)).toEqual([second.id, feedback.id]);
      profile.fail(/^DELETE \/feedback/, 'unanswered');
      await privacy.deleteFeedback(second.id);
      expect(await privacy.readFeedback()).toEqual([sent]);
    });

    it('notices the end of the access at a refusal', async () => {
      const { tab } = await open();
      await endAccess(tab.client().account.id, 1);
      const feedback = { id: randomUUID(), rating: 4, text: '' };
      await expect(tab.session.privacy.sendFeedback(feedback, text)).rejects.toMatchObject({
        data: { code: 'FORBIDDEN', details: { reason: 'access_ended' } },
      });
      await expect.poll(() => tab.session.access.get()?.state).toBe('expired');
    });

    it('keeps nothing about an account but its random number and the day of its deletion', async () => {
      const { profile, tab, epoch } = await open();
      const { access } = tab.client().account;
      expect([...profile.storage]).toEqual([[`ai-hub.server.access.${epoch}`, access?.deletesAt]]);
    });

    it('offers to delete what is left here after the server has deleted the account', async () => {
      const { profile, tab, epoch } = await open();
      await endAccess(tab.client().account.id, BETA_LIMITS.contentDays - 1);
      await tab.session.refreshAccess();
      await tab.session.signOut();
      expect(tab.session.pending.get()).toEqual([]);

      // Two days later. The server says nothing about the account any more.
      profile.clock.aheadMs = 2 * DAY_MS;
      const next = await profile.openTab();
      expect(next.view()).toEqual({ status: 'signed_out', reason: null });
      expect(next.session.pending.get()).toMatchObject([
        { epoch, isConfirmed: false, isExpired: true },
      ]);
      // Nothing goes without the person.
      expect(profile.stores.has(epoch)).toBe(true);
      await next.session.deleteLeftovers(epoch);
      expect(next.session.pending.get()).toEqual([]);
      expect(profile.stores.has(epoch)).toBe(false);
      expect(profile.storage.size).toBe(0);
    });

    it('does no harm if the clock of the computer is years ahead', async () => {
      const { profile, tab, person, epoch } = await open();
      await collect(tab.client(), (await begin(tab.client(), task('Halo'))).id);
      profile.clock.aheadMs = 1_000 * DAY_MS;
      // While the person is signed in, the server says that the account exists.
      await tab.session.refreshAccess();
      expect(tab.session.pending.get()).toEqual([]);
      await tab.session.signOut();
      expect(tab.view()).toEqual({ status: 'signed_out', reason: 'signed_out' });
      expect(tab.session.pending.get()).toMatchObject([{ epoch, isExpired: true }]);
      await tab.session.signIn(person);
      expect(tab.session.pending.get()).toEqual([]);
      expect((await tab.client().loadState()).messages).toHaveLength(2);
    });

    it('says nothing if the clock is behind, until it has caught up', async () => {
      const { profile, tab, epoch } = await open();
      await tab.session.signOut();
      profile.clock.aheadMs = -1_000 * DAY_MS;
      const early = await profile.openTab();
      expect(early.session.pending.get()).toEqual([]);
      profile.clock.aheadMs = (BETA_LIMITS.accessDays + BETA_LIMITS.contentDays + 1) * DAY_MS;
      const late = await profile.openTab();
      expect(late.session.pending.get()).toMatchObject([{ epoch, isExpired: true }]);
      expect(profile.stores.has(epoch)).toBe(true);
    });

    it('ignores a broken note about the day', async () => {
      const { profile, tab } = await open();
      await tab.session.signOut();
      profile.storage.clear();
      profile.storage.set('ai-hub.server.access.other', '2020-01-01T00:00:00.000Z');
      profile.storage.set(`ai-hub.server.access.${randomUUID()}`, 'yesterday');
      const next = await profile.openTab();
      expect(next.session.pending.get()).toEqual([]);
    });
  },
);
