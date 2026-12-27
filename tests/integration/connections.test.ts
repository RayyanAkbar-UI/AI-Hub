import type { Job, Uuid } from '@ai-hub/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { taskRequest } from '../../apps/api/test/support.ts';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import { auditLedger } from './ledger-audit.ts';
import { createRealServer, type RealPerson } from './real-server.ts';

const CUTS = 40;

/** Connections to the database that break one by one while the database itself goes on. */
describe.skipIf(!canRunPostgres)('broken database connections', { timeout: 180_000 }, () => {
  let server: Awaited<ReturnType<typeof createRealServer>>;
  beforeEach(async () => {
    server = await createRealServer();
  }, 60_000);
  afterEach(async () => {
    await server.stop();
  });

  const startTask = async (person: RealPerson): Promise<Job> => {
    const { epoch } = person.account;
    const request = taskRequest('Halo', { modelId: 'mock-model-a' });
    const { estimateId } = await person.json<{ estimateId: Uuid }>('POST', '/estimates', {
      request,
      epoch,
    });
    return person.json<Job>('POST', '/runs', { request, estimateId, epoch });
  };

  it.each(['aihub_auth', 'aihub_app'])('of %s do not end the server', async (role) => {
    const people = [await server.addPerson(5_000), await server.addPerson(5_000)];
    const state = { hasEnded: false, isBusy: true };
    void server.ended().then(() => (state.hasEnded = true));
    const counts = { answered: 0, refused: 0 };
    const keepAsking = async (ask: () => Promise<unknown>) => {
      while (state.isBusy && !state.hasEnded) {
        await ask().then(
          () => (counts.answered += 1),
          () => (counts.refused += 1),
        );
      }
    };
    const work = people.flatMap((person) => [
      ...[1, 2, 3].map(() => keepAsking(() => person.json('GET', '/me'))),
      keepAsking(() => person.json('GET', '/credits')),
      keepAsking(() => startTask(person)),
    ]);

    let cut = 0;
    while (cut < CUTS && !state.hasEnded) {
      // Not the one that holds the place of the server. It stops on purpose without that.
      const { rowCount } = await server.owner.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
         WHERE usename = $1 AND pid NOT IN (SELECT pid FROM pg_locks WHERE locktype = 'advisory')
         ORDER BY state = 'active' DESC, random() LIMIT 1`,
        [role],
      );
      cut += rowCount ?? 0;
      // The limits of attempts are not what this test is about.
      await server.owner.query('DELETE FROM auth.rate_limits');
    }
    state.isBusy = false;
    await Promise.all(work);
    expect(state.hasEnded, server.output.join('')).toBe(false);
    expect(cut).toBe(CUTS);
    expect(counts.answered).toBeGreaterThan(0);
    // Otherwise no connection broke while somebody used it.
    expect(counts.refused).toBeGreaterThan(0);

    // Everything works as before, and no credit is lost or held.
    for (const person of people) {
      expect(await person.json('GET', '/me')).toMatchObject({ id: person.account.id });
      const { id } = await startTask(person);
      await expect
        .poll(async () => (await person.json<Job>('GET', `/runs/${id}`)).status, {
          timeout: 20_000,
        })
        .toBe('completed');
    }
    await expect
      .poll(
        async () =>
          (await server.owner.query('SELECT FROM runs WHERE finished_at IS NULL')).rowCount,
        { timeout: 30_000 },
      )
      .toBe(0);
    expect((await auditLedger(server.owner)).problems).toEqual([]);
    expect(server.output.join('')).not.toContain('Unhandled');
  });
});
