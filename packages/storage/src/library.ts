import {
  MAX_FILES_PER_PROJECT,
  MAX_INSTRUCTIONS,
  MAX_STORED_BYTES,
  type ArtifactPreview,
  type Locale,
  type RunEvent,
  type UploadKind,
  type Uuid,
} from '@ai-hub/contracts';
import { createHash } from 'node:crypto';
import type { StoredConsent } from './accounts.ts';
import { insertNextEvent, requireMemory } from './context.ts';
import {
  asAccount,
  HAS_ACCESS,
  requireAccess,
  single,
  StorageError,
  type Client,
  type Pool,
} from './database.ts';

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

export interface StoredInstruction {
  readonly id: Uuid;
  readonly title: string;
  readonly text: string;
  readonly isDefault: boolean;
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
  readonly instructions: readonly StoredInstruction[];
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
const INSTRUCTION = `id, title, text, is_default AS "isDefault", created_at AS "createdAt",
  updated_at AS "updatedAt"`;
const FILE = `id, project_id AS "projectId", display_name AS "displayName", kind, sha256,
  size_bytes AS "sizeBytes", created_at AS "createdAt"`;
const ARTIFACT = `id, run_id AS "runId", display_name AS "displayName", mime, extension, sha256,
  size_bytes AS "sizeBytes", created_at AS "createdAt"`;

const count = async (client: Client, sql: string, values: readonly unknown[]): Promise<number> =>
  single((await client.query<{ count: number }>(sql, [...values])).rows).count;

/** All the space of a person: uploads, and created files with their previews. */
const countStoredBytes = (client: Client, ownerId: Uuid): Promise<number> =>
  count(
    client,
    `SELECT (SELECT coalesce(sum(size_bytes), 0) FROM files WHERE owner_id = $1)
       + (SELECT coalesce(sum(size_bytes + octet_length(preview)), 0)
          FROM artifacts WHERE owner_id = $1) AS count`,
    [ownerId],
  );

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
  const instructions = await list<StoredInstruction>(
    `SELECT ${INSTRUCTION} FROM instructions WHERE owner_id = $1 ORDER BY created_at, id`,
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
    instructions,
    files,
    artifacts,
    memoryConsents,
    memoryRevision: single(rows).memory_revision,
    storedBytes: await countStoredBytes(client, ownerId),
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

export const readPreview = (app: Pool, ownerId: Uuid, id: Uuid): Promise<ArtifactPreview> =>
  asAccount(app, ownerId, async (client) => {
    const { rows } = await client.query<{ preview: string }>(
      'SELECT preview FROM artifacts WHERE owner_id = $1 AND id = $2',
      [ownerId, id],
    );
    // Checked before it was stored, and nobody can change it after that.
    return JSON.parse(single(rows).preview) as ArtifactPreview;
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
  /** Only adding needs an access that has not ended. */
  kind: 'adds' | 'deletes',
  work: (client: Client) => Promise<void>,
): Promise<LibraryChange> =>
  asAccount(app, ownerId, async (client) => {
    const { rows } = await client.query<{ epoch: Uuid }>(
      "SELECT epoch FROM accounts WHERE id = $1 AND status = 'active' FOR NO KEY UPDATE",
      [ownerId],
    );
    if (rows[0]?.epoch !== epoch) throw new StorageError('epoch_replaced');
    if (kind === 'adds') await requireAccess(client, ownerId);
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

type ItemKind = 'project' | 'note' | 'file' | 'artifact' | 'instruction';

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
     UNION ALL SELECT 'artifact', false FROM artifacts WHERE owner_id = $1 AND id = $2
     UNION ALL SELECT 'instruction', false FROM instructions WHERE owner_id = $1 AND id = $2`,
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

const requireRoom = async (client: Client, ownerId: Uuid, addedBytes: number): Promise<void> => {
  const stored = await countStoredBytes(client, ownerId);
  if (stored + addedBytes > MAX_STORED_BYTES) throw new StorageError('store_full');
};

/** The same project again changes nothing. */
export const createProject = (
  app: Pool,
  project: Owned & { readonly id: Uuid; readonly title: string },
): Promise<LibraryChange> =>
  change(app, project, 'adds', async (client) => {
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
  change(app, note, 'adds', async (client) => {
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

/**
 * Adds instructions or replaces them. The same again changes nothing. A new default ends the old
 * one, in the same write.
 */
export const saveInstruction = (
  app: Pool,
  instruction: Owned & {
    readonly id: Uuid;
    readonly title: string;
    readonly text: string;
    readonly isDefault: boolean;
    readonly memoryRevision: number;
  },
): Promise<LibraryChange> =>
  change(app, instruction, 'adds', async (client) => {
    const { ownerId, id, title, text, isDefault } = instruction;
    await requireMemory(client, ownerId, instruction.memoryRevision);
    const known = await findItem(client, ownerId, id);
    if (known?.isDeleted) throw new StorageError('not_found');
    if (known && known.kind !== 'instruction') throw new StorageError('same_key_other_content');
    if (!known) {
      const sql = 'SELECT count(*) AS count FROM instructions WHERE owner_id = $1';
      if ((await count(client, sql, [ownerId])) >= MAX_INSTRUCTIONS) {
        throw new StorageError('store_full');
      }
    }
    if (isDefault) {
      await client.query(
        `UPDATE instructions SET is_default = false, updated_at = now()
         WHERE owner_id = $1 AND id <> $2 AND is_default`,
        [ownerId, id],
      );
    }
    await client.query(
      `INSERT INTO instructions AS known (owner_id, id, title, text, is_default)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (owner_id, id) DO UPDATE
         SET title = $3, text = $4, is_default = $5, updated_at = now()
         WHERE (known.title, known.text, known.is_default) IS DISTINCT FROM ($3, $4, $5)`,
      [ownerId, id, title, text, isDefault],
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
  change(app, file, 'adds', async (client) => {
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
  change(app, item, 'deletes', async (client) => {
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
 * Stores a decision about the memory consent. Withdrawing deletes all notes, uploads and
 * instructions. Consenting to another text ends the consent before it and deletes nothing.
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
  change(app, decision, decision.granted ? 'adds' : 'deletes', async (client) => {
    const { ownerId, granted, consentVersion, displayedLocale } = decision;
    const { rows } = await client.query<{ revision: number; version: string | null }>(
      `SELECT memory_revision AS revision, (
         SELECT consent_version FROM memory_consents WHERE owner_id = $1 AND revoked_at IS NULL
       ) AS version FROM accounts WHERE id = $1`,
      [ownerId],
    );
    const { revision, version } = single(rows);
    const isInEffect = version === (granted ? consentVersion : null);
    const isRepeat = isInEffect && decision.memoryRevision === revision - 1;
    if (decision.memoryRevision !== revision && !isRepeat) {
      throw new StorageError('memory_refused');
    }
    if (isInEffect) return;
    // One statement of this transaction after the other, so nobody ever sees none or two of them.
    await client.query(
      'UPDATE memory_consents SET revoked_at = now() WHERE owner_id = $1 AND revoked_at IS NULL',
      [ownerId],
    );
    if (granted) {
      await client.query(
        `INSERT INTO memory_consents (owner_id, consent_version, displayed_locale)
         VALUES ($1, $2, $3)`,
        [ownerId, consentVersion, displayedLocale],
      );
    } else {
      for (const kind of ['note', 'file', 'instruction']) {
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

export type ArtifactEvent = Extract<RunEvent, { kind: 'artifact.ready' }>;

export interface NewArtifact {
  readonly id: Uuid;
  readonly displayName: string;
  readonly mime: string;
  readonly extension: string;
  readonly content: Buffer;
  readonly preview: ArtifactPreview;
}

type SizedFile = Pick<NewArtifact, 'content' | 'preview'>;

const sumOf = (sizes: readonly number[]): number => sizes.reduce((sum, size) => sum + size, 0);
/** A file counts together with its preview. */
const storedSizeOf = ({ content, preview }: SizedFile): number =>
  content.length + Buffer.byteLength(JSON.stringify(preview));

/**
 * Whether a file would fit now, or one byte if there is no file yet. Only a hint, so that no work
 * is done in vain: `storeArtifact` decides.
 */
export const requireRoomFor = (app: Pool, ownerId: Uuid, file?: SizedFile): Promise<void> =>
  requireRoomForAll(app, ownerId, file ? [file] : []);

/** The same for files that are stored together. */
export const requireRoomForAll = (
  app: Pool,
  ownerId: Uuid,
  files: readonly SizedFile[],
): Promise<void> =>
  asAccount(app, ownerId, (client) =>
    requireRoom(client, ownerId, Math.max(1, sumOf(files.map(storedSizeOf)))),
  );

/**
 * What became of `storeArtifact` when its answer was lost. It waits for one that is still being
 * stored. The event decides and not the file, because the person can have deleted the file since
 * then, which does not undo that the run delivered it. Undefined if nothing was stored.
 */
export const findArtifactEvent = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  id: Uuid,
): Promise<ArtifactEvent | undefined> =>
  asAccount(app, ownerId, async (client) => {
    await client.query('SELECT FROM accounts WHERE id = $1 FOR NO KEY UPDATE', [ownerId]);
    const { rows } = await client.query<{ event: ArtifactEvent }>(
      `SELECT event FROM run_events WHERE owner_id = $1 AND run_id = $2
         AND event->>'kind' = 'artifact.ready' AND event->'payload'->'artifact'->>'id' = $3`,
      [ownerId, runId, id],
    );
    return rows[0]?.event;
  });

type DescribeStored = (
  stored: StoredArtifact,
) => Parameters<typeof insertNextEvent<'artifact.ready'>>[3];

/**
 * Stores a file that a run created together with its preview and its event, or none of them. The
 * hash and the size come from the bytes. Undefined if the run has ended, was stopped or lost its
 * context, or if the access of the person has ended.
 */
export const storeArtifact = async (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  file: NewArtifact,
  describe: DescribeStored,
): Promise<{ readonly artifact: StoredArtifact; readonly seq: number } | undefined> => {
  const stored = await storeArtifacts(app, ownerId, runId, [file], describe);
  return stored && { artifact: single(stored.artifacts), seq: stored.seq };
};

/**
 * Stores several files of a run as `storeArtifact` does: all of them, or none if one does not fit.
 * `seq` is the number of the last event.
 */
export const storeArtifacts = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  files: readonly NewArtifact[],
  describe: DescribeStored,
): Promise<{ readonly artifacts: StoredArtifact[]; readonly seq: number } | undefined> =>
  asAccount(app, ownerId, async (client) => {
    if (files.length === 0) throw new RangeError('There is no file to store');
    // The same order as a deletion, and one task after the other because of the limit.
    await client.query('SELECT FROM accounts WHERE id = $1 FOR NO KEY UPDATE', [ownerId]);
    const { rows: runs } = await client.query<{ is_open: boolean }>(
      `SELECT finished_at IS NULL AND NOT cancel_requested AS is_open FROM runs
       WHERE owner_id = $1 AND id = $2 FOR UPDATE`,
      [ownerId, runId],
    );
    if (!single(runs).is_open) return undefined;
    const { rowCount: active } = await client.query(
      `SELECT FROM accounts WHERE id = $1 AND ${HAS_ACCESS}`,
      [ownerId],
    );
    if (active !== 1) return undefined;
    for (const { id } of files) {
      if (await findItem(client, ownerId, id)) throw new StorageError('same_key_other_content');
    }
    await requireRoom(client, ownerId, sumOf(files.map(storedSizeOf)));
    const artifacts: StoredArtifact[] = [];
    let seq = 0;
    for (const file of files) {
      const { id, displayName, mime, extension, content } = file;
      const preview = JSON.stringify(file.preview);
      const hash = sha256(content);
      const { rows } = await client.query<StoredArtifact>(
        `INSERT INTO artifacts (owner_id, id, run_id, display_name, mime, extension, sha256,
           size_bytes, content, preview)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${ARTIFACT}`,
        [ownerId, id, runId, displayName, mime, extension, hash, content.length, content, preview],
      );
      const artifact = single(rows);
      ({ seq } = await insertNextEvent(client, ownerId, runId, describe(artifact)));
      artifacts.push(artifact);
    }
    return { artifacts, seq };
  });
