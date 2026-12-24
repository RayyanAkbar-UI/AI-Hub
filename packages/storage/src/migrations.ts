import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inTransaction, type Pool } from './database.ts';

const DIRECTORY = join(import.meta.dirname, '../../../db/migrations');
/** Any fixed number. It lets only one computer program migrate at a time. */
const MIGRATION_LOCK = 4_812_001;

export interface Migration {
  readonly version: number;
  readonly sql: string;
  readonly sha256: string;
}

export const readMigrations = (directory = DIRECTORY): Migration[] => {
  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  return files.map((name, index) => {
    if (!new RegExp(`^${String(index + 1).padStart(4, '0')}_[a-z0-9_]+\\.sql$`).test(name)) {
      throw new Error(`Migration ${name} is out of order or badly named`);
    }
    // Git may change line ends on Windows, which must not look like an edited file.
    const sql = readFileSync(join(directory, name), 'utf8').replaceAll('\r\n', '\n');
    return { version: index + 1, sql, sha256: createHash('sha256').update(sql).digest('hex') };
  });
};

interface Applied {
  readonly version: number;
  readonly sha256: string;
}

/** Throws unless the applied migrations are the first ones of the files, unchanged. */
const assertKnown = (applied: readonly Applied[], files: readonly Migration[]): void => {
  for (const [index, { version, sha256 }] of applied.entries()) {
    const file = files[index];
    if (!file) throw new Error('The database is newer than this program');
    if (file.version !== version || file.sha256 !== sha256) {
      throw new Error(`Migration ${version} was changed after it had been applied`);
    }
  }
};

const readApplied = async (pool: Pick<Pool, 'query'>): Promise<Applied[]> => {
  const { rows } = await pool.query<Applied>(
    'SELECT version, sha256 FROM schema_migrations ORDER BY version',
  );
  return rows;
};

/** Needs the owner. All missing migrations are applied together or not at all. */
export const migrate = (owner: Pool, files = readMigrations()): Promise<number> =>
  inTransaction(owner, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version integer PRIMARY KEY,
      sha256 text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const applied = await readApplied(client);
    assertKnown(applied, files);
    const missing = files.slice(applied.length);
    for (const { version, sql, sha256 } of missing) {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version, sha256) VALUES ($1, $2)', [
        version,
        sha256,
      ]);
    }
    await client.query('GRANT SELECT ON schema_migrations TO aihub_app');
    return missing.length;
  });

/** For the server, which may read the list but not migrate. */
export const assertMigrated = async (app: Pool, files = readMigrations()): Promise<void> => {
  const applied = await readApplied(app);
  assertKnown(applied, files);
  if (applied.length !== files.length) {
    throw new Error('The database is older than this program. Run the migrate command');
  }
};
