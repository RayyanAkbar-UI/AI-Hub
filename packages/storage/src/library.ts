import {
  MAX_FILES_PER_PROJECT,
  MAX_STORED_BYTES,
  type Locale,
  type UploadKind,
  type Uuid,
} from '@ai-hub/contracts';
import { createHash } from 'node:crypto';
import type { StoredConsent } from './accounts.ts';
import { insertNextEvent, requireMemory } from './context.ts';
import { asAccount, single, StorageError, type Client, type Pool } from './database.ts';

/** Decided in ADR-017. The limits for files are part of the contract. */
export const MAX_PROJECTS = 100;
export const MAX_NOTES = 500;

export interface StoredProject {
  readonly id: Uuid;
  readonly title: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface StoredNote {
  readonly id: Uuid;
  readonly projectId: Uuid;
  readonly text: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface StoredUpload {
  readonly id: Uuid;
  readonly projectId: Uuid;
  readonly displayName: string;
  readonly kind: UploadKind;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly createdAt: Date;
}

export interface StoredArtifact {
  readonly id: Uuid;
  readonly runId: Uuid;
  readonly displayName: string;
  readonly mime: string;
  readonly extension: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly createdAt: Date;
}

export interface StoredLibrary {
  readonly projects: readonly StoredProject[];
  readonly notes: readonly StoredNote[];
  readonly files: readonly StoredUpload[];
  readonly artifacts: readonly StoredArtifact[];
  readonly memoryConsents: readonly StoredConsent[];
  readonly memoryRevision: number;
  readonly storedBytes: number;
}

export interface LibraryChange {
  readonly library: StoredLibrary;
  /** Runs that were given something that is deleted now. The caller stops them. */
  readonly revokedRunIds: readonly Uuid[];
}

const PROJECT = 'id, title, created_at AS "createdAt", updated_at AS "updatedAt"';
const NOTE = `id, project_id AS "projectId", text, created_at AS "createdAt",
  updated_at AS "updatedAt"`;
const FILE = `id, project_id AS "projectId", display_name AS "displayName", kind, sha256,
  size_bytes AS "sizeBytes", created_at AS "createdAt"`;
const ARTIFACT = `id, run_id AS "runId", display_name AS "displayName", mime, extension, sha256,
  size_bytes AS "sizeBytes", created_at AS "createdAt"`;

/** The caller holds a lock on the account, so all lists are of the same moment. */
const readAll = async (client: Client, ownerId: Uuid): Promise<StoredLibrary> => {
  const list = async <T extends object>(sql: string): Promise<readonly T[]> =>
    (await client.query<T>(sql, [ownerId])).rows;
  const projects = await list<StoredProject>(
    `SELECT ${PROJECT} FROM projects WHERE owner_id = $1 ORDER BY created_at, id`,
  );
  const notes = await list<StoredNote>(
    `SELECT ${NOTE} FROM notes WHERE owner_id = $1 ORDER BY created_at, id`,
  );
  const files = await list<StoredUpload>(
    `SELECT ${FILE} FROM files WHERE owner_id = $1 ORDER BY created_at, id`,
  );
  const artifacts = await list<StoredArtifact>(
    `SELECT ${ARTIFACT} FROM artifacts WHERE owner_id = $1 ORDER BY created_at, id`,
  );
  const memoryConsents = await list<StoredConsent>(
    `SELECT consent_version AS "consentVersion", displayed_locale AS "displayedLocale",
       granted_at AS "grantedAt", revoked_at AS "revokedAt"
     FROM memory_consents WHERE owner_id = $1 ORDER BY id`,
  );
  const { rows } = await client.query<{ memory_revision: number }>(
    'SELECT memory_revision FROM accounts WHERE id = $1',
    [ownerId],
  );
  return {
    projects,
    notes,
    files,
    artifacts,
    memoryConsents,
    memoryRevision: single(rows).memory_revision,
    storedBytes: [...files, ...artifacts].reduce((sum, { sizeBytes }) => sum + sizeBytes, 0),
  };
};

/** Every change waits until this has read, and this waits for a change that has begun. */
const lockForReading = async (client: Client, ownerId: Uuid): Promise<void> => {
  const { rowCount } = await client.query(
    "SELECT FROM accounts WHERE id = $1 AND status = 'active' FOR SHARE",
    [ownerId],
  );
  if (rowCount !== 1) throw new StorageError('epoch_replaced');
};

export const readLibrary = (app: Pool, ownerId: Uuid): Promise<StoredLibrary> =>
  asAccount(app, ownerId, async (client) => {
    await lockForReading(client, ownerId);
    return readAll(client, ownerId);
  });

export interface LibraryContents {
  readonly library: StoredLibrary;
  /** The bytes of every uploaded and created file. */
  readonly contentOf: ReadonlyMap<Uuid, Buffer>;
}

/** For the export: everything, of one moment. */
export const readLibraryContents = (app: Pool, ownerId: Uuid): Promise<LibraryContents> =>
  asAccount(app, ownerId, async (client) => {
    await lockForReading(client, ownerId);
    const contentOf = new Map<Uuid, Buffer>();
    for (const table of ['files', 'artifacts']) {
      const { rows } = await client.query<{ id: Uuid; content: Buffer }>(
        `SELECT id, content FROM ${table} WHERE owner_id = $1`,
        [ownerId],
      );
      for (const { id, content } of rows) contentOf.set(id, content);
    }
    return { library: await readAll(client, ownerId), contentOf };
  });

export interface Download {
  readonly displayName: string;
  readonly content: Buffer;
}

export const readDownload = (
  app: Pool,
  ownerId: Uuid,
  kind: 'file' | 'artifact',
  id: Uuid,
): Promise<Download> =>
  asAccount(app, ownerId, async (client) => {
    const { rows } = await client.query<Download>(
      `SELECT display_name AS "displayName", content FROM ${kind}s WHERE owner_id = $1 AND id = $2`,
      [ownerId, id],
    );
    return single(rows);
  });

/**
 * Runs a change of one person after the other. That makes the limits exact and keeps the consent
 * as it is until the change is stored. The lock lets the events of runs pass, which only refer to
 * the account.
 *
 * Whoever locks an account and a run locks the account first.
 */
const change = (
  app: Pool,
  { ownerId, epoch }: Owned,
  work: (client: Client) => Promise<void>,
): Promise<LibraryChange> =>
  asAccount(app, ownerId, async (client) => {
    const { rows } = await client.query<{ epoch: Uuid }>(
      "SELECT epoch FROM accounts WHERE id = $1 AND status = 'active' FOR NO KEY UPDATE",
      [ownerId],
    );
    if (rows[0]?.epoch !== epoch) throw new StorageError('epoch_replaced');
    await work(client);
    // Also those of an earlier change whose answer was lost before anybody could stop them.
    const { rows: revoked } = await client.query<{ id: Uuid }>(
      'SELECT id FROM runs WHERE owner_id = $1 AND finished_at IS NULL AND context_revoked',
      [ownerId],
    );
    return {
      library: await readAll(client, ownerId),
      revokedRunIds: revoked.map(({ id }) => id),
    };
  });

export interface Owned {
  readonly ownerId: Uuid;
  /** The one the client knows. */
  readonly epoch: Uuid;
}

type ItemKind = 'project' | 'note' | 'file' | 'artifact';

/** Every ID belongs to one item of the person for ever, whatever its kind. */
const findItem = async (
  client: Client,
  ownerId: Uuid,
  id: Uuid,
): Promise<{ readonly kind: ItemKind; readonly isDeleted: boolean } | undefined> => {
  const { rows } = await client.query<{ kind: ItemKind; isDeleted: boolean }>(
    `SELECT kind, true AS "isDeleted" FROM deleted_items WHERE owner_id = $1 AND id = $2
     UNION ALL SELECT 'project', false FROM projects WHERE owner_id = $1 AND id = $2
     UNION ALL SELECT 'note', false FROM notes WHERE owner_id = $1 AND id = $2
     UNION ALL SELECT 'file', false FROM files WHERE owner_id = $1 AND id = $2
     UNION ALL SELECT 'artifact', false FROM artifacts WHERE owner_id = $1 AND id = $2`,
    [ownerId, id],
  );
  return rows[0];
};

const requireProject = async (client: Client, ownerId: Uuid, id: Uuid): Promise<void> => {
  const { rowCount } = await client.query('SELECT FROM projects WHERE owner_id = $1 AND id = $2', [
    ownerId,
    id,
  ]);
  if (rowCount !== 1) throw new StorageError('not_found');
};

const count = async (client: Client, sql: string, values: readonly unknown[]): Promise<number> =>
  single((await client.query<{ count: number }>(sql, [...values])).rows).count;

const requireRoom = async (client: Client, ownerId: Uuid, addedBytes: number): Promise<void> => {
  const stored = await count(
    client,
    `SELECT (SELECT coalesce(sum(size_bytes), 0) FROM files WHERE owner_id = $1)
       + (SELECT coalesce(sum(size_bytes), 0) FROM artifacts WHERE owner_id = $1) AS count`,
    [ownerId],
  );
  if (stored + addedBytes > MAX_STORED_BYTES) throw new StorageError('store_full');
};

/** The same project again changes nothing. */
export const createProject = (
  app: Pool,
  project: Owned & { readonly id: Uuid; readonly title: string },
): Promise<LibraryChange> =>
  change(app, project, async (client) => {
    const { ownerId, id, title } = project;
    const known = await findItem(client, ownerId, id);
    if (known?.isDeleted) throw new StorageError('id_refused');
    if (known) {
      const { rowCount: same } = await client.query(
        'SELECT FROM projects WHERE owner_id = $1 AND id = $2 AND title = $3',
        [ownerId, id, title],
      );
      if (same !== 1) throw new StorageError('same_key_other_content');
      return;
    }
    const sql = 'SELECT count(*) AS count FROM projects WHERE owner_id = $1';
    if ((await count(client, sql, [ownerId])) >= MAX_PROJECTS) throw new StorageError('store_full');
    await client.query('INSERT INTO projects (owner_id, id, title) VALUES ($1, $2, $3)', [
      ownerId,
      id,
      title,
    ]);
  });

/** Adds a note or replaces its text. The same text again changes nothing. */
export const saveNote = (
  app: Pool,
  note: Owned & {
    readonly id: Uuid;
    readonly projectId: Uuid;
    readonly text: string;
    readonly memoryRevision: number;
  },
): Promise<LibraryChange> =>
  change(app, note, async (client) => {
    const { ownerId, id, projectId, text } = note;
    await requireMemory(client, ownerId, note.memoryRevision);
    await requireProject(client, ownerId, projectId);
    const known = await findItem(client, ownerId, id);
    if (known?.isDeleted) throw new StorageError('not_found');
    if (known) {
      const { rowCount: own } = await client.query(
        'SELECT FROM notes WHERE owner_id = $1 AND id = $2 AND project_id = $3',
        [ownerId, id, projectId],
      );
      if (own !== 1) throw new StorageError('same_key_other_content');
      await client.query(
        `UPDATE notes SET text = $3, updated_at = now()
         WHERE owner_id = $1 AND id = $2 AND text <> $3`,
        [ownerId, id, text],
      );
      return;
    }
    const sql = 'SELECT count(*) AS count FROM notes WHERE owner_id = $1';
    if ((await count(client, sql, [ownerId])) >= MAX_NOTES) throw new StorageError('store_full');
    await client.query(
      'INSERT INTO notes (owner_id, id, project_id, text) VALUES ($1, $2, $3, $4)',
      [ownerId, id, projectId, text],
    );
  });

const sha256 = (content: Uint8Array): string => createHash('sha256').update(content).digest('hex');

/** The caller has checked the content. The same file again changes nothing. */
export const saveUpload = (
  app: Pool,
  file: Owned & {
    readonly id: Uuid;
    readonly projectId: Uuid;
    readonly displayName: string;
    readonly kind: UploadKind;
    readonly content: Buffer;
    readonly memoryRevision: number;
  },
): Promise<LibraryChange> =>
  change(app, file, async (client) => {
    const { ownerId, id, projectId, displayName, kind, content } = file;
    await requireMemory(client, ownerId, file.memoryRevision);
    await requireProject(client, ownerId, projectId);
    const hash = sha256(content);
    const known = await findItem(client, ownerId, id);
    if (known?.isDeleted) throw new StorageError('id_refused');
    if (known) {
      const { rowCount: same } = await client.query(
        `SELECT FROM files WHERE owner_id = $1 AND id = $2 AND project_id = $3
           AND display_name = $4 AND sha256 = $5`,
        [ownerId, id, projectId, displayName, hash],
      );
      if (same !== 1) throw new StorageError('same_key_other_content');
      return;
    }
    const sql = 'SELECT count(*) AS count FROM files WHERE owner_id = $1 AND project_id = $2';
    if ((await count(client, sql, [ownerId, projectId])) >= MAX_FILES_PER_PROJECT) {
      throw new StorageError('store_full');
    }
    await requireRoom(client, ownerId, content.length);
    await client.query(
      `INSERT INTO files
         (owner_id, id, project_id, display_name, kind, sha256, size_bytes, content)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [ownerId, id, projectId, displayName, kind, hash, content.length, content],
    );
  });

/**
 * Marks the unfinished runs that were given one of these sources, or any source at all without a
 * list. From the moment this is stored, no event can be added to them.
 */
const revokeRuns = (
  client: Client,
  ownerId: Uuid,
  sourceIds: readonly Uuid[] | null,
): Promise<unknown> =>
  client.query(
    `UPDATE runs SET context_revoked = true, cancel_requested = true, updated_at = now()
     WHERE owner_id = $1 AND finished_at IS NULL AND NOT context_revoked AND EXISTS (
       SELECT FROM run_events, jsonb_array_elements(event->'payload'->'items') AS item
       WHERE run_id = runs.id AND event->>'kind' = 'context.used'
         AND ($2::uuid[] IS NULL OR (item->>'sourceId')::uuid = ANY ($2::uuid[]))
     )`,
    [ownerId, sourceIds],
  );

/** Deleting something again changes nothing. */
export const deleteItem = (
  app: Pool,
  item: Owned & {
    readonly kind: ItemKind;
    readonly id: Uuid;
    /** Only for a note, whose address names its project. */
    readonly projectId?: Uuid;
  },
): Promise<LibraryChange> =>
  change(app, item, async (client) => {
    const { ownerId, id, kind, projectId } = item;
    const known = await findItem(client, ownerId, id);
    if (known?.kind !== kind) throw new StorageError('not_found');
    if (known.isDeleted) return;
    if (projectId !== undefined) {
      const { rowCount: inProject } = await client.query(
        'SELECT FROM notes WHERE owner_id = $1 AND id = $2 AND project_id = $3',
        [ownerId, id, projectId],
      );
      if (inProject !== 1) throw new StorageError('not_found');
    }
    let sourceIds: readonly Uuid[] = [id];
    if (kind === 'project') {
      const { rows } = await client.query<{ id: Uuid }>(
        `INSERT INTO deleted_items (owner_id, id, kind)
         SELECT owner_id, id, 'note' FROM notes WHERE owner_id = $1 AND project_id = $2
         UNION ALL
         SELECT owner_id, id, 'file' FROM files WHERE owner_id = $1 AND project_id = $2
         RETURNING id`,
        [ownerId, id],
      );
      sourceIds = rows.map((row) => row.id);
    }
    await client.query('INSERT INTO deleted_items (owner_id, id, kind) VALUES ($1, $2, $3)', [
      ownerId,
      id,
      kind,
    ]);
    // Notes and files of a project go with it.
    await client.query(`DELETE FROM ${kind}s WHERE owner_id = $1 AND id = $2`, [ownerId, id]);
    if (kind !== 'artifact') await revokeRuns(client, ownerId, sourceIds);
  });

/**
 * Stores a decision about the memory consent. Withdrawing deletes all notes and uploads.
 *
 * A decision that follows an older one than the last is refused, except for a repeat of the last
 * one, whose answer may have been lost.
 */
export const setMemoryConsent = (
  app: Pool,
  decision: Owned & {
    readonly granted: boolean;
    readonly consentVersion: string;
    readonly displayedLocale: Locale;
    readonly memoryRevision: number;
  },
): Promise<LibraryChange> =>
  change(app, decision, async (client) => {
    const { ownerId, granted, consentVersion, displayedLocale } = decision;
    const { rows } = await client.query<{ revision: number; version: string | null }>(
      `SELECT memory_revision AS revision, (
         SELECT consent_version FROM memory_consents WHERE owner_id = $1 AND revoked_at IS NULL
       ) AS version FROM accounts WHERE id = $1`,
      [ownerId],
    );
    const { revision, version } = single(rows);
    const isInEffect = granted === (version !== null);
    const isRepeat = isInEffect && decision.memoryRevision === revision - 1;
    if (decision.memoryRevision !== revision && !isRepeat) {
      throw new StorageError('memory_refused');
    }
    if (isInEffect) {
      // Consenting to another text is not the same decision.
      if (granted && version !== consentVersion) throw new StorageError('same_key_other_content');
      return;
    }
    if (granted) {
      await client.query(
        `INSERT INTO memory_consents (owner_id, consent_version, displayed_locale)
         VALUES ($1, $2, $3)`,
        [ownerId, consentVersion, displayedLocale],
      );
    } else {
      await client.query(
        'UPDATE memory_consents SET revoked_at = now() WHERE owner_id = $1 AND revoked_at IS NULL',
        [ownerId],
      );
      for (const kind of ['note', 'file']) {
        await client.query(
          `INSERT INTO deleted_items (owner_id, id, kind)
           SELECT owner_id, id, $2 FROM ${kind}s WHERE owner_id = $1`,
          [ownerId, kind],
        );
        await client.query(`DELETE FROM ${kind}s WHERE owner_id = $1`, [ownerId]);
      }
      await revokeRuns(client, ownerId, null);
    }
    await client.query('UPDATE accounts SET memory_revision = memory_revision + 1 WHERE id = $1', [
      ownerId,
    ]);
  });

export interface NewArtifact {
  readonly id: Uuid;
  readonly displayName: string;
  readonly mime: string;
  readonly extension: string;
  readonly content: Buffer;
}

/**
 * Stores a file that a run created together with its event, or neither of them. The hash and the
 * size come from the bytes. Undefined if the run has ended or lost its context.
 */
export const storeArtifact = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  file: NewArtifact,
  describe: (stored: StoredArtifact) => Parameters<typeof insertNextEvent<'artifact.ready'>>[3],
): Promise<{ readonly artifact: StoredArtifact; readonly seq: number } | undefined> =>
  asAccount(app, ownerId, async (client) => {
    // The same order as a deletion, and one file after the other because of the limit.
    await client.query('SELECT FROM accounts WHERE id = $1 FOR NO KEY UPDATE', [ownerId]);
    const { rows: runs } = await client.query<{ is_open: boolean }>(
      `SELECT finished_at IS NULL AND NOT context_revoked AS is_open FROM runs
       WHERE owner_id = $1 AND id = $2 FOR UPDATE`,
      [ownerId, runId],
    );
    if (!single(runs).is_open) return undefined;
    const { id, displayName, mime, extension, content } = file;
    if (await findItem(client, ownerId, id)) throw new StorageError('same_key_other_content');
    await requireRoom(client, ownerId, content.length);
    const { rows } = await client.query<StoredArtifact>(
      `INSERT INTO artifacts
         (owner_id, id, run_id, display_name, mime, extension, sha256, size_bytes, content)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${ARTIFACT}`,
      [ownerId, id, runId, displayName, mime, extension, sha256(content), content.length, content],
    );
    const artifact = single(rows);
    const { seq } = await insertNextEvent(client, ownerId, runId, describe(artifact));
    return { artifact, seq };
  });
