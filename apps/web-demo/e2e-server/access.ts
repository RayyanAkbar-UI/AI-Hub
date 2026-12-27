import { createPool } from '../../../packages/storage/src/index.ts';
import type { Person as TestPerson, TestServer } from '../../api/test/support.ts';

/** Changes the database with the rights of its owner, for what no request can do. */
export const asOwner = async (server: TestServer, sql: string, values: unknown[] = []) => {
  const owner = createPool({ url: server.cluster.ownerUrl, maxConnections: 1 });
  try {
    return (await owner.query<{ id: string }>(sql, values)).rows;
  } finally {
    await owner.end();
  }
};

/** Moves the end of an access, as if the time had passed. */
export const endAccess = (
  server: TestServer,
  { account }: TestPerson,
  /** From now, for example `3 days` or `-1 day`. */
  offset: string,
  isRevoked = false,
) =>
  asOwner(
    server,
    `UPDATE accounts SET access_ends_at = now() + $2::interval,
       access_revoked_at = CASE WHEN $3 THEN now() + $2::interval END WHERE id = $1`,
    [account.id, offset, isRevoked],
  );
