import type { Uuid } from '@ai-hub/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAILURE_REASONS } from '../../apps/api/src/errors.ts';
import { createTestServer, start, taskRequest } from '../../apps/api/test/support.ts';
import { REASONS_WITH_TEXT } from '../../apps/web-demo/src/reason-text.ts';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import { createPool } from '../../packages/storage/src/index.ts';

it('has a text on the page for every reason of the server, and for no other', () => {
  expect([...REASONS_WITH_TEXT].sort()).toEqual([...FAILURE_REASONS].sort());
});

describe.skipIf(!canRunPostgres)('an access that an administrator has ended', () => {
  let server: Awaited<ReturnType<typeof createTestServer>>;
  let owner: ReturnType<typeof createPool>;
  beforeAll(async () => {
    server = await createTestServer({ maintenanceMs: 100 });
    owner = createPool({ url: server.cluster.ownerUrl, maxConnections: 1 });
  }, 60_000);
  afterAll(async () => {
    await owner.end();
    await server.stop();
  });

  // The page promises this next to the message that the result is not confirmed.
  it('has its last task stopped by the server itself, if the first stop has failed', async () => {
    const person = await server.addPerson(100);
    const { id } = await start(person, taskRequest('wait kopi'));
    const statusOf = async () =>
      (await owner.query<{ status: string }>('SELECT status FROM runs WHERE id = $1', [id])).rows[0]
        ?.status;
    await expect.poll(statusOf, { timeout: 10_000 }).toBe('running');
    const { rows } = await owner.query<{ id: Uuid }>('SELECT id FROM invites WHERE used_by = $1', [
      person.account.id,
    ]);

    await owner.query(`
      CREATE FUNCTION refuse_end() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'The test refuses this'; END $$;
      CREATE TRIGGER refuse_end BEFORE UPDATE ON runs FOR EACH ROW
        WHEN (OLD.finished_at IS NULL AND NEW.finished_at IS NOT NULL)
        EXECUTE FUNCTION refuse_end()`);
    const path = `/admin/beta/invites/${rows[0]?.id}/revoke`;
    expect((await server.admin.send('POST', path)).status).toBe(500);
    expect(await statusOf()).toBe('running');
    // The access has ended all the same.
    expect((await person.send('GET', '/me')).status).toBe(401);

    // Nobody asks again from here on.
    await owner.query('DROP FUNCTION refuse_end() CASCADE');
    await expect.poll(statusOf, { timeout: 10_000 }).toBe('cancelled');
  }, 30_000);
});
